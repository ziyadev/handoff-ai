import type { Infer } from "convex/values";
import { v } from "convex/values";
import { routineScheduleValidator } from "./routineSchedule";
import { splitWhen } from "./routineWhenSplit";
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
/**
 * A scheduled fire this far past its slot means Handoff wasn't running at
 * that time (the computer was off or asleep): longer than a fire ever waits
 * while the app runs (its job, else the sweep: SWEEP_GRACE_MS + 10 minutes).
 * 15 minutes, written out so the web app can check its copy by type.
 */
export const LATE_RUN_MS = 900_000;
/**
 * A late fire is dropped (skipped as `missed`) when the next slot is closer
 * than this share of the gap between slots: the next run covers it, instead
 * of two runs minutes apart ("woke at 6:58, 7:00 routine": one run, at 7:00).
 */
export const MISSED_RUN_NEXT_SHARE = 0.1;
/** A scheduled thread start must be at least this far ahead... */
export const SCHEDULED_START_MIN_MS = 60 * 1000;
/** ...and at most this far ahead. */
export const SCHEDULED_START_MAX_MS = 365 * 24 * 60 * 60 * 1000;

// ---- Names ---------------------------------------------------------------------

/** A derived name stays this short (a list row, a card title). */
export const ROUTINE_NAME_SOFT_MAX = 60;
const TRAILING_STOPS = /[\s.!?…,;:]+$/u;
const FIRST_LINE = /^[^\n]*/u;

const cleanLine = (text: string): string =>
  (FIRST_LINE.exec(text.trim())?.[0] ?? "").trim().replace(TRAILING_STOPS, "");

const cutAtWord = (text: string, max: number): string => {
  if (text.length <= max) {
    return text;
  }
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max / 2 ? cut.slice(0, space) : cut).replace(
    TRAILING_STOPS,
    ""
  );
};

/**
 * A routine's name from its two parts: what should happen, then when
 * ("Tell my team I'm in" + "when I join the office Wi-Fi" -> "Tell my team
 * I'm in when I join the office Wi-Fi"). The "When…" box is split first
 * (routineWhenSplit.ts): its condition is the "when" part of the name, and
 * the instruction it may carry ("when my report changes, tell me") is only
 * used when "What should happen?" is empty. The person's own "What should
 * happen?" wins, so neither part shows twice.
 */
export const routineNameOf = (what: string, when: string): string => {
  const { condition, instruction } = splitWhen(cleanLine(when));
  const action = cleanLine(what) || cleanLine(instruction ?? "");
  const moment = cleanLine(condition);
  let base = `${action} ${moment.charAt(0).toLowerCase()}${moment.slice(1)}`;
  if (action === "") {
    base = moment;
  } else if (moment === "" || base.length > ROUTINE_NAME_SOFT_MAX) {
    base = action;
  }
  const name = cutAtWord(base.trim(), ROUTINE_NAME_SOFT_MAX);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
};

// ---- Routines -------------------------------------------------------------------

export const routineStatusValidator = v.union(
  v.literal("active"),
  v.literal("paused"),
  v.literal("error")
);
export type RoutineStatus = Infer<typeof routineStatusValidator>;

/**
 * Why a routine is paused, or in error (`failures`: FAILURE_LIMIT failed
 * runs in a row; `schedule_invalid`: its schedule yields no next run;
 * `awaiting_approval`: an agent saved it and a person has to turn it on).
 */
export const routinePauseReasonValidator = v.union(
  v.literal("manual"),
  v.literal("owner_removed"),
  v.literal("owner_lost_permission"),
  v.literal("failures"),
  v.literal("schedule_invalid"),
  /** An agent set it up (create_routine / update_routine): a person turns it on. */
  v.literal("awaiting_approval"),
  /** The app it watched (or wrote to) was deleted (appLifecycle.ts). */
  v.literal("app_deleted")
);
export type RoutinePauseReason = Infer<typeof routinePauseReasonValidator>;

/** A fire while an earlier run's thread is still open: skip it, or run anyway. */
export const routineOverlapValidator = v.union(
  v.literal("skip"),
  v.literal("allow")
);
export type RoutineOverlap = Infer<typeof routineOverlapValidator>;

