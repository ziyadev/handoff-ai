/**
 * Why a worker turn failed, as a code Convex can act on (the `failed` run
 * callback's `errorCode` / `resetsAt`):
 *
 * - `auth`: the harness login is dead or missing (reconnect it).
 * - `usage_limit`: the subscription's plan limit (5-hour / weekly / per
 *   model / spend cap) was hit; `resetsAt` (ms) when the CLI said when.
 *
 * Anything else (a transient 429 or "overloaded", git errors, crashes) has
 * no code and stays an ordinary failure. Structured fields from Claude
 * Code's stream-json win; the text rules are the fallback for other CLIs
 * and older builds.
 *
 * Message shapes, from the strings in the Claude Code 2.1.331 binary (the
 * container pins 2.1.330) unless noted:
 * - usage limit, current: "You've hit your 5-hour limit · resets 3pm
 *   (Etc/UTC)" (also "weekly limit", "Opus limit", "Sonnet limit", "Fable
 *   limit", "usage credit limit", "monthly spend limit", "org's monthly
 *   usage limit"; the date form is "resets Nov 25, 3pm (UTC)"), "You're out
 *   of usage credits", "Your org is out of usage · …". The assistant line
 *   carries `error: "rate_limit"` and, for a plan limit, `api_error:
 *   "usage_limit_reached"` with `api_error_params.rate_limit_info.resetsAt`
 *   (epoch seconds); a `rate_limit_event` with status `rejected` carries
 *   the same `resetsAt`.
 * - usage limit, older builds: "Claude AI usage limit reached|<epoch
 *   seconds>" (github.com/anthropics/claude-code/issues/2087, #9236) and
 *   "Claude usage limit reached. Your limit will reset at 3pm
 *   (America/Santiago)."
 * - not a usage limit: "Server is temporarily limiting requests (not your
 *   usage limit)", bare "rate limit" / 429 / "overloaded".
 * - auth: "Not logged in · Please run /login", "OAuth token revoked ·
 *   Please run /login", "Login expired · Please run /login", "Failed to
 *   authenticate. API Error: 401 {…authentication_error…OAuth token has
 *   expired…}", "Failed to authenticate: OAuth session expired and could
 *   not be refreshed", "Session expired. Please run /login to sign in
 *   again."; the assistant line carries `error: "authentication_failed"`.
 *   Copilot: "Authentication token found but could not be validated";
 *   Cursor: "The provided API key is invalid."; Antigravity CLI (headless
 *   docs): "authentication required"; Gemini CLI: "Please set an Auth
 *   method".
 * - Google usage limits: Antigravity reports a model's quota as exhausted,
 *   Gemini CLI "You have exhausted your capacity on this model".
 */

export type RunErrorCode = "auth" | "usage_limit";

export interface RunErrorClass {
  errorCode: RunErrorCode;
  /** `usage_limit` only: when the limit resets (ms since epoch). */
  resetsAt?: number;
}

/** What the CLI's structured output said about a failure (stream-json). */
export interface FailureSignals {
  /** `api_error` of the failing assistant line (`usage_limit_reached`, …). */
  apiError?: string;
  /** `error` of the failing assistant line (`authentication_failed`, …). */
  cliError?: string;
  /** A `rate_limit_event` said `rejected` (a plan limit was hit). */
  limitRejected?: boolean;
  /** Reset time the CLI reported (epoch seconds). */
  resetsAtSeconds?: number;
}

const AUTH_ERRORS = new Set(["authentication_failed", "oauth_org_not_allowed"]);
const USAGE_API_ERRORS = new Set([
  "usage_limit_reached",
  "model_requires_usage_credits",
]);

/** Only unambiguous harness-login phrases (never bare 401/403: git says those). */
const AUTH_TEXT = [
  /please run \/login/iu,
  /\bnot logged in\b/iu,
  /\boauth token (?:has expired|revoked|is invalid|expired)/iu,
  /\boauth session expired\b/iu,
  /\blogin expired\b/iu,
  /\blogin reached its time limit\b/iu,
  /\bclaude\.ai login expired\b/iu,
  /\bfailed to authenticate\b/iu,
  /\bauthentication_error\b/iu,
  /\binvalid bearer token\b/iu,
  /\bAPI Error: 401\b/iu,
  /authentication token found but could not be validated/iu,
  /no authentication information found/iu,
  /\bprovided API key is invalid\b/iu,
  /\bauthentication required\b/iu,
  /\bplease set an auth method\b/iu,
  /\binvalid authentication credentials\b/iu,
  /\bnot signed in\b/iu,
  /\bGoogle sign-in needed\b/iu,
];

