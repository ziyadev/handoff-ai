import { useEffect, useState } from "react";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { formatDateTimeValue, formatTimeValue } from "#/lib/format-date.ts";

// A worker run stopped by the workspace's harness connection
// (`sessions.errorCode`): never connected, the login was rejected, or the
// plan's usage limit was hit. Shared by the thread card and the inbox row.

export type HarnessBlockCode =
  | "needs_connection"
  | "needs_reconnect"
  | "usage_limit";

const BLOCK_CODES: readonly string[] = [
  "needs_connection",
  "needs_reconnect",
  "usage_limit",
] satisfies readonly HarnessBlockCode[];

export const isHarnessBlockCode = (
  code: string | undefined
): code is HarnessBlockCode => code !== undefined && BLOCK_CODES.includes(code);

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TWO_DIGITS = 2;

const sameDay = (a: number, b: number) =>
  new Date(a).toDateString() === new Date(b).toDateString();

/** "3:00 PM" today, else "Nov 25, 3:00 PM" (the viewer's zone and style). */
export const resetTimeLabel = (resetsAt: number, now: number): string =>
  sameDay(resetsAt, now)
    ? formatTimeValue(resetsAt)
    : formatDateTimeValue(resetsAt);

/** "2d 4h", "2h 14m", "14m 05s" or "42s" until `ms` runs out. */
export const countdownLabel = (ms: number): string => {
  const left = Math.max(0, ms);
  if (left >= DAY) {
    return `${Math.floor(left / DAY)}d ${Math.floor((left % DAY) / HOUR)}h`;
  }
  if (left >= HOUR) {
    return `${Math.floor(left / HOUR)}h ${Math.floor((left % HOUR) / MINUTE)}m`;
  }
  if (left >= MINUTE) {
    const seconds = String(Math.floor((left % MINUTE) / SECOND)).padStart(
      TWO_DIGITS,
      "0"
    );
    return `${Math.floor(left / MINUTE)}m ${seconds}s`;
  }
  return `${Math.ceil(left / SECOND)}s`;
};

/**
 * The current time, ticking every second until `until` passes (then it
 * stops). Without `until` it never ticks.
 */
export const useTickUntil = (until: number | undefined): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === undefined || Date.now() >= until) {
      return;
    }
    const timer = setInterval(() => {
      const next = Date.now();
      setNow(next);
      if (next >= until) {
        clearInterval(timer);
      }
    }, SECOND);
    return () => clearInterval(timer);
  }, [until]);
  return now;
};

/** The card / inbox title for a blocked run. */
export const blockTitle = (input: {
  code: HarnessBlockCode;
  harness: string;
  now: number;
  resetsAt?: number;
}): string => {
  const { code, harness, now, resetsAt } = input;
  if (IS_DESKTOP && code !== "usage_limit") {
    return `${harness} isn't signed in on this computer`;
  }
  if (code === "needs_connection") {
    return `${harness} isn't connected`;
  }
  if (code === "needs_reconnect") {
    return `${harness} needs to be reconnected`;
  }
  if (resetsAt === undefined) {
    return `${harness} usage limit reached`;
  }
  const verb = resetsAt > now ? "resets" : "reset";
  return `${harness} usage limit reached — ${verb} ${resetTimeLabel(resetsAt, now)}`;
};

/** Short state label for badges ("Not connected", ...). */
export const blockBadge: Record<HarnessBlockCode, string> = {
  needs_connection: IS_DESKTOP ? "Not signed in" : "Not connected",
  needs_reconnect: IS_DESKTOP ? "Not signed in" : "Needs reconnect",
  usage_limit: "Usage limit",
};