// ---- Triggers --------------------------------------------------------------------
//
// What starts a run (docs/plans/routines.md, "Event routines"). Unset =
// `schedule` (every routine saved before triggers existed). Event triggers
// fire one run per event, with the event's details added to the brief:
// - `folder`: a file appears in / changes in / leaves a folder on the
//   person's computer (desktop app; apps/desktop/host routine-watch.ts watches it).
// - `form_entry`: a Handoff form or table gets a new row
//   (`artifact.row_added`, routineEvents.ts).
// - `task_finished`: a task ends (done or failed).
// - `inbox_message`: something lands in the owner's Inbox.
// - `manual`: only "Run now".
// - `script`: anything else on the person's computer ("when I join the
//   office Wi-Fi", "when my battery is below 20%"): a small check the
//   trigger builder wrote (routineWhen.ts), run by the desktop host every
//   few seconds in a sandbox (apps/desktop/host watcher-sandbox.ts); a run
//   starts each time it turns true (docs/triggers.md).
//
// People never pick a kind: they write "When…" in their own words and the
// builder picks one of these (routineWhen.ts). The kinds are the built-in
// detectors it can choose from.

export const ROUTINE_TRIGGER_KINDS = [
  "schedule",
  "folder",
  "form_entry",
  "task_finished",
  "inbox_message",
  "manual",
  "script",
] as const;
export type RoutineTriggerKind = (typeof ROUTINE_TRIGGER_KINDS)[number];
export const routineTriggerKindValidator = v.union(
  v.literal("schedule"),
  v.literal("folder"),
  v.literal("form_entry"),
  v.literal("task_finished"),
  v.literal("inbox_message"),
  v.literal("manual"),
  v.literal("script")
);

/** Event kinds: every trigger that isn't a clock or a button. */
export type RoutineEventKind = Exclude<
  RoutineTriggerKind,
  "schedule" | "manual"
>;
export const routineEventKindValidator = v.union(
  v.literal("folder"),
  v.literal("form_entry"),
  v.literal("task_finished"),
  v.literal("inbox_message"),
  v.literal("script")
);

/** Which files a folder routine reacts to. `custom` reads `glob`. */
export const FOLDER_FILE_TYPES = [
  "any",
  "pdf",
  "images",
  "documents",
  "custom",
] as const;
export type FolderFileType = (typeof FOLDER_FILE_TYPES)[number];
export const folderFileTypeValidator = v.union(
  v.literal("any"),
  v.literal("pdf"),
  v.literal("images"),
  v.literal("documents"),
  v.literal("custom")
);

export const FOLDER_CHANGES = ["added", "changed", "deleted"] as const;
export type FolderChange = (typeof FOLDER_CHANGES)[number];
export const folderChangeValidator = v.union(
  v.literal("added"),
  v.literal("changed"),
  v.literal("deleted")
);

/** Folder path cap (Windows long paths fit). */
export const FOLDER_PATH_MAX = 1024;
/** Custom pattern cap, e.g. `invoice-*.{pdf,png}`. */
export const FOLDER_GLOB_MAX = 200;
/** Wait after the last write before a file counts as finished. */
export const SETTLE_SECONDS_DEFAULT = 3;
export const SETTLE_SECONDS_MAX = 600;
/** Runs one folder routine may start per minute (the rest queue). */
export const MAX_PER_MINUTE_DEFAULT = 10;
export const MAX_PER_MINUTE_MAX = 60;
/** Event runs per routine per hour, whatever the trigger (a runaway brake). */
export const EVENT_RUNS_PER_HOUR_MAX = 600;

export const folderTriggerValidator = v.object({
  kind: v.literal("folder"),
  /** Absolute path on the person's computer. */
  path: v.string(),
  fileTypes: folderFileTypeValidator,
  /** `fileTypes: "custom"`: e.g. `*.csv` or `invoice-*.{pdf,png}`. */
  glob: v.optional(v.string()),
  /** At least one. */
  changes: v.array(folderChangeValidator),
  /** Watch the folders inside it too. */
  subfolders: v.boolean(),
  /** Seconds a file must stay unchanged before it counts (still downloading). */
  settleSeconds: v.number(),
  /** On start, handle files that arrived while Handoff was closed. */
  catchUp: v.boolean(),
  /** Where the agent may file things (it may also use the watched folder). */
  destination: v.optional(v.string()),
  /** Runs started per minute; more events wait in a queue. */
  maxPerMinute: v.number(),
});
export type FolderTrigger = Infer<typeof folderTriggerValidator>;

