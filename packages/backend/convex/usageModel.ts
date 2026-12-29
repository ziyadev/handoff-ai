import type { Infer } from "convex/values";
import { v } from "convex/values";

// The usage meter (Settings > Usage, agent cards): tokens and runs per agent
// per day, and how close each AI login is to its plan's limits. Limits come
// only from what the provider itself reports on its responses (the local
// gateway passes the headers through, llm-gateway.ts): Claude's unified
// 5-hour / weekly utilization and Codex's primary / secondary windows. No
// number here is estimated; a login that reports nothing shows no meter.

/** Agent usage per workspace, agent and UTC day (table `agentUsageDays`). */
export const agentUsageDayFields = {
  organizationId: v.string(),
  /** `orchestrator:<id>` (a lead or specialist) or `role:<id>` (a worker role). */
  agentKey: v.string(),
  /** UTC calendar day, `YYYY-MM-DD` (dayKey). */
  day: v.string(),
  inputTokens: v.number(),
  outputTokens: v.number(),
  /** Of `inputTokens`, read from the provider's prompt cache. */
  cachedInputTokens: v.number(),
  /** Turns (orchestrator) or runs (worker) that finished this day. */
  runs: v.number(),
  costUsd: v.number(),
  updatedAt: v.number(),
};

export const limitStatusValidator = v.union(
  v.literal("ok"),
  v.literal("warning"),
  v.literal("limited")
);
export type LimitStatus = Infer<typeof limitStatusValidator>;

export const limitWindowValidator = v.object({
  /** `5h`, `7d`, `7d_opus`, `primary`, … (stable per provider). */
  id: v.string(),
  /** "5-hour", "Weekly", "Weekly (Opus)". */
  label: v.string(),
  /** 0 to 100, as the provider reported it. */
  usedPercent: v.number(),
  /** When the window resets (ms epoch), if the provider said. */
  resetsAt: v.optional(v.number()),
});
export type LimitWindow = Infer<typeof limitWindowValidator>;

/** What one response said about a login's plan limits. */
export const limitReportValidator = v.object({
  status: limitStatusValidator,
  windows: v.array(limitWindowValidator),
  /** Limited: when it lifts (ms epoch), if the provider said. */
  resetsAt: v.optional(v.number()),
  /** The window that hit the limit (limited only). */
  limitedWindow: v.optional(v.string()),
});
export type LimitReport = Infer<typeof limitReportValidator>;

/** The latest report per workspace and login (table `planLimits`). */
export const planLimitFields = {
  organizationId: v.string(),
  /** The gateway provider id: `anthropic`, `openai-codex`, … */
  login: v.string(),
  ...limitReportValidator.fields,
  /** When the limit was last hit. */
  limitedAt: v.optional(v.number()),
  updatedAt: v.number(),
};

/** At or past this share of a window the meter warns. */
export const WARN_PERCENT = 80;
const FULL_PERCENT = 100;
const MS_PER_S = 1000;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
const MINUTES_PER_WEEK = 10_080;
const HTTP_TOO_MANY = 429;
const DAY_MS = 86_400_000;
/** Days in the "this week" total (today and the six before it). */
export const WEEK_DAYS = 7;

/** The people-facing name of a login (gateway provider id). */
export const LOGIN_LABELS: Readonly<Record<string, string>> = {
  anthropic: "Claude",
  "openai-codex": "ChatGPT",
  "github-copilot": "GitHub Copilot",
  "google-antigravity": "Google AI",
  "google-gemini-cli": "Gemini CLI",
  openai: "OpenAI API key",
  openrouter: "OpenRouter",
  // Worker harnesses (their own CLI logins).
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  antigravity: "Antigravity",
  "gemini-cli": "Gemini CLI",
};

export const loginLabel = (login: string): string =>
  LOGIN_LABELS[login] ?? login;

/** `YYYY-MM-DD` (UTC) of a timestamp. */
export const dayKey = (at: number): string =>
  new Date(at).toISOString().slice(0, 10);

/** The `count` day keys ending with `today`, oldest first. */
export const lastDays = (today: string, count: number): string[] => {
  const end = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(end)) {
    return [];
  }
  return Array.from({ length: count }, (_, index) =>
    dayKey(end - (count - 1 - index) * DAY_MS)
  );
};

/** The login of a gateway model slug (`anthropic/claude-…` -> `anthropic`). */
export const loginOfModel = (slug: string): string | undefined => {
  const at = slug.indexOf("/");
  return at > 0 ? slug.slice(0, at) : undefined;
};

