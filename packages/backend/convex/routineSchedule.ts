import type { Infer } from "convex/values";
import { v } from "convex/values";
import { Cron } from "croner";

// When a routine runs (docs/plans/routines.md 1): presets that compile to a
// 5-field cron, or a custom cron, read in an IANA timezone by croner. Pure
// module (croner + convex/values only): the web app imports it for the
// schedule builder's validation and "Next runs" preview.

/** Shortest gap a custom cron may leave between two runs. */
export const MIN_INTERVAL_MS = 3_600_000;
/** Longest custom cron expression accepted. */
export const CUSTOM_CRON_MAX = 100;
/** Runs checked for the minimum gap of a custom cron. */
const GAP_CHECK_RUNS = 50;
const CRON_FIELDS = 5;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const DAYS_PER_WEEK = 7;
const TIMEZONE_MAX = 64;

/** Allowed characters in one custom cron field: digits, `*`, `,`, `/`, `-`. */
const CRON_FIELD = /^[0-9*,/-]+$/u;
const WHITESPACE = /\s+/u;

const timeFields = { hour: v.number(), minute: v.number() };

export const routineScheduleValidator = v.union(
  v.object({ kind: v.literal("hourly"), minute: v.number() }),
  v.object({ kind: v.literal("daily"), ...timeFields }),
  v.object({ kind: v.literal("weekdays"), ...timeFields }),
  v.object({
    kind: v.literal("weekly"),
    /** 0 = Sunday .. 6 = Saturday; 1-7 unique days. */
    days: v.array(v.number()),
    ...timeFields,
  }),
  v.object({ kind: v.literal("custom"), cron: v.string() })
);
export type RoutineSchedule = Infer<typeof routineScheduleValidator>;
export type RoutineScheduleKind = RoutineSchedule["kind"];

export const ROUTINE_SCHEDULE_KINDS = [
  "hourly",
  "daily",
  "weekdays",
  "weekly",
  "custom",
] as const satisfies readonly RoutineScheduleKind[];

/** Short day names, indexed 0 = Sunday .. 6 = Saturday. */
export const WEEKDAY_LABELS = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const;
/** Display order of days: Monday first. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const normalizeCron = (cron: string) => cron.trim().split(WHITESPACE).join(" ");

const sortedDays = (days: readonly number[]) =>
  [...new Set(days)].sort((a, b) => a - b);

/** The 5-field cron expression a schedule runs on. */
export const toCron = (schedule: RoutineSchedule): string => {
  switch (schedule.kind) {
    case "hourly":
      return `${schedule.minute} * * * *`;
    case "daily":
      return `${schedule.minute} ${schedule.hour} * * *`;
    case "weekdays":
      return `${schedule.minute} ${schedule.hour} * * 1-5`;
    case "weekly":
      return `${schedule.minute} ${schedule.hour} * * ${sortedDays(schedule.days).join(",")}`;
    default:
      return normalizeCron(schedule.cron);
  }
};

/** Whether `timezone` is an IANA zone name this runtime knows. */
export const isTimeZone = (timezone: string): boolean => {
  if (timezone.length === 0 || timezone.length > TIMEZONE_MAX) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(0);
    return true;
  } catch {
    return false;
  }
};

const isIntIn = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

const timeError = (schedule: {
  hour: number;
  minute: number;
}): string | null => {
  if (!isIntIn(schedule.hour, 0, HOURS_PER_DAY - 1)) {
    return "Pick an hour between 0 and 23.";
  }
  if (!isIntIn(schedule.minute, 0, MINUTES_PER_HOUR - 1)) {
    return "Pick a minute between 0 and 59.";
  }
  return null;
};

const daysError = (days: readonly number[]): string | null => {
  if (days.length === 0) {
    return "Pick at least one day.";
  }
  if (days.length > DAYS_PER_WEEK || new Set(days).size !== days.length) {
    return "Pick each day at most once.";
  }
  if (!days.every((day) => isIntIn(day, 0, DAYS_PER_WEEK - 1))) {
    return "Days run from 0 (Sunday) to 6 (Saturday).";
  }
  return null;
};

const presetError = (schedule: RoutineSchedule): string | null => {
  switch (schedule.kind) {
    case "hourly":
      return isIntIn(schedule.minute, 0, MINUTES_PER_HOUR - 1)
        ? null
        : "Pick a minute between 0 and 59.";
    case "daily":
    case "weekdays":
      return timeError(schedule);
    case "weekly":
      return daysError(schedule.days) ?? timeError(schedule);
    default:
      return null;
  }
};

