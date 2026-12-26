import type { Infer } from "convex/values";
import { v } from "convex/values";
import { routineScheduleValidator } from "./routineSchedule";
import {
  permissionModeValidator,
  storedPriorityValidator,
  threadStatusValidator,
} from "./threadModel";

// Routines: saved, scheduled agent runs (docs/plans/routines.md). Each fire
// opens a thread with source `routine` that runs on the owner's Claude
// subscription. Validators and caps only; pure module, safe to import from
// schema.ts, tests and the web app.

// ---- Caps ---------------------------------------------------------------------

/** Routines per workspace. */
export const MAX_ROUTINES = 50;
export const ROUTINE_NAME_MAX = 80;
/** Failed runs in a row that put a routine in `error`. */
export const FAILURE_LIMIT = 3;
/** A failed run's stored error text cap. */
export const ROUTINE_RUN_ERROR_MAX = 300;
/** `started` runs settled per fire, newest first (routines.fire step 3). */
export const MAX_SETTLE_RUNS = 20;
/** With overlap `allow`, a fire is skipped while this many runs are still open. */
export const MAX_OPEN_RUNS = 3;
/** Overdue routines / scheduled starts re-fired per sweep. */
export const MAX_SWEEP_FIRES = 50;
/** A fire later than this behind `nextRunAt` is re-fired by the sweep. */
export const SWEEP_GRACE_MS = 2 * 60 * 1000;
/** A scheduled thread start must be at least this far ahead... */
export const SCHEDULED_START_MIN_MS = 60 * 1000;
/** ...and at most this far ahead. */
export const SCHEDULED_START_MAX_MS = 365 * 24 * 60 * 60 * 1000;

// ---- Routines -------------------------------------------------------------------

export const routineStatusValidator = v.union(
  v.literal("active"),
  v.literal("paused"),
  v.literal("error")
);
export type RoutineStatus = Infer<typeof routineStatusValidator>;

/**
 * Why a routine is paused, or in error (`failures`: FAILURE_LIMIT failed
 * runs in a row; `schedule_invalid`: its schedule yields no next run).
 */
export const routinePauseReasonValidator = v.union(
  v.literal("manual"),
  v.literal("owner_removed"),
  v.literal("owner_lost_permission"),
  v.literal("failures"),
  v.literal("schedule_invalid")
);
export type RoutinePauseReason = Infer<typeof routinePauseReasonValidator>;

/** A fire while an earlier run's thread is still open: skip it, or run anyway. */
export const routineOverlapValidator = v.union(
  v.literal("skip"),
  v.literal("allow")
);
export type RoutineOverlap = Infer<typeof routineOverlapValidator>;

export const routineFields = {
  organizationId: v.string(),
  /** <= ROUTINE_NAME_MAX. */
  name: v.string(),
  /** The thread brief; <= BRIEF_MAX. */
  prompt: v.string(),
  /** Unset = the workspace default repository at run time. */
  repositoryId: v.optional(v.id("repositories")),
  /** The orchestrator the thread is handed to; unset = the lead. */
  orchestratorId: v.optional(v.id("orchestrators")),
  priority: v.optional(storedPriorityValidator),
  /** Unset = the lead's default mode. */
  permissionMode: v.optional(permissionModeValidator),
  /** Whose Claude subscription runs it; the creator, or whoever took it over. */
  ownerUserId: v.string(),
  schedule: routineScheduleValidator,
  /** IANA zone the schedule is read in. */
  timezone: v.string(),
  status: routineStatusValidator,
  /** Set while `paused` / `error`. */
  pauseReason: v.optional(routinePauseReasonValidator),
  overlap: routineOverlapValidator,
  /** The next scheduled fire; unset while not active. */
  nextRunAt: v.optional(v.number()),
  nextRunJobId: v.optional(v.id("_scheduled_functions")),
  lastRunAt: v.optional(v.number()),
  /** Failed runs in a row, counted among runs fired after `failuresResetAt`. */
  consecutiveFailures: v.number(),
  /** Last success or resume: failed runs fired before it don't count. */
  failuresResetAt: v.optional(v.number()),
  runCount: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
};

// ---- Runs -------------------------------------------------------------------------

export const routineRunTriggerValidator = v.union(
  v.literal("schedule"),
  v.literal("manual")
);
export type RoutineRunTrigger = Infer<typeof routineRunTriggerValidator>;

/** Stored run status; `started` is settled lazily from its thread. */
export const routineRunStatusValidator = v.union(
  v.literal("started"),
  v.literal("succeeded"),
  v.literal("failed"),
  v.literal("cancelled"),
  v.literal("skipped")
);
export type RoutineRunStatus = Infer<typeof routineRunStatusValidator>;

/** Run status shown to people: a `started` run reads live from its thread. */
export const routineRunViewStatusValidator = v.union(
  v.literal("running"),
  v.literal("succeeded"),
  v.literal("failed"),
  v.literal("cancelled"),
  v.literal("skipped")
);
export type RoutineRunViewStatus = Infer<typeof routineRunViewStatusValidator>;

/**
 * Why a run was skipped or failed: `previous_run_open` (overlap `skip`),
 * `too_many_open` (overlap `allow` with MAX_OPEN_RUNS still open),
 * `start_error`, `timed_out` (the run's thread stalled). `over_budget` is
 * deprecated (budgets are gone): only old runs carry it.
 */
export const routineRunReasonValidator = v.union(
  v.literal("previous_run_open"),
  v.literal("too_many_open"),
  v.literal("over_budget"),
  v.literal("start_error"),
  v.literal("timed_out")
);
export type RoutineRunReason = Infer<typeof routineRunReasonValidator>;

export const routineRunFields = {
  routineId: v.id("routines"),
  organizationId: v.string(),
  trigger: routineRunTriggerValidator,
  /** The schedule slot it fired for (scheduled runs). */
  scheduledFor: v.optional(v.number()),
  firedAt: v.number(),
  status: routineRunStatusValidator,
  /** The run's thread; for a skipped run, the thread that blocked it. */
  threadId: v.optional(v.id("threads")),
  reason: v.optional(routineRunReasonValidator),
  /** <= ROUTINE_RUN_ERROR_MAX. */
  error: v.optional(v.string()),
  /** Who pressed "Run now". */
  triggeredBy: v.optional(v.string()),
  endedAt: v.optional(v.number()),
};

/** A run's thread as the run history shows it. */
export const routineRunThreadValidator = v.object({
  _id: v.id("threads"),
  key: v.string(),
  title: v.string(),
  status: threadStatusValidator,
});

/** One row of a routine's run history (routines.runs, RoutineRow.lastRun). */
export const routineRunRowValidator = v.object({
  _id: v.id("routineRuns"),
  trigger: routineRunTriggerValidator,
  scheduledFor: v.optional(v.number()),
  firedAt: v.number(),
  endedAt: v.optional(v.number()),
  status: routineRunViewStatusValidator,
  reason: v.optional(routineRunReasonValidator),
  error: v.optional(v.string()),
  /** Unset when the thread was deleted (or a skip had none). */
  thread: v.optional(routineRunThreadValidator),
});
export type RoutineRunRow = Infer<typeof routineRunRowValidator>;
