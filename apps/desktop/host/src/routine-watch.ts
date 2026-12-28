/**
 * Routines this computer watches (docs/triggers.md): folder routines and
 * written checks. Polls the backend for the active ones
 * (`routines:watchList`, admin key), runs one FolderWatcher or
 * ScriptWatcher (a sandboxed check, script-watch.ts) per routine,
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
import type { CheckEvent, ScriptTriggerConfig } from "./script-watch.ts";
import { ScriptWatcher } from "./script-watch.ts";
import type { SandboxOptions } from "./watcher-sandbox.ts";
import { runCheck } from "./watcher-sandbox.ts";

const SYNC_MS = 3000;
const PUMP_MS = 1000;
/** After the backend didn't answer, wait longer before the next sync. */
const BACKOFF_MS = 15_000;

/** A written check starts at most this many runs a minute (the rest queue). */
const CHECK_MAX_PER_MINUTE = 6;

type WatchedTrigger =
  | (FolderWatchConfig & { kind: "folder"; maxPerMinute: number })
  | (ScriptTriggerConfig & { kind: "script" });

interface WatchedRoutine {
  name: string;
  routineId: string;
  trigger: WatchedTrigger;
  updatedAt: number;
}

interface Running {
  key: string;
  queue: EventQueue<FolderEvent> | EventQueue<CheckEvent>;
  watcher: { stop: () => void };
}

export interface RoutineWatchOptions {
  /** `routines:watchList` / `fireEvent` / `reportWatch` callers (tests swap them). */
  call?: (path: string, args?: Record<string, unknown>) => Promise<unknown>;
  dataDir: string;
  pollMs?: number;
  registry?: AgentWrites;
  /** Tests: how checks run (the bun binary, runner, namespace). */
  sandbox?: SandboxOptions;
  syncMs?: number;
}

const isWatched = (value: unknown): value is WatchedRoutine => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const trigger = record.trigger as Record<string, unknown> | undefined;
  if (typeof record.routineId !== "string") {
    return false;
  }
  if (trigger?.kind === "script") {
    return typeof trigger.code === "string";
  }
  return trigger?.kind === "folder" && typeof trigger.path === "string";
};

/** The settings that matter to the watcher: a change restarts it. */
const keyOf = (routine: WatchedRoutine): string => {
  if (routine.trigger.kind === "script") {
    return JSON.stringify(routine.trigger);
  }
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
        if (routine.trigger.kind === "folder") {
          running.queue.setMaxPerMinute(routine.trigger.maxPerMinute);
        }
        continue;
      }
      if (routine.trigger.kind === "script") {
        this.#startCheck(routine, routine.trigger);
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: each first scan in turn (disk-friendly).
      await this.#startOne(routine, routine.trigger);
    }
  }

  #reportState(
    routineId: string,
    state: { message?: string; state: string }
  ): void {
    this.#call("routines:reportWatch", {
      routineId,
      state: state.state,
      ...(state.message ? { message: state.message } : {}),
    }).catch((error: unknown) =>
      log("routines", `reporting watch state failed: ${errorMessage(error)}`)
    );
  }

  #startCheck(routine: WatchedRoutine, trigger: ScriptTriggerConfig): void {
    const { routineId } = routine;
    const queue = new EventQueue<CheckEvent>({
      maxPerMinute: CHECK_MAX_PER_MINUTE,
      send: async (event) => {
        await this.#call("routines:fireEvent", {
          routineId,
          eventKey: event.eventKey,
          event: {
            kind: "script",
            summary: event.summary,
            ...(event.details ? { details: event.details } : {}),
          },
        });
        log("routines", `${routine.name}: ${event.summary}`);
      },
      log: (message) => log("routines", `${routine.name}: ${message}`),
    });
    const watcher = new ScriptWatcher({
      config: trigger,
      run: (input) => runCheck(input, this.#opts.sandbox),
      stateFile: join(
        this.#opts.dataDir,
        "routines",
        `check-${routineId}.json`
      ),
      onEvent: (event) => {
        queue.push(event);
        queue.pump().catch(() => undefined);
      },
      onState: (state) => this.#reportState(routineId, state),
      log: (message) => log("routines", `${routine.name}: ${message}`),
    });
    this.#running.set(routineId, { key: keyOf(routine), queue, watcher });
    watcher.start();
    log(
      "routines",
      `checking every ${trigger.everySeconds} s for ${routine.name}`
    );
  }

  async #startOne(
    routine: WatchedRoutine,
    trigger: FolderWatchConfig & { maxPerMinute: number }
  ): Promise<void> {
    const { routineId } = routine;
    const queue = new EventQueue<FolderEvent>({
      maxPerMinute: trigger.maxPerMinute,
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
      config: trigger,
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
      onState: (state) => this.#reportState(routineId, state),
      log: (message) => log("routines", `${routine.name}: ${message}`),
    });
    this.#running.set(routineId, { key: keyOf(routine), queue, watcher });
    try {
      await watcher.start();
      log("routines", `watching ${trigger.path} for ${routine.name}`);
    } catch (error) {
      log(
        "routines",
        `watching ${trigger.path} failed: ${errorMessage(error)}`
      );
    }
  }
}

/** Starts the host's watched routines; returns a stop function. */
export const watchRoutines = (
  adminKey: string,
  dataDir: string
): (() => void) => {
  const watch = new RoutineWatch({ adminKey, dataDir });
  watch.start();
  return () => watch.stop();
};