const cronSyntaxError = (cron: string): string | null => {
  if (cron.length === 0) {
    return "Enter a cron expression.";
  }
  if (cron.length > CUSTOM_CRON_MAX) {
    return `Keep the cron expression under ${CUSTOM_CRON_MAX} characters.`;
  }
  const fields = cron.split(" ");
  if (fields.length !== CRON_FIELDS) {
    return "Use exactly 5 fields: minute hour day-of-month month day-of-week.";
  }
  if (!fields.every((field) => CRON_FIELD.test(field))) {
    return "Use only digits and * , / - (no names, @nicknames, L, W, # or ?).";
  }
  return null;
};

const compile = (schedule: RoutineSchedule, timezone: string) =>
  new Cron(toCron(schedule), { timezone, mode: "5-part" });

/** Smallest gap between consecutive instants (Infinity with fewer than 2). */
const smallestGap = (runs: readonly Date[]) => {
  let gap = Number.POSITIVE_INFINITY;
  for (let i = 1; i < runs.length; i += 1) {
    gap = Math.min(gap, runs[i].getTime() - runs[i - 1].getTime());
  }
  return gap;
};

/**
 * Why a schedule can't be saved, or null when it's valid. Custom crons:
 * exactly 5 fields of digits and `* , / -` only; it must have a next run,
 * and the smallest gap over its next 50 runs must be at least an hour.
 */
export const scheduleError = (
  schedule: RoutineSchedule,
  timezone: string,
  now: number
): string | null => {
  if (!isTimeZone(timezone)) {
    return "Pick a valid timezone.";
  }
  const invalid =
    schedule.kind === "custom"
      ? cronSyntaxError(normalizeCron(schedule.cron))
      : presetError(schedule);
  if (invalid) {
    return invalid;
  }
  let runs: Date[];
  try {
    runs = compile(schedule, timezone).nextRuns(GAP_CHECK_RUNS, new Date(now));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return `Invalid cron expression: ${reason.replace("CronPattern: ", "")}`;
  }
  if (runs.length === 0) {
    return "This schedule never runs.";
  }
  if (schedule.kind === "custom" && smallestGap(runs) < MIN_INTERVAL_MS) {
    return "Routines run at most once an hour.";
  }
  return null;
};

/**
 * The next `count` run times (ms) strictly after `from`; empty when the
 * schedule or timezone is invalid or it never runs again.
 */
export const nextRuns = (
  schedule: RoutineSchedule,
  timezone: string,
  from: number,
  count: number
): number[] => {
  if (count <= 0) {
    return [];
  }
  try {
    return compile(schedule, timezone)
      .nextRuns(count, new Date(from))
      .map((run) => run.getTime());
  } catch {
    return [];
  }
};

const pad = (value: number) => String(value).padStart(2, "0");
const clock = (schedule: { hour: number; minute: number }) =>
  `${pad(schedule.hour)}:${pad(schedule.minute)}`;

const WEEKDAYS_KEY = "1,2,3,4,5";

const weeklyText = (days: readonly number[], at: string) => {
  const unique = sortedDays(days);
  if (unique.length === DAYS_PER_WEEK) {
    return `Daily at ${at}`;
  }
  if (unique.join(",") === WEEKDAYS_KEY) {
    return `Weekdays at ${at}`;
  }
  const names = WEEK_ORDER.filter((day) => unique.includes(day)).map(
    (day) => WEEKDAY_LABELS[day]
  );
  return `${names.join(", ")} at ${at}`;
};

const scheduleText = (schedule: RoutineSchedule): string => {
  switch (schedule.kind) {
    case "hourly":
      return `Every hour at :${pad(schedule.minute)}`;
    case "daily":
      return `Daily at ${clock(schedule)}`;
    case "weekdays":
      return `Weekdays at ${clock(schedule)}`;
    case "weekly":
      return weeklyText(schedule.days, clock(schedule));
    default:
      return `Custom: ${normalizeCron(schedule.cron)}`;
  }
};

/** "Weekdays at 09:00 (Europe/Paris)", "Custom: 0 9 1 * * (UTC)". */
export const describeSchedule = (
  schedule: RoutineSchedule,
  timezone: string
): string => `${scheduleText(schedule)} (${timezone})`;
