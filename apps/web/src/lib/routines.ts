import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type {
  RoutinePauseReason,
  RoutineRunRow,
  RoutineRunTrigger,
  RoutineRunViewStatus,
  RoutineStatus,
} from "@handoff/backend/convex/routineModel";
import type {
  RoutineSchedule,
  RoutineScheduleKind,
} from "@handoff/backend/convex/routineSchedule";
import { useQuery } from "@tanstack/react-query";
import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { threadErrorMessage } from "#/lib/threads.ts";

// Routines (docs/plans/routines.md): saved, scheduled agent runs. Each fire
// opens a thread on the owner's Claude subscription. Reads are live Convex
// subscriptions (api.routines.*); the schedule maths is the backend's own
// pure module (routineSchedule.ts), so the builder's preview and validation
// match what the server will save.

export type {
  RoutinePauseReason,
  RoutineRunReason,
  RoutineRunRow,
  RoutineRunTrigger,
  RoutineRunViewStatus,
  RoutineStatus,
} from "@handoff/backend/convex/routineModel";
export type {
  RoutineSchedule,
  RoutineScheduleKind,
} from "@handoff/backend/convex/routineSchedule";

export type RoutineId = Id<"routines">;
export type RoutineRow = FunctionReturnType<typeof api.routines.list>[number];

/** Routines of the active workspace, newest first. */
export const routinesQuery = convexQuery(api.routines.list, {});
/** One routine (null when missing or in another workspace). */
export const routineQuery = (routineId: RoutineId) =>
  convexQuery(api.routines.get, { routineId });

/**
 * A routine's name for the top-bar breadcrumb: `isPending` until the query
 * resolves; undefined name once it's missing (or the id is malformed).
 * Skipped when `routineId` is undefined (not on a routine page).
 */
export const useRoutineName = (routineId: string | undefined) => {
  const { data, isError } = useQuery(
    convexQuery(
      api.routines.get,
      routineId === undefined
        ? "skip"
        : // The route param is the Convex id; a malformed one fails the query.
          { routineId: routineId as RoutineId }
    )
  );
  return {
    name: data?.name,
    isPending: routineId !== undefined && data === undefined && !isError,
  };
};

export const RUN_PAGE_SIZE = 20;

/** A routine's run history, newest first; `loadMore` pages on. */
export const useRoutineRuns = (routineId: RoutineId) =>
  usePaginatedQuery(
    api.routines.runs,
    { routineId },
    { initialNumItems: RUN_PAGE_SIZE }
  );

/** How many runs the "Next runs" previews list. */
export const PREVIEW_RUNS = 5;

/** The browser's IANA zone (the default for a new routine). */
export const browserTimeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone;

// ---- Labels -------------------------------------------------------------------------

export const scheduleKindLabel: Record<RoutineScheduleKind, string> = {
  hourly: "Hourly",
  daily: "Daily",
  weekdays: "Weekdays",
  weekly: "Weekly",
  custom: "Advanced schedule",
};

export const routineStatusLabel: Record<RoutineStatus, string> = {
  active: "Active",
  paused: "Paused",
  error: "Error",
};

export const pauseReasonText: Record<RoutinePauseReason, string> = {
  manual: "Paused manually.",
  schedule_invalid: "Schedule can't produce a next run — edit it.",
  owner_removed: "Paused because its owner left the workspace.",
  owner_lost_permission:
    "Paused because its owner can no longer start threads.",
  failures: "Stopped after 3 failed runs in a row.",
  awaiting_approval:
    "An agent suggested this routine. It starts once you turn it on.",
};

export const runStatusLabel: Record<RoutineRunViewStatus, string> = {
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
  skipped: "Skipped",
};

export const runTriggerLabel: Record<RoutineRunTrigger, string> = {
  schedule: "Scheduled",
  manual: "Manual",
  event: "Event",
};

/**
 * `MAX_OPEN_RUNS` of convex/routineModel.ts. The type makes a changed cap a
 * type error here; importing the value would put the backend's cron parser in
 * the first bundle of every page.
 */
const MAX_OPEN_RUNS: typeof import("@handoff/backend/convex/routineModel").MAX_OPEN_RUNS = 3;

