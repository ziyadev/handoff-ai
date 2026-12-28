/**
 * Watches one routine's written check (routine-watch.ts runs one per
 * routine; docs/triggers.md). Runs the check every `everySeconds` in the
 * sandbox (watcher-sandbox.ts), one run at a time, and starts the routine
 * when the answer turns true:
 * - edge, not level: `fired` going false -> true starts once; staying true
 *   never starts again (a `key` that changes while true counts as a new
 *   thing: each new email, each new file);
 * - the first answer after the routine is turned on only sets the baseline
 *   (already on the office Wi-Fi when you save it doesn't count);
 * - a cooldown after each start (loop brake: a run that toggles the
 *   condition can't spin), on top of the queue's per-minute cap and the
 *   backend's hourly brake and event-key dedupe;
 * - what it saw is saved (`<dataDir>/routines/check-<id>.json`), so a restart
 *   neither repeats a start nor misses the baseline;
 * - three failed checks in a row say so on the routine page ("The check
 *   failed: …"); a check that works again clears it.
 */
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { CheckInput, CheckOutcome } from "./watcher-sandbox.ts";

export interface ScriptTriggerConfig {
  code: string;
  cooldownSeconds: number;
  everySeconds: number;
  network: boolean;
}

export interface CheckEvent {
  details?: string;
  /** The same start of the same routine has the same key (backend dedupe). */
  eventKey: string;
  summary: string;
}

export type CheckState =
  | { message?: string; state: "watching" }
  | { message: string; state: "error" };

export interface ScriptWatcherOptions {
  config: ScriptTriggerConfig;
  log?: (message: string) => void;
  now?: () => number;
  onEvent: (event: CheckEvent) => void;
  onState?: (state: CheckState) => void;
  /** Runs the check (the sandbox; tests swap it). */
  run: (input: CheckInput) => Promise<CheckOutcome>;
  /** Where what it saw is kept; none in tests. */
  stateFile?: string;
}

/** Failed checks in a row before the routine page says so. */
export const FAILURES_SHOWN = 3;
/** "Right now: …" on the routine page changes at most this often. */
const DETAILS_REPORT_MS = 60_000;
const SECOND_MS = 1000;
const STATE_VERSION = 1;

interface Saved {
  /** Set once the first answer is in. */
  baselined: boolean;
  /** Random per state file: keys stay unique if the file is lost. */
  epoch: string;
  /** Starts so far. */
  fires: number;
  lastFired: boolean;
  lastFiredAt: number;
  lastKey?: string;
  /** The check's own ctx.state. */
  state: Record<string, unknown>;
  version: number;
}

const fresh = (): Saved => ({
  version: STATE_VERSION,
  epoch: randomBytes(4).toString("hex"),
  baselined: false,
  fires: 0,
  lastFired: false,
  lastFiredAt: 0,
  state: {},
});

const load = (file: string | undefined): Saved => {
  if (!(file && existsSync(file))) {
    return fresh();
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
    return parsed.version === STATE_VERSION && typeof parsed.epoch === "string"
      ? { ...fresh(), ...parsed }
      : fresh();
  } catch {
    return fresh();
  }
};

export class ScriptWatcher {
  readonly #opts: ScriptWatcherOptions;
  readonly #now: () => number;
  readonly #saved: Saved;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | undefined;
  #failures = 0;
  #reportedAt = 0;
  #reported = "";
  #stopped = false;

  constructor(opts: ScriptWatcherOptions) {
    this.#opts = opts;
    this.#now = opts.now ?? Date.now;
    this.#saved = load(opts.stateFile);
  }

  /** Starts so far (tests). */
  get fires(): number {
    return this.#saved.fires;
  }

  start(): void {
    const loop = async (): Promise<void> => {
      await this.check();
      // biome-ignore lint/suspicious/noUnnecessaryConditions: stop() sets it while check() awaits.
      if (!this.#stopped) {
        this.#timer = setTimeout(
          loop,
          this.#opts.config.everySeconds * SECOND_MS
        );
      }
    };
    this.#timer = setTimeout(loop, 0);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  /** One check (the timer calls it; tests call it directly). */
  async check(): Promise<void> {
    if (this.#running) {
      await this.#running;
      return;
    }
    this.#running = this.#checkOnce().finally(() => {
      this.#running = undefined;
    });
    await this.#running;
  }

  async #checkOnce(): Promise<void> {
    const { config } = this.#opts;
    const outcome = await this.#opts.run({
      code: config.code,
      network: config.network,
      state: this.#saved.state,
    });
    // biome-ignore lint/suspicious/noUnnecessaryConditions: stop() sets it while the check runs.
    if (this.#stopped) {
      return;
    }
    if (!outcome.ok) {
      this.#failures += 1;
      this.#opts.log?.(`check failed: ${outcome.error}`);
      if (this.#failures >= FAILURES_SHOWN) {
        this.#report({
          state: "error",
          message: `The check failed: ${outcome.error}`,
        });
      }
      return;
    }
    this.#failures = 0;
    // When the answer flips, the routine page says so at once.
    const flipped = outcome.fired !== this.#saved.lastFired;
    this.#decide(outcome);
    this.#save();
    this.#report(
      {
        state: "watching",
        ...(outcome.details ? { message: outcome.details } : {}),
      },
      flipped
    );
  }

  #decide(outcome: Extract<CheckOutcome, { ok: true }>): void {
    const saved = this.#saved;
    const now = this.#now();
    const rising =
      outcome.fired &&
      (!saved.lastFired ||
        (outcome.key !== undefined && outcome.key !== saved.lastKey));
    const cooling =
      now - saved.lastFiredAt < this.#opts.config.cooldownSeconds * SECOND_MS;
    if (saved.baselined && rising && !cooling) {
      saved.fires += 1;
      saved.lastFiredAt = now;
      const details = outcome.details?.trim();
      this.#opts.onEvent({
        eventKey: `check:${saved.epoch}:${saved.fires}`,
        summary: details || "The condition you described came true",
        ...(details ? { details } : {}),
      });
    } else if (saved.baselined && rising) {
      this.#opts.log?.("came true again during the cooldown: not started");
    }
    saved.baselined = true;
    saved.lastFired = outcome.fired;
    saved.lastKey = outcome.key;
    saved.state = outcome.state;
  }

  #report(state: CheckState, immediately = false): void {
    const text = JSON.stringify(state);
    const now = this.#now();
    const sameState = this.#reported.startsWith(`{"state":"${state.state}"`);
    if (text === this.#reported) {
      return;
    }
    if (
      !immediately &&
      sameState &&
      state.state === "watching" &&
      now - this.#reportedAt < DETAILS_REPORT_MS
    ) {
      return;
    }
    this.#reported = text;
    this.#reportedAt = now;
    this.#opts.onState?.(state);
  }

  #save(): void {
    const file = this.#opts.stateFile;
    if (!file) {
      return;
    }
    try {
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.tmp`;
      writeFileSync(temp, JSON.stringify(this.#saved));
      renameSync(temp, file);
    } catch (error) {
      this.#opts.log?.(
        `saving the check's state failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
