import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";

// Data for the usage meter (Settings > Usage, agent cards, the Team page's
// limit alert): tokens and runs per agent, and each login's plan limits as
// the provider reported them (packages/backend/convex/usage.ts).

export type UsageOverview = NonNullable<
  FunctionReturnType<typeof api.usage.overview>
>;
export type AgentUsage = UsageOverview["agents"][number];
export type LoginLimit = UsageOverview["logins"][number];
export type LimitWindow = LoginLimit["windows"][number];

const MINUTE_MS = 60_000;
const THOUSAND = 1000;
const MILLION = 1_000_000;
/** At or past this share of a window the meter turns amber. */
export const WARN_PERCENT = 80;
const FULL_PERCENT = 100;

/** Today's UTC day key (`YYYY-MM-DD`), the overview query's argument. */
export const todayKey = (now: number = Date.now()): string =>
  new Date(now).toISOString().slice(0, 10);

/** The overview for today; the day key follows the clock (once a minute). */
export const usageOverviewQuery = (today: string) =>
  convexQuery(api.usage.overview, { today });

/** The clock, ticking once a minute (limit resets, the day key). */
export const useMinuteClock = (): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
};

/** The usage overview, kept on today's day. */
export const useUsageOverview = () => {
  const now = useMinuteClock();
  const { data } = useQuery(usageOverviewQuery(todayKey(now)));
  return { overview: data ?? null, now };
};

/** "820", "12.3k", "4.1M". */
export const formatTokens = (tokens: number): string => {
  if (tokens < THOUSAND) {
    return String(Math.round(tokens));
  }
  if (tokens < MILLION) {
    return `${(tokens / THOUSAND).toFixed(tokens < 10 * THOUSAND ? 1 : 0)}k`;
  }
  return `${(tokens / MILLION).toFixed(1)}M`;
};

export const runsLabel = (runs: number): string =>
  runs === 1 ? "1 run" : `${runs} runs`;

export type MeterTone = "ok" | "warning" | "limited";

export const toneOfPercent = (percent: number): MeterTone => {
  if (percent >= FULL_PERCENT) {
    return "limited";
  }
  return percent >= WARN_PERCENT ? "warning" : "ok";
};

/**
 * A login's state now: a limit whose reset time has passed is over (the
 * provider said when), and a stale warning stays a warning until the next
 * report replaces it.
 */
export const limitStateNow = (limit: LoginLimit, now: number): MeterTone => {
  if (limit.status === "limited") {
    return limit.resetsAt !== undefined && limit.resetsAt <= now
      ? "ok"
      : "limited";
  }
  return limit.status;
};

/** A window's share now: zero once its reset time has passed. */
export const windowPercentNow = (window: LimitWindow, now: number): number =>
  window.resetsAt !== undefined && window.resetsAt <= now
    ? 0
    : window.usedPercent;

/** The window that hit the limit, else the fullest one. */
export const hitWindow = (limit: LoginLimit): LimitWindow | undefined =>
  limit.windows.find((window) => window.id === limit.limitedWindow) ??
  limit.windows.reduce<LimitWindow | undefined>(
    (fullest, window) =>
      !fullest || window.usedPercent > fullest.usedPercent ? window : fullest,
    undefined
  );

/** Logins that need the person's attention now, limited first. */
export const attentionLogins = (
  logins: readonly LoginLimit[],
  now: number
): LoginLimit[] =>
  logins
    .filter((limit) => limitStateNow(limit, now) !== "ok")
    .sort(
      (a, b) =>
        Number(limitStateNow(b, now) === "limited") -
        Number(limitStateNow(a, now) === "limited")
    );

/** Gateway logins the orchestrators can switch to (Settings > AI subscription ids). */
export const SWITCHABLE_LOGINS: readonly string[] = [
  "anthropic",
  "openai-codex",
  "google-antigravity",
  "google-gemini-cli",
];