/** Why a run didn't open a thread, or null when it did. */
export const runReasonText = (run: RoutineRunRow): string | null => {
  const { reason } = run;
  if (reason === "previous_run_open") {
    const blocker = run.thread?.key ?? "the previous run";
    return `Skipped — ${blocker} was still open`;
  }
  if (reason === "too_many_open") {
    return `Skipped — ${MAX_OPEN_RUNS} runs still open`;
  }
  if (reason === "over_budget") {
    // Old runs only: budgets are gone and nothing skips for cost any more.
    return "Skipped — monthly budget reached";
  }
  if (reason === "rate_limited") {
    return "Skipped — too many events at once (it handles the rest as they settle)";
  }
  if (reason === "start_error") {
    return `Failed to start: ${run.error ?? "unknown error"}`;
  }
  if (reason === "timed_out") {
    return "Timed out — its thread was still open after 24 hours";
  }
  return null;
};

// ---- Time ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;

/** "in 12m", "in 3h", "in 2d"; "now" when due. */
export const formatIn = (at: number, now: number): string => {
  const minutes = Math.round((at - now) / MINUTE_MS);
  if (minutes < 1) {
    return "now";
  }
  if (minutes < MINUTES_PER_HOUR) {
    return `in ${minutes}m`;
  }
  if (minutes < MINUTES_PER_DAY) {
    return `in ${Math.round(minutes / MINUTES_PER_HOUR)}h`;
  }
  return `in ${Math.round(minutes / MINUTES_PER_DAY)}d`;
};

/** "Tue, Nov 25, 09:00" read in `timeZone` (for the routine's own zone). */
export const formatInZone = (
  epoch: number,
  timeZone: string,
  hour12: boolean
): string =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12,
  }).format(epoch);

/** Short weekday of `epoch` in the browser's zone ("Tue"). */
export const weekdayOf = (epoch: number): string =>
  new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(epoch);

// ---- Schedule draft ---------------------------------------------------------------------

/**
 * What the schedule builder edits. It keeps every kind's fields, so switching
 * kinds back and forth doesn't lose what was typed.
 */
export interface ScheduleDraft {
  cron: string;
  /** 0 = Sunday .. 6 = Saturday. */
  days: number[];
  kind: RoutineScheduleKind;
  /** Minute past the hour for `hourly`. */
  minute: number;
  /** "HH:MM" for daily / weekdays / weekly. */
  time: string;
}

const TWO_DIGITS = 2;
const pad = (value: number) => String(value).padStart(TWO_DIGITS, "0");
const TIME_VALUE = /^(?<hour>\d{1,2}):(?<minute>\d{2})$/u;

export const DEFAULT_SCHEDULE: ScheduleDraft = {
  kind: "weekdays",
  minute: 0,
  time: "09:00",
  days: [1],
  cron: "0 9 * * 1-5",
};

/** Parses "HH:MM"; NaN fields (rejected by `scheduleError`) when it isn't one. */
const parseTime = (time: string) => {
  const groups = TIME_VALUE.exec(time)?.groups;
  if (!groups) {
    return { hour: Number.NaN, minute: Number.NaN };
  }
  return { hour: Number(groups.hour), minute: Number(groups.minute) };
};

/** The schedule a draft saves as. */
export const toSchedule = (draft: ScheduleDraft): RoutineSchedule => {
  switch (draft.kind) {
    case "hourly":
      return { kind: "hourly", minute: draft.minute };
    case "daily":
      return { kind: "daily", ...parseTime(draft.time) };
    case "weekdays":
      return { kind: "weekdays", ...parseTime(draft.time) };
    case "weekly":
      return { kind: "weekly", days: draft.days, ...parseTime(draft.time) };
    default:
      return { kind: "custom", cron: draft.cron };
  }
};

/** A draft that edits `schedule` (other kinds keep the defaults). */
export const draftFromSchedule = (schedule: RoutineSchedule): ScheduleDraft => {
  switch (schedule.kind) {
    case "hourly":
      return { ...DEFAULT_SCHEDULE, kind: "hourly", minute: schedule.minute };
    case "custom":
      return { ...DEFAULT_SCHEDULE, kind: "custom", cron: schedule.cron };
    case "weekly":
      return {
        ...DEFAULT_SCHEDULE,
        kind: "weekly",
        days: schedule.days,
        time: `${pad(schedule.hour)}:${pad(schedule.minute)}`,
      };
    default:
      return {
        ...DEFAULT_SCHEDULE,
        kind: schedule.kind,
        time: `${pad(schedule.hour)}:${pad(schedule.minute)}`,
      };
  }
};

// ---- Errors -------------------------------------------------------------------------

/** The backend's user-facing message, or `fallback` for anything else. */
export const routineErrorMessage = (error: unknown, fallback: string) =>
  threadErrorMessage(error, fallback);