/** The person's own words for when it runs ("When I join the office Wi-Fi"). */
export const WHEN_TEXT_MAX = 300;
/** The plain preview line the builder wrote ("I'll check every 30 s…"). */
export const WHEN_PREVIEW_MAX = 300;
/** A watcher's code (the check the builder wrote). */
export const WATCHER_CODE_MAX = 6000;
/** How often a watcher checks, in seconds. */
export const WATCH_EVERY_MIN = 10;
export const WATCH_EVERY_MAX = 3600;
export const WATCH_EVERY_DEFAULT = 30;
/** After a watcher starts a run, the next start waits at least this long. */
export const WATCH_COOLDOWN_DEFAULT = 60;
export const WATCH_COOLDOWN_MAX = 24 * 60 * 60;

/**
 * A check the trigger builder wrote for a condition no built-in detector
 * covers. The desktop host runs `code` every `everySeconds` in a sandbox
 * (read-only, no network unless `network`, CPU and time caps, a short list
 * of read-only system tools) and starts a run each time it turns true.
 */
export const scriptTriggerValidator = v.object({
  kind: v.literal("script"),
  /** The body of `async (ctx) => { … }`; returns `{ fired, details?, key? }`. */
  code: v.string(),
  everySeconds: v.number(),
  /** The check may fetch web pages (GET only). */
  network: v.boolean(),
  /** Seconds after a start before another may start (loop brake). */
  cooldownSeconds: v.number(),
});
export type ScriptTrigger = Infer<typeof scriptTriggerValidator>;

export const taskOutcomeValidator = v.union(
  v.literal("any"),
  v.literal("done"),
  v.literal("failed")
);

export const routineTriggerValidator = v.union(
  v.object({ kind: v.literal("schedule") }),
  folderTriggerValidator,
  v.object({
    kind: v.literal("form_entry"),
    /** One form or table; unset = any of the workspace's. */
    artifactId: v.optional(v.string()),
    artifactTitle: v.optional(v.string()),
  }),
  v.object({ kind: v.literal("task_finished"), outcome: taskOutcomeValidator }),
  v.object({ kind: v.literal("inbox_message") }),
  v.object({ kind: v.literal("manual") }),
  scriptTriggerValidator
);
export type RoutineTrigger = Infer<typeof routineTriggerValidator>;

/** A routine's trigger; unset = its schedule (routines from before triggers). */
export const triggerOf = (routine: {
  trigger?: RoutineTrigger;
}): RoutineTrigger => routine.trigger ?? { kind: "schedule" };

export const isEventTrigger = (
  trigger: RoutineTrigger
): trigger is Extract<RoutineTrigger, { kind: RoutineEventKind }> =>
  trigger.kind !== "schedule" && trigger.kind !== "manual";

/** Triggers the desktop host watches (folders and written checks). */
export const isWatchedTrigger = (
  trigger: RoutineTrigger
): trigger is Extract<RoutineTrigger, { kind: "folder" | "script" }> =>
  trigger.kind === "folder" || trigger.kind === "script";

/** The host's watcher state for a folder routine (routines.reportWatch). */
export const watchStateValidator = v.object({
  state: v.union(
    v.literal("watching"),
    v.literal("error"),
    v.literal("stopped")
  ),
  /** Why it can't watch ("The folder is gone"). */
  message: v.optional(v.string()),
  at: v.number(),
});