/**
 * A CLI that started its own interactive Google sign-in (a sign-in link, a
 * prompt for the authorization code) instead of running: it can never
 * finish inside an agent run (no one is at its stdin), so the run fails as
 * `auth` at once and the person reconnects in Handoff, never in the chat.
 * Matched on the CLI's own plain-text output (stderr, non-JSON stdout
 * lines), never on what the agent wrote.
 */
const SIGN_IN_PROMPT = [
  /https:\/\/accounts\.google\.com\/o\/oauth2\//iu,
  /\b(?:enter|paste) (?:the |your )?authori[sz]ation code\b/iu,
  /\bauthori[sz]ation code:/iu,
  /\bwaiting for (?:authentication|sign-?in|you to sign in)\b/iu,
  /\bplease (?:sign|log) ?in (?:with|to) (?:your )?google\b/iu,
  /\bopen(?:ing)? (?:this|the following) (?:url|link) in your browser\b/iu,
];

const LINE_BREAK = /\r?\n/u;

/**
 * A CLI's own plain-text lines: its JSON event lines (which carry what the
 * agent wrote) dropped.
 */
export const plainLines = (text: string): string =>
  text
    .split(LINE_BREAK)
    .filter((line) => !line.trimStart().startsWith("{"))
    .join("\n");

/** Whether a CLI's own output shows it waiting for an interactive sign-in. */
export const isSignInPrompt = (text: string): boolean =>
  SIGN_IN_PROMPT.some((pattern) => pattern.test(text));

/** What a run that wanted an interactive Google sign-in fails with. */
export const GOOGLE_SIGN_IN_NEEDED =
  "Google sign-in needed: the agent's Google CLI isn't signed in for Handoff's agents. Reconnect Google in Handoff (Settings > AI subscription), then continue. Never paste sign-in codes into the chat.";

/** A server throttle that says outright it isn't the plan's limit. */
const NOT_A_LIMIT = /not your usage limit/iu;

const USAGE_TEXT = [
  /\busage limit reached\b/iu,
  /\byou've hit your (?:[\w'-]+ ){0,4}limit\b/iu,
  /\b(?:5-hour|weekly|opus|sonnet|session) limit reached\b/iu,
  /\byou(?:'re| are) out of (?:extra usage|usage credits|usage)\b/iu,
  /\byour (?:org|organization) is out of usage\b/iu,
  /\busage is paused for your organization\b/iu,
  /\bquota (?:exceeded|exhausted|reached)\b/iu,
  /\bpremium requests? (?:limit (?:reached|exceeded)|exhausted)\b/iu,
  /\bexhausted your (?:capacity|quota)\b/iu,
];

const EPOCH_RESET = /usage limit reached\|(?<epoch>\d{9,13})\b/iu;
const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
/**
 * "resets 3pm (Etc/UTC)", "resets 3:30pm", "resets Nov 25, 3pm (UTC)",
 * "resets Jan 2, 2027, 9am (UTC)", "will reset at 3pm (America/Santiago)".
 */
const HUMAN_RESET =
  /\bresets?\s+(?:at\s+)?(?:(?<month>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?<day>\d{1,2}),?\s+(?:(?<year>\d{4}),?\s+)?(?:at\s+)?)?(?<hour>\d{1,2})(?::(?<minute>\d{2}))?\s*(?<ampm>am|pm)\b(?:\s*\((?<zone>[^()]{1,64})\))?/iu;

const MS_PER_SECOND = 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** A reset further out than this (or long past) is a misparse: dropped. */
const MAX_RESET_AHEAD_MS = 32 * MS_PER_DAY;
const RESET_SLACK_MS = 5 * 60 * 1000;
const EPOCH_MS_DIGITS = 13;
const HOURS_HALF_DAY = 12;

const plausible = (resetsAt: number, now: number): number | undefined =>
  Number.isFinite(resetsAt) &&
  resetsAt > now - RESET_SLACK_MS &&
  resetsAt <= now + MAX_RESET_AHEAD_MS
    ? resetsAt
    : undefined;

const validZone = (zone: string | undefined): string => {
  if (!zone) {
    return "UTC"; // Containers run without TZ: the CLI prints UTC times.
  }
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: zone.trim(),
    }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
};

interface WallTime {
  day: number;
  hour: number;
  minute: number;
  /** 0-based. */
  month: number;
  year: number;
}

/** The wall-clock time at `utcMs` in `zone`. */
const wallTimeAt = (zone: string, utcMs: number): WallTime => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(utcMs);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  return {
    year: part("year"),
    month: part("month") - 1,
    day: part("day"),
    hour: part("hour") % 24,
    minute: part("minute"),
  };
};