type Headers = Readonly<Record<string, string | undefined>>;

const lower = (headers: Headers): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      out[key.toLowerCase()] = value;
    }
  }
  return out;
};

const numberOf = (value: string | undefined): number | undefined => {
  if (value === undefined || value.trim() === "") {
    return;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const clampPercent = (value: number): number =>
  Math.min(FULL_PERCENT, Math.max(0, Math.round(value * 10) / 10));

/** An epoch in seconds (or already ms) as ms. */
const epochMs = (value: number | undefined): number | undefined => {
  if (value === undefined || value <= 0) {
    return;
  }
  // Seconds until year 5138; ms after.
  return value < 100_000_000_000 ? value * MS_PER_S : value;
};

const ANTHROPIC = "anthropic-ratelimit-unified-";
const ANTHROPIC_WINDOWS: readonly { id: string; label: string }[] = [
  { id: "5h", label: "5-hour" },
  { id: "7d", label: "Weekly" },
  { id: "7d_opus", label: "Weekly (Opus)" },
  { id: "7d_sonnet", label: "Weekly (Sonnet)" },
];
/** `representative-claim` values -> window ids. */
const ANTHROPIC_CLAIMS: Readonly<Record<string, string>> = {
  five_hour: "5h",
  seven_day: "7d",
  seven_day_opus: "7d_opus",
  seven_day_sonnet: "7d_sonnet",
};

/** Claude's subscription limits (`anthropic-ratelimit-unified-*`). */
const anthropicReport = (
  h: Record<string, string>
): LimitReport | undefined => {
  const windows: LimitWindow[] = [];
  for (const { id, label } of ANTHROPIC_WINDOWS) {
    const utilization = numberOf(h[`${ANTHROPIC}${id}-utilization`]);
    if (utilization === undefined) {
      continue;
    }
    const resetsAt = epochMs(numberOf(h[`${ANTHROPIC}${id}-reset`]));
    windows.push({
      id,
      label,
      // A fraction of the window (0..1).
      usedPercent: clampPercent(utilization * FULL_PERCENT),
      ...(resetsAt ? { resetsAt } : {}),
    });
  }
  const status = h[`${ANTHROPIC}status`];
  if (windows.length === 0 && status === undefined) {
    return;
  }
  const claim = h[`${ANTHROPIC}representative-claim`];
  const rejectedWindow = ANTHROPIC_WINDOWS.find(
    ({ id }) => h[`${ANTHROPIC}${id}-status`] === "rejected"
  )?.id;
  const limitedWindow =
    rejectedWindow ?? (claim ? ANTHROPIC_CLAIMS[claim] : undefined);
  const resetsAt =
    epochMs(numberOf(h[`${ANTHROPIC}reset`])) ??
    windows.find((window) => window.id === limitedWindow)?.resetsAt;
  const reported = statusOfAnthropic(status);
  return {
    status: reported ?? statusOfWindows(windows),
    windows,
    ...(resetsAt ? { resetsAt } : {}),
    ...(limitedWindow ? { limitedWindow } : {}),
  };
};

const statusOfAnthropic = (
  status: string | undefined
): LimitStatus | undefined => {
  if (status === "rejected") {
    return "limited";
  }
  if (status === "allowed_warning") {
    return "warning";
  }
};

/** A Codex window's label from its length (300 -> "5-hour"). */
const windowLabel = (minutes: number | undefined, fallback: string): string => {
  if (minutes === undefined || minutes <= 0) {
    return fallback;
  }
  if (minutes === MINUTES_PER_WEEK) {
    return "Weekly";
  }
  if (minutes % MINUTES_PER_DAY === 0) {
    return `${minutes / MINUTES_PER_DAY}-day`;
  }
  if (minutes % MINUTES_PER_HOUR === 0) {
    return `${minutes / MINUTES_PER_HOUR}-hour`;
  }
  return `${minutes}-minute`;
};

/** Codex's plan windows (`x-codex-primary-*`, `x-codex-secondary-*`). */
const codexReport = (
  h: Record<string, string>,
  now: number
): LimitReport | undefined => {
  const windows: LimitWindow[] = [];
  for (const id of ["primary", "secondary"] as const) {
    const used = numberOf(h[`x-codex-${id}-used-percent`]);
    if (used === undefined) {
      continue;
    }
    const minutes = numberOf(h[`x-codex-${id}-window-minutes`]);
    const after = numberOf(h[`x-codex-${id}-reset-after-seconds`]);
    const resetsAt =
      epochMs(numberOf(h[`x-codex-${id}-reset-at`])) ??
      (after === undefined ? undefined : now + after * MS_PER_S);
    windows.push({
      id,
      label: windowLabel(
        minutes,
        id === "primary" ? "Short-term" : "Long-term"
      ),
      usedPercent: clampPercent(used),
      ...(resetsAt ? { resetsAt } : {}),
    });
  }
  if (windows.length === 0) {
    return;
  }
  const full = windows.find((window) => window.usedPercent >= FULL_PERCENT);
  return {
    status: statusOfWindows(windows),
    windows,
    ...(full?.resetsAt ? { resetsAt: full.resetsAt } : {}),
    ...(full ? { limitedWindow: full.id } : {}),
  };
};

const statusOfWindows = (windows: readonly LimitWindow[]): LimitStatus => {
  if (windows.some((window) => window.usedPercent >= FULL_PERCENT)) {
    return "limited";
  }
  return windows.some((window) => window.usedPercent >= WARN_PERCENT)
    ? "warning"
    : "ok";
};

/** `retry-after` (seconds, or an HTTP date) as ms epoch. */
const retryAfterMs = (
  h: Record<string, string>,
  now: number
): number | undefined => {
  const value = h["retry-after"];
  if (!value) {
    return;
  }
  const seconds = numberOf(value);
  if (seconds !== undefined) {
    return now + seconds * MS_PER_S;
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : undefined;
};

/**
 * What a provider response's headers say about the login's plan limits, or
 * undefined when they say nothing. `status` is the HTTP status: a 429 is a
 * hit limit even when the windows don't read 100% yet.
 */
export const parsePlanLimits = (
  headers: Headers,
  options: { now: number; status?: number }
): LimitReport | undefined => {
  const h = lower(headers);
  const report = anthropicReport(h) ?? codexReport(h, options.now);
  if (options.status !== HTTP_TOO_MANY) {
    return report;
  }
  const resetsAt = report?.resetsAt ?? retryAfterMs(h, options.now);
  return {
    windows: report?.windows ?? [],
    ...(report?.limitedWindow ? { limitedWindow: report.limitedWindow } : {}),
    status: "limited",
    ...(resetsAt ? { resetsAt } : {}),
  };
};

/** Header names the gateway passes through from the provider. */
export const LIMIT_HEADER = /^(?:anthropic-ratelimit-unified-|x-codex-)/u;

// ---- aggregation ---------------------------------------------------------------

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  runs: number;
  /** Input + output. */
  tokens: number;
}

export interface AgentUsageSummary {
  agentKey: string;
  /** Oldest first, one per day of the week (zeros included). */
  days: { day: string; runs: number; tokens: number }[];
  today: UsageTotals;
  week: UsageTotals;
}

interface DayRow {
  agentKey: string;
  day: string;
  inputTokens: number;
  outputTokens: number;
  runs: number;
}

const zero = (): UsageTotals => ({
  inputTokens: 0,
  outputTokens: 0,
  runs: 0,
  tokens: 0,
});

const add = (total: UsageTotals, row: DayRow): void => {
  total.inputTokens += row.inputTokens;
  total.outputTokens += row.outputTokens;
  total.runs += row.runs;
  total.tokens += row.inputTokens + row.outputTokens;
};

/**
 * Per agent: today's and this week's totals (the seven days ending
 * `today`) and the week day by day, most-used agent first. Rows outside
 * the week are ignored.
 */
export const summarizeUsage = (
  rows: readonly DayRow[],
  today: string
): AgentUsageSummary[] => {
  const week = lastDays(today, WEEK_DAYS);
  const inWeek = new Set(week);
  const byAgent = new Map<string, AgentUsageSummary>();
  for (const row of rows) {
    if (!inWeek.has(row.day)) {
      continue;
    }
    let summary = byAgent.get(row.agentKey);
    if (!summary) {
      summary = {
        agentKey: row.agentKey,
        today: zero(),
        week: zero(),
        days: week.map((key) => ({ day: key, runs: 0, tokens: 0 })),
      };
      byAgent.set(row.agentKey, summary);
    }
    add(summary.week, row);
    if (row.day === today) {
      add(summary.today, row);
    }
    const slot = summary.days.find((entry) => entry.day === row.day);
    if (slot) {
      slot.runs += row.runs;
      slot.tokens += row.inputTokens + row.outputTokens;
    }
  }
  return [...byAgent.values()].sort(
    (a, b) => b.week.tokens - a.week.tokens || b.week.runs - a.week.runs
  );
};
