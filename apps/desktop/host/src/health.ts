/**
 * Keeps the host up, and says so when it struggles. The host runs the agent
 * runtime and the web server in its own process: a stray rejected promise
 * or exception in either (an agent's stream ending oddly, a request that
 * failed) used to end the process, and with it the whole app, without a
 * line in host.log (Bun prints the error to stderr and exits). Now it is
 * logged and the app carries on. A periodic line records memory and how
 * late timers run, so a slow or crashing app can be told from its log.
 */
import { flushLogSync, log } from "./log.ts";

/** How often the health line is written while all is well. */
const HEALTH_EVERY_MS = 5 * 60_000;
/** The probe timer's period: how late it fires is the event-loop lag. */
const PROBE_MS = 1000;
/** A lag above this is logged at once (the app felt frozen). */
const LAG_WARN_MS = 1000;
/** At most this many crash reports per minute (one bug can repeat a lot). */
const REPORTS_PER_MINUTE = 20;
const MINUTE_MS = 60_000;
const MB = 1024 * 1024;

let reportsThisMinute = 0;
let minuteStarted = Date.now();
let suppressed = 0;

const describe = (value: unknown): string =>
  value instanceof Error
    ? (value.stack ?? value.message)
    : String(value ?? "unknown");

/** Logs a crash report, rate limited; flushed at once (the process may die). */
const report = (kind: string, value: unknown): void => {
  const now = Date.now();
  if (now - minuteStarted >= MINUTE_MS) {
    if (suppressed > 0) {
      log("host:error", `${suppressed} more errors in the last minute`);
    }
    minuteStarted = now;
    reportsThisMinute = 0;
    suppressed = 0;
  }
  reportsThisMinute += 1;
  if (reportsThisMinute > REPORTS_PER_MINUTE) {
    suppressed += 1;
    return;
  }
  log("host:error", `${kind} (the app keeps running): ${describe(value)}`);
  flushLogSync();
};

export type CrashGuardKind = "unhandled-rejection" | "uncaught-exception";

/**
 * An unhandled rejection or uncaught exception is logged instead of ending
 * the process (Bun's default, like Node's), and passed to `onCrash` (the
 * opt-in crash reports, crash-reports.ts).
 */
export const installCrashGuards = (
  onCrash?: (kind: CrashGuardKind, value: unknown) => void
): void => {
  process.on("unhandledRejection", (reason) => {
    report("unhandled promise rejection", reason);
    onCrash?.("unhandled-rejection", reason);
  });
  process.on("uncaughtException", (error) => {
    report("uncaught exception", error);
    onCrash?.("uncaught-exception", error);
  });
  process.on("exit", (code) => {
    log("host", `exiting (code ${code})`);
    flushLogSync();
  });
};

const usageLine = (lagMs: number): string => {
  const memory = process.memoryUsage();
  return `rss ${Math.round(memory.rss / MB)} MB, heap ${Math.round(memory.heapUsed / MB)} MB, event-loop lag ${Math.round(lagMs)} ms`;
};

/**
 * Logs memory and event-loop lag every HEALTH_EVERY_MS, and at once when
 * the loop was blocked for more than LAG_WARN_MS. The timer never keeps
 * the process alive.
 */
export const watchHealth = (): void => {
  let expected = Date.now() + PROBE_MS;
  let lastHealth = Date.now();
  let worstLag = 0;
  const probe = setInterval(() => {
    const now = Date.now();
    const lag = Math.max(0, now - expected);
    expected = now + PROBE_MS;
    worstLag = Math.max(worstLag, lag);
    if (lag > LAG_WARN_MS) {
      log("host:warn", `the app was blocked for ${lag} ms: ${usageLine(lag)}`);
    }
    if (now - lastHealth >= HEALTH_EVERY_MS) {
      log("host", `health: ${usageLine(worstLag)} (worst in 5 min)`);
      lastHealth = now;
      worstLag = 0;
    }
  }, PROBE_MS);
  probe.unref?.();
};