/** Offset of `zone` from UTC at `utcMs` (ms; positive east of UTC). */
const zoneOffset = (zone: string, utcMs: number): number => {
  const wall = wallTimeAt(zone, utcMs);
  const asUtc = Date.UTC(
    wall.year,
    wall.month,
    wall.day,
    wall.hour,
    wall.minute
  );
  return asUtc - Math.floor(utcMs / 60_000) * 60_000;
};

/** The instant a wall-clock time in `zone` names (DST-safe to the hour). */
const zonedToUtc = (zone: string, wall: WallTime): number => {
  const guess = Date.UTC(
    wall.year,
    wall.month,
    wall.day,
    wall.hour,
    wall.minute
  );
  const first = guess - zoneOffset(zone, guess);
  return guess - zoneOffset(zone, first);
};

const hour24 = (hour: number, ampm: string): number => {
  const base = hour % HOURS_HALF_DAY;
  return ampm.toLowerCase() === "pm" ? base + HOURS_HALF_DAY : base;
};

/** A human "resets …" phrase as an instant (the next one after `now`). */
const humanReset = (text: string, now: number): number | undefined => {
  const groups = HUMAN_RESET.exec(text)?.groups;
  if (!(groups?.hour && groups.ampm)) {
    return;
  }
  const hour = Number(groups.hour);
  const minute = Number(groups.minute ?? 0);
  if (hour < 1 || hour > HOURS_HALF_DAY || minute > 59) {
    return;
  }
  const zone = validZone(groups.zone);
  const today = wallTimeAt(zone, now);
  const time = { hour: hour24(hour, groups.ampm), minute };
  if (groups.month && groups.day) {
    const month = MONTHS.indexOf(groups.month.slice(0, 3).toLowerCase());
    const day = Number(groups.day);
    const year = groups.year ? Number(groups.year) : today.year;
    const at = zonedToUtc(zone, { year, month, day, ...time });
    // No year printed = this year, unless that date already went by.
    const rolled =
      !groups.year && at < now - MS_PER_DAY
        ? zonedToUtc(zone, { year: year + 1, month, day, ...time })
        : at;
    return plausible(rolled, now);
  }
  const at = zonedToUtc(zone, { ...today, ...time });
  const next =
    at <= now - RESET_SLACK_MS
      ? zonedToUtc(zone, { ...today, day: today.day + 1, ...time })
      : at;
  return plausible(next, now);
};

/** When a usage limit resets, from the CLI's text (ms), if it says. */
export const parseResetTime = (
  text: string,
  now: number = Date.now()
): number | undefined => {
  const epoch = EPOCH_RESET.exec(text)?.groups?.epoch;
  if (epoch) {
    const value = Number(epoch);
    return plausible(
      epoch.length >= EPOCH_MS_DIGITS ? value : value * MS_PER_SECOND,
      now
    );
  }
  return humanReset(text, now);
};

const isAuthText = (text: string): boolean =>
  AUTH_TEXT.some((pattern) => pattern.test(text)) || isSignInPrompt(text);

const isUsageText = (text: string): boolean =>
  !NOT_A_LIMIT.test(text) && USAGE_TEXT.some((pattern) => pattern.test(text));

const usageLimit = (resetsAt: number | undefined): RunErrorClass =>
  resetsAt === undefined
    ? { errorCode: "usage_limit" }
    : { errorCode: "usage_limit", resetsAt };

/**
 * The code for a failed turn: structured CLI signals first, then the text
 * rules. Undefined = an ordinary failure.
 */
export const classifyRunFailure = (
  text: string,
  signals: FailureSignals = {},
  now: number = Date.now()
): RunErrorClass | undefined => {
  if (signals.cliError && AUTH_ERRORS.has(signals.cliError)) {
    return { errorCode: "auth" };
  }
  const structuredLimit =
    (signals.apiError !== undefined &&
      USAGE_API_ERRORS.has(signals.apiError)) ||
    (signals.cliError === "rate_limit" && signals.limitRejected === true);
  const signalReset =
    signals.resetsAtSeconds === undefined
      ? undefined
      : plausible(signals.resetsAtSeconds * MS_PER_SECOND, now);
  if (structuredLimit) {
    return usageLimit(signalReset ?? parseResetTime(text, now));
  }
  if (isAuthText(text)) {
    return { errorCode: "auth" };
  }
  if (isUsageText(text)) {
    return usageLimit(parseResetTime(text, now) ?? signalReset);
  }
};