/** What happened, as a run and its brief carry it. */
export const routineEventValidator = v.object({
  kind: routineEventKindValidator,
  /** One plain line: "invoice.pdf was added to Downloads". */
  summary: v.string(),
  file: v.optional(
    v.object({
      path: v.string(),
      name: v.string(),
      /** The watched folder it's in. */
      folder: v.string(),
      size: v.optional(v.number()),
      /** "PDF", "Image", "Document", or the extension. */
      type: v.string(),
      change: folderChangeValidator,
      modifiedAt: v.optional(v.number()),
    })
  ),
  artifactId: v.optional(v.string()),
  artifactTitle: v.optional(v.string()),
  rowId: v.optional(v.string()),
  /** A new row's cells, clipped. */
  values: v.optional(v.record(v.string(), v.string())),
  threadId: v.optional(v.id("threads")),
  threadKey: v.optional(v.string()),
  threadTitle: v.optional(v.string()),
  outcome: v.optional(v.string()),
  inboxItemId: v.optional(v.id("inboxItems")),
  title: v.optional(v.string()),
  /** A written check's own words about what it saw ("Joined Office-5G"). */
  details: v.optional(v.string()),
});
export type RoutineEvent = Infer<typeof routineEventValidator>;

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
  /** Read only for `schedule` triggers (event routines keep a default). */
  schedule: routineScheduleValidator,
  /** What starts a run; unset = the schedule. */
  trigger: v.optional(routineTriggerValidator),
  /** "When…" in the person's words (<= WHEN_TEXT_MAX); unset on old routines. */
  when: v.optional(v.string()),
  /** What Handoff will do to notice it, in plain words (<= WHEN_PREVIEW_MAX). */
  whenPreview: v.optional(v.string()),
  /** `trigger.kind`, kept for the indexes; unset = schedule. */
  triggerKind: v.optional(routineTriggerKindValidator),
  /** Events that started a run (event routines). */
  eventsHandled: v.optional(v.number()),
  lastEventAt: v.optional(v.number()),
  /** Folder and check routines: what the desktop host's watcher last said. */
  watch: v.optional(watchStateValidator),
  /** An agent saved it (create_routine): its thread. */
  proposedInThreadId: v.optional(v.id("threads")),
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
  v.literal("manual"),
  /** An event trigger fired (`event` says what happened). */
  v.literal("event")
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
 * `start_error`, `timed_out` (the run's thread stalled), `missed` (Handoff
 * wasn't running at the slot and the next one was due soon). `over_budget` is
 * deprecated (budgets are gone): only old runs carry it.
 */
export const routineRunReasonValidator = v.union(
  v.literal("previous_run_open"),
  v.literal("too_many_open"),
  v.literal("over_budget"),
  v.literal("start_error"),
  v.literal("timed_out"),
  /** Over EVENT_RUNS_PER_HOUR_MAX (or the folder's per-minute cap). */
  v.literal("rate_limited"),
  v.literal("missed")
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
  /** Event runs: what happened. */
  event: v.optional(routineEventValidator),
  /** Event runs: the same event never starts two runs. */
  eventKey: v.optional(v.string()),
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
  event: v.optional(routineEventValidator),
});
export type RoutineRunRow = Infer<typeof routineRunRowValidator>;

// ---- File actions -------------------------------------------------------------------

/**
 * A move or rename an agent made in a folder routine's run (move_file,
 * routineFiles.ts), shown in the routine's Activity with Undo.
 */
export const routineFileActionFields = {
  organizationId: v.string(),
  routineId: v.id("routines"),
  threadId: v.optional(v.id("threads")),
  kind: v.union(v.literal("move"), v.literal("rename")),
  from: v.string(),
  to: v.string(),
  /** "Sorted 'invoice.pdf' → Invoices/2026-12 Acme invoice.pdf". */
  summary: v.string(),
  createdAt: v.number(),
  undoneAt: v.optional(v.number()),
  undoneBy: v.optional(v.string()),
};

export const routineFileActionRowValidator = v.object({
  _id: v.id("routineFileActions"),
  kind: v.union(v.literal("move"), v.literal("rename")),
  from: v.string(),
  to: v.string(),
  summary: v.string(),
  createdAt: v.number(),
  undoneAt: v.optional(v.number()),
  thread: v.optional(routineRunThreadValidator),
  canUndo: v.boolean(),
});
export type RoutineFileActionRow = Infer<typeof routineFileActionRowValidator>;
