/**
 * Folder routines on this computer (docs/plans/routines.md, "Event
 * routines"). Polls the backend for the active folder routines
 * (`routines:watchList`, admin key), runs one FolderWatcher per routine,
 * queues each routine's events (event-queue.ts: max N runs a minute, in
 * order, once each) and starts a run per event (`routines:fireEvent`, which
 * dedupes on the event key again). Reports how watching goes
 * (`routines:reportWatch`) so the Routines page can say "Watching" or "The
 * folder is gone". Paused or removed routines stop being watched within one
 * poll; an edited one restarts with its new settings.
 */
import { join } from "node:path";
import type { AgentWrites } from "./agent-writes.ts";
import { agentWrites } from "./agent-writes.ts";
import { runFunction } from "./convex-admin.ts";
import { EventQueue } from "./event-queue.ts";
import type { FolderEvent, FolderWatchConfig } from "./folder-watch.ts";
import { FolderWatcher } from "./folder-watch.ts";
import { errorMessage, log } from "./log.ts";

const SYNC_MS = 3000;
const PUMP_MS = 1000;
/** After the backend didn't answer, wait longer before the next sync. */
const BACKOFF_MS = 15_000;

interface WatchedRoutine {
  name: string;
  routineId: string;
  trigger: FolderWatchConfig & { kind: "folder"; maxPerMinute: number };
  updatedAt: number;
}

interface Running {
  key: string;
  queue: EventQueue<FolderEvent>;
  watcher: FolderWatcher;
}

export interface RoutineWatchOptions {
  /** `routines:watchList` / `fireEvent` / `reportWatch` callers (tests swap them). */
  call?: (path: string, args?: Record<string, unknown>) => Promise<unknown>;
  dataDir: string;
  pollMs?: number;
  registry?: AgentWrites;
  syncMs?: number;
}

const isWatched = (value: unknown): value is WatchedRoutine => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const trigger = record.trigger as Record<string, unknown> | undefined;
  return (
    typeof record.routineId === "string" &&
    trigger?.kind === "folder" &&
    typeof trigger.path === "string"
  );
};

/** The settings that matter to the watcher: a change restarts it. */
const keyOf = (routine: WatchedRoutine): string => {
  const { maxPerMinute: _rate, ...watched } = routine.trigger;
  return JSON.stringify(watched);
};

export class RoutineWatch {
  readonly #opts: RoutineWatchOptions;
  readonly #call: (
    path: string,
    args?: Record<string, unknown>
  ) => Promise<unknown>;
  readonly #running = new Map<string, Running>();
  #syncTimer: ReturnType<typeof setTimeout> | undefined;
  #pumpTimer: ReturnType<typeof setInterval> | undefined;
  #stopped = false;

  constructor(opts: RoutineWatchOptions & { adminKey?: string }) {
    this.#opts = opts;
    const { adminKey } = opts;
    this.#call =
      opts.call ??
      ((path, args) => {
        if (!adminKey) {
          throw new Error("no admin key");
        }
        return runFunction(adminKey, path, args);
      });
  }

  /** Routines being watched now (tests, logs). */
  get watching(): string[] {
    return [...this.#running.keys()];
  }

  start(): void {
    this.#pumpTimer = setInterval(() => {
      this.pumpAll().catch(() => undefined);
    }, PUMP_MS);
    const tick = async (): Promise<void> => {
      let wait = this.#opts.syncMs ?? SYNC_MS;
      try {
        await this.sync();
      } catch (error) {
        log("routines", `watch list failed: ${errorMessage(error)}`);
        wait = BACKOFF_MS;
      }
      // biome-ignore lint/suspicious/noUnnecessaryConditions: stop() sets it while sync() awaits.
      if (!this.#stopped) {
        this.#syncTimer = setTimeout(tick, wait);
      }
    };
    this.#syncTimer = setTimeout(tick, 0);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#syncTimer);
    clearInterval(this.#pumpTimer);
    for (const running of this.#running.values()) {
      running.watcher.stop();
    }
    this.#running.clear();
  }

  /** Sends what each routine's rate allows. */
  async pumpAll(): Promise<void> {
    await Promise.all(
      [...this.#running.values()].map((running) => running.queue.pump())
    );
  }

  /** Starts, restarts and stops watchers to match the backend's list. */
  async sync(): Promise<void> {
    const listed = await this.#call("routines:watchList");
    const routines = (Array.isArray(listed) ? listed : []).filter(isWatched);
    const wanted = new Map(
      routines.map((routine) => [routine.routineId, routine])
    );
    for (const [routineId, running] of this.#running) {
      const routine = wanted.get(routineId);
      if (!routine || keyOf(routine) !== running.key) {
        running.watcher.stop();
        this.#running.delete(routineId);
        log("routines", `stopped watching for ${routineId}`);
      }
    }
    for (const routine of routines) {
      const running = this.#running.get(routine.routineId);
      if (running) {
        running.queue.setMaxPerMinute(routine.trigger.maxPerMinute);
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: each first scan in turn (disk-friendly).
      await this.#startOne(routine);
    }
  }

  async #startOne(routine: WatchedRoutine): Promise<void> {
    const { routineId } = routine;
    const queue = new EventQueue<FolderEvent>({
      maxPerMinute: routine.trigger.maxPerMinute,
      send: async (event) => {
        await this.#call("routines:fireEvent", {
          routineId,
          eventKey: event.eventKey,
          event: { kind: "folder", summary: event.summary, file: event.file },
        });
        log("routines", `${routine.name}: ${event.summary}`);
      },
      log: (message) => log("routines", `${routine.name}: ${message}`),
    });
    const watcher = new FolderWatcher({
      config: routine.trigger,
      agentWrites: this.#opts.registry ?? agentWrites,
      stateFile: join(
        this.#opts.dataDir,
        "routines",
        `watch-${routineId}.json`
      ),
      ...(this.#opts.pollMs ? { pollMs: this.#opts.pollMs } : {}),
      onEvent: (event) => {
        queue.push(event);
        queue.pump().catch(() => undefined);
      },
      onState: (state) => {
        this.#call("routines:reportWatch", {
          routineId,
          state: state.state,
          ...("message" in state ? { message: state.message } : {}),
        }).catch((error: unknown) =>
          log(
            "routines",
            `reporting watch state failed: ${errorMessage(error)}`
          )
        );
      },
      log: (message) => log("routines", `${routine.name}: ${message}`),
    });
    this.#running.set(routineId, { key: keyOf(routine), queue, watcher });
    try {
      await watcher.start();
      log("routines", `watching ${routine.trigger.path} for ${routine.name}`);
    } catch (error) {
      log(
        "routines",
        `watching ${routine.trigger.path} failed: ${errorMessage(error)}`
      );
    }
  }
}

/** Starts the host's folder routines; returns a stop function. */
export const watchRoutines = (
  adminKey: string,
  dataDir: string
): (() => void) => {
  const watch = new RoutineWatch({ adminKey, dataDir });
  watch.start();
  return () => watch.stop();
};
