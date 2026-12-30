import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { errorMessage, memberPermissions } from "./handoffTools/actor";
import { isDesktop } from "./harnessFallback";
import type { PermissionMap } from "./permissions";
import { hasCapability } from "./permissions";
import { rateLimiter } from "./ratelimits";
import { DAY_MS, ROUTINE_RUN_RETENTION_DAYS } from "./retention";
import { cancelRoutineJob, deleteRoutine } from "./routineCleanup";
import type {
  RoutineEvent,
  RoutinePauseReason,
  RoutineRunRow,
  RoutineRunViewStatus,
  RoutineTrigger,
} from "./routineModel";
import {
  EVENT_RUNS_PER_HOUR_MAX,
  FAILURE_LIMIT,
  isWatchedTrigger,
  LATE_RUN_MS,
  MAX_OPEN_RUNS,
  MAX_ROUTINES,
  MAX_SETTLE_RUNS,
  MAX_SWEEP_FIRES,
  MISSED_RUN_NEXT_SHARE,
  ROUTINE_NAME_MAX,
  ROUTINE_RUN_ERROR_MAX,
  routineEventValidator,
  routineOverlapValidator,
  routineRunRowValidator,
  routineRunTriggerValidator,
  routineTriggerValidator,
  SWEEP_GRACE_MS,
  triggerOf,
  watchStateValidator,
} from "./routineModel";
import {
  notifyRoutineSkipped,
  notifyRoutineStopped,
  resolveRoutineRows,
} from "./routineNotify";
import type { RoutineSchedule } from "./routineSchedule";
import {
  isTimeZone,
  nextRuns,
  routineScheduleValidator,
  scheduleError,
  toCron,
} from "./routineSchedule";
import { cleanTrigger, eventBrief, eventRunLabel } from "./routineTriggers";
import { clipPreview, clipWhen } from "./routineWhenModel";
import schema from "./schema";
import { requirePermissionModeSetter } from "./threadAccess";
import { requireRepository, workspaceMembers } from "./threadCore";
import {
  BRIEF_MAX,
  permissionModeValidator,
  storedPriority,
  threadError,
  threadKey,
  threadPriorityValidator,
} from "./threadModel";
import { takesHandoffs } from "./threadOps";
import { createManualThread } from "./threads";
import { requireActive, requirePermission, resolveActive } from "./workspaces";

// Routines: saved, scheduled agent runs (docs/plans/routines.md). Reads: any
// member. Create: `thread:create` (the creator owns it). Update, run now,
// resume: the owner (it runs on their Claude subscription). Pause, remove:
// the owner or `agent:manage`. Take over: `agent:manage` + `thread:create`.

/** Shown when a routine's owner is no longer a workspace member. */
const FORMER_MEMBER = "Former member";

/**
 * A routine as the web shows it: the stored routine (without its scheduler
 * job id), names resolved, what the viewer may do, and its latest run.
 */
const routineRowValidator = schema
  .doc("routines")
  .omit("nextRunJobId")
  .extend({
    ownerName: v.string(),
    repoFullName: v.optional(v.string()),
    orchestratorName: v.optional(v.string()),
    /** The viewer owns it and may start threads: edit, run now, resume. */
    canEdit: v.boolean(),
    /** The viewer owns it or has `agent:manage`: pause, remove. */
    canManage: v.boolean(),
    /** The viewer isn't the owner and has `agent:manage` + `thread:create`. */
    canTakeOver: v.boolean(),
    lastRun: v.union(routineRunRowValidator, v.null()),
  });

interface RoutineViewer {
  canCreate: boolean;
  canManageAgents: boolean;
  organizationId: string;
  userId: string;
}

const routineViewer = async (ctx: QueryCtx): Promise<RoutineViewer | null> => {
  const current = await resolveActive(ctx);
  if (!current?.access) {
    return null;
  }
  return {
    organizationId: current.access.organization.id,
    userId: current.userId,
    canCreate: hasCapability(current.permissions, "thread:create"),
    canManageAgents: hasCapability(current.permissions, "agent:manage"),
  };
};

/** A stored `started` run's status, read live from its thread. */
const liveRunStatus = (
  run: Doc<"routineRuns">,
  thread: Doc<"threads"> | null
): RoutineRunViewStatus => {
  if (run.status !== "started") {
    return run.status;
  }
  if (!thread || thread.status === "cancelled") {
    return "cancelled";
  }
  if (thread.status === "done") {
    return "succeeded";
  }
  if (thread.status === "failed") {
    return "failed";
  }
  return "running";
};

const runRow = async (
  ctx: QueryCtx,
  run: Doc<"routineRuns">
): Promise<RoutineRunRow> => {
  const thread = run.threadId
    ? await ctx.db.get("threads", run.threadId)
    : null;
  return {
    _id: run._id,
    trigger: run.trigger,
    scheduledFor: run.scheduledFor,
    firedAt: run.firedAt,
    endedAt: run.endedAt,
    status: liveRunStatus(run, thread),
    reason: run.reason,
    error: run.error,
    event: run.event,
    thread: thread
      ? {
          _id: thread._id,
          key: threadKey(thread.number),
          title: thread.title,
          status: thread.status,
        }
      : undefined,
  };
};

const latestRun = async (ctx: QueryCtx, routineId: Id<"routines">) => {
  const run = await ctx.db
    .query("routineRuns")
    .withIndex("by_routineId_and_firedAt", (q) => q.eq("routineId", routineId))
    .order("desc")
    .first();
  return run ? await runRow(ctx, run) : null;
};

const routineRow = async (
  ctx: QueryCtx,
  viewer: RoutineViewer,
  routine: Doc<"routines">,
  ownerNames: ReadonlyMap<string, string>
) => {
  const { nextRunJobId: _job, ...stored } = routine;
  const repository = routine.repositoryId
    ? await ctx.db.get("repositories", routine.repositoryId)
    : null;
  const orchestrator = routine.orchestratorId
    ? await ctx.db.get("orchestrators", routine.orchestratorId)
    : null;
  const isOwner = routine.ownerUserId === viewer.userId;
  return {
    ...stored,
    ownerName: ownerNames.get(routine.ownerUserId) ?? FORMER_MEMBER,
    repoFullName: repository?.fullName,
    orchestratorName: orchestrator?.name,
    canEdit: isOwner && viewer.canCreate,
    canManage: isOwner || viewer.canManageAgents,
    canTakeOver: !isOwner && viewer.canManageAgents && viewer.canCreate,
    lastRun: await latestRun(ctx, routine._id),
  };
};

const ownerNamesOf = async (ctx: QueryCtx, organizationId: string) =>
  new Map(
    (await workspaceMembers(ctx, organizationId)).map((member) => [
      member.userId,
      member.name,
    ])
  );

/** Routines of the active workspace, newest first (max MAX_ROUTINES). */
export const list = query({
  args: {},
  returns: v.array(routineRowValidator),
  handler: async (ctx) => {
    const viewer = await routineViewer(ctx);
    if (!viewer) {
      return [];
    }
    const routines = await ctx.db
      .query("routines")
      .withIndex("by_organizationId_and_createdAt", (q) =>
        q.eq("organizationId", viewer.organizationId)
      )
      .order("desc")
      .take(MAX_ROUTINES);
    const names = await ownerNamesOf(ctx, viewer.organizationId);
    return await Promise.all(
      routines.map((routine) => routineRow(ctx, viewer, routine, names))
    );
  },
});

const findRoutine = async (
  ctx: QueryCtx,
  organizationId: string,
  routineId: Id<"routines">
) => {
  const routine = await ctx.db.get("routines", routineId);
  return routine?.organizationId === organizationId ? routine : null;
};

/** One routine of the active workspace, or null. */
export const get = query({
  args: { routineId: v.id("routines") },
  returns: v.union(routineRowValidator, v.null()),
  handler: async (ctx, { routineId }) => {
    const viewer = await routineViewer(ctx);
    if (!viewer) {
      return null;
    }
    const routine = await findRoutine(ctx, viewer.organizationId, routineId);
    if (!routine) {
      return null;
    }
    const names = await ownerNamesOf(ctx, viewer.organizationId);
    return await routineRow(ctx, viewer, routine, names);
  },
});

/**
 * The routines an agent set up in this thread (create_routine), oldest
 * first: the chat shows each as one plain "Turn it on?" card.
 */
export const proposedIn = query({
  args: { threadId: v.id("threads") },
  returns: v.array(routineRowValidator),
  handler: async (ctx, { threadId }) => {
    const viewer = await routineViewer(ctx);
    if (!viewer) {
      return [];
    }
    // A workspace holds at most MAX_ROUTINES: one bounded read.
    const routines = await ctx.db
      .query("routines")
      .withIndex("by_organizationId_and_createdAt", (q) =>
        q.eq("organizationId", viewer.organizationId)
      )
      .take(MAX_ROUTINES);
    const proposed = routines.filter(
      (routine) => routine.proposedInThreadId === threadId
    );
    if (proposed.length === 0) {
      return [];
    }
    const names = await ownerNamesOf(ctx, viewer.organizationId);
    return await Promise.all(
      proposed.map((routine) => routineRow(ctx, viewer, routine, names))
    );
  },
});

/** A routine's run history, newest first. */
export const runs = query({
  args: {
    routineId: v.id("routines"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(routineRunRowValidator),
  handler: async (ctx, { routineId, paginationOpts }) => {
    const viewer = await routineViewer(ctx);
    const routine = viewer
      ? await findRoutine(ctx, viewer.organizationId, routineId)
      : null;
    if (!routine) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const result = await ctx.db
      .query("routineRuns")
      .withIndex("by_routineId_and_firedAt", (q) =>
        q.eq("routineId", routine._id)
      )
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...result,
      page: await Promise.all(result.page.map((run) => runRow(ctx, run))),
    };
  },
});

// ---- Write helpers ------------------------------------------------------------------

const THREAD_CREATE: PermissionMap = { thread: ["create"] };
const AGENT_MANAGE: PermissionMap = { agent: ["manage"] };
/** Run rows deleted per batch (removal, retention). */
const DELETE_BATCH = 200;

interface RoutineActor {
  organizationId: string;
  userId: string;
}

const actorOf = (current: {
  access: { organization: { id: string } };
  userId: string;
}): RoutineActor => ({
  organizationId: current.access.organization.id,
  userId: current.userId,
});

const enforce = async (
  ctx: MutationCtx,
  name: "routineRunNow" | "routineWrite",
  key: string
) => {
  // Edits on the desktop app (one person, their own computer) aren't
  // throttled; "Run now" keeps its per-routine limit (each run is a thread).
  if (name === "routineWrite" && isDesktop()) {
    return;
  }
  const status = await rateLimiter.limit(ctx, name, { key });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil(status.retryAfter / 1000));
    throw threadError(
      "rate_limited",
      `Too many changes. Try again in ${seconds} seconds.`
    );
  }
};

const limitWrites = async (ctx: MutationCtx, actor: RoutineActor) =>
  await enforce(ctx, "routineWrite", `${actor.organizationId}:${actor.userId}`);

const requireRoutine = async (
  ctx: MutationCtx,
  routineId: Id<"routines">,
  organizationId: string
): Promise<Doc<"routines">> => {
  const routine = await ctx.db.get("routines", routineId);
  if (routine?.organizationId !== organizationId) {
    throw threadError("not_found", "Routine not found.");
  }
  return routine;
};

const requireOwner = (routine: Doc<"routines">, actor: RoutineActor) => {
  if (routine.ownerUserId !== actor.userId) {
    throw threadError(
      "forbidden",
      "Only the routine's owner can do that: it runs on their Claude subscription. Take it over first."
    );
  }
};

/** Owner, or someone with `agent:manage` (pause, remove). */
const requireManager = async (
  ctx: MutationCtx,
  routineId: Id<"routines">
): Promise<{ actor: RoutineActor; routine: Doc<"routines"> }> => {
  const actor = actorOf(await requireActive(ctx));
  const routine = await requireRoutine(ctx, routineId, actor.organizationId);
  if (routine.ownerUserId !== actor.userId) {
    await requirePermission(ctx, AGENT_MANAGE);
  }
  await limitWrites(ctx, actor);
  return { actor, routine };
};

/** The owner with `thread:create` (edit, run now, resume). */
const requireEditor = async (
  ctx: MutationCtx,
  routineId: Id<"routines">
): Promise<{ actor: RoutineActor; routine: Doc<"routines"> }> => {
  const actor = actorOf(await requirePermission(ctx, THREAD_CREATE));
  const routine = await requireRoutine(ctx, routineId, actor.organizationId);
  requireOwner(routine, actor);
  return { actor, routine };
};

const cleanName = (name: string) => {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw threadError("invalid", "Give the routine a name.");
  }
  if (trimmed.length > ROUTINE_NAME_MAX) {
    throw threadError(
      "invalid",
      `Keep the name under ${ROUTINE_NAME_MAX} characters.`
    );
  }
  return trimmed;
};

const cleanPrompt = (prompt: string) => {
  const trimmed = prompt.trim();
  if (trimmed.length === 0) {
    throw threadError("invalid", "Tell the routine what to do.");
  }
  if (trimmed.length > BRIEF_MAX) {
    throw threadError(
      "invalid",
      `Keep the prompt under ${BRIEF_MAX} characters.`
    );
  }
  return trimmed;
};

/** Stored form: weekly days sorted and unique, a custom cron's spacing normalized. */
const normalizeSchedule = (schedule: RoutineSchedule): RoutineSchedule => {
  if (schedule.kind === "weekly") {
    return {
      ...schedule,
      days: [...new Set(schedule.days)].sort((a, b) => a - b),
    };
  }
  if (schedule.kind === "custom") {
    return { kind: "custom", cron: toCron(schedule) };
  }
  return schedule;
};

const checkSchedule = (schedule: RoutineSchedule, timezone: string) => {
  const invalid = scheduleError(schedule, timezone, Date.now());
  if (invalid) {
    throw threadError("invalid", invalid);
  }
};

/** The stored trigger, or the reason it can't be saved. */
const checkTrigger = (trigger: RoutineTrigger): RoutineTrigger => {
  const cleaned = cleanTrigger(trigger, { desktop: isDesktop() });
  if ("error" in cleaned) {
    throw threadError("invalid", cleaned.error);
  }
  return cleaned.ok;
};

/** The person's "When…" words and the approved preview, clipped. */
export const whenFields = (args: {
  when?: string;
  whenPreview?: string;
}): Pick<Doc<"routines">, "when" | "whenPreview"> => {
  const when = args.when?.trim() ? clipWhen(args.when) : undefined;
  const preview = args.whenPreview?.trim()
    ? clipPreview(args.whenPreview)
    : undefined;
  return {
    ...(when ? { when } : {}),
    ...(preview ? { whenPreview: preview } : {}),
  };
};

/** Only schedule routines have a clock: the rest wait for their event. */
const runsOnSchedule = (routine: { trigger?: RoutineTrigger }) =>
  triggerOf(routine).kind === "schedule";

const checkRepository = async (
  ctx: MutationCtx,
  organizationId: string,
  repositoryId: Id<"repositories"> | undefined
) => {
  if (repositoryId) {
    await requireRepository(ctx, repositoryId, organizationId);
  }
};

const checkOrchestrator = async (
  ctx: MutationCtx,
  organizationId: string,
  orchestratorId: Id<"orchestrators"> | undefined
) => {
  if (!orchestratorId) {
    return;
  }
  const orchestrator = await ctx.db.get("orchestrators", orchestratorId);
  const usable =
    orchestrator?.organizationId === organizationId &&
    orchestrator.archivedAt === undefined &&
    (orchestrator.isLead || takesHandoffs(orchestrator, organizationId));
  if (!usable) {
    throw threadError(
      "invalid",
      "Pick the lead or a specialist that takes hand-offs."
    );
  }
};

const STOPPED = { nextRunAt: undefined, nextRunJobId: undefined } as const;

/** Fields to patch after scheduling the next fire. */
type NextFire = Pick<Doc<"routines">, "nextRunAt" | "nextRunJobId"> &
  Partial<Pick<Doc<"routines">, "pauseReason" | "status">>;

/**
 * Schedules the routine's next fire after `from` (never before it, so a
 * fire can't schedule its own slot again); the fields to patch. When the
 * schedule yields no next run (it can't, or croner fails on it), the
 * routine goes to `error` / `schedule_invalid` instead of staying active
 * with nothing scheduled (the sweep would never see it).
 */
const scheduleNext = async (
  ctx: MutationCtx,
  routine: Pick<Doc<"routines">, "_id" | "schedule" | "timezone" | "trigger">,
  from: number
): Promise<NextFire> => {
  if (!runsOnSchedule(routine)) {
    return STOPPED;
  }
  const [next] = nextRuns(routine.schedule, routine.timezone, from, 1);
  if (next === undefined) {
    return { ...STOPPED, status: "error", pauseReason: "schedule_invalid" };
  }
  const jobId = await ctx.scheduler.runAt(next, internal.routines.fire, {
    routineId: routine._id,
    scheduledFor: next,
  });
  return { nextRunAt: next, nextRunJobId: jobId };
};

/** "Nov 24" in the routine's timezone (run thread titles). */
const runDate = (at: number, timezone: string) => {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      month: "short",
      day: "numeric",
    }).format(at);
  return isTimeZone(timezone) ? format(timezone) : format("UTC");
};

const runError = (error: unknown) =>
  errorMessage(error).slice(0, ROUTINE_RUN_ERROR_MAX);

/** "Tue, Dec 29, 07:00" in the routine's timezone (late-run notes). */
const runClock = (at: number, timezone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: isTimeZone(timezone) ? timezone : "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);

/** Whether a scheduled fire for `scheduledFor` happening at `at` is late. */
const isLate = (scheduledFor: number | undefined, at: number) =>
  scheduledFor !== undefined && at - scheduledFor >= LATE_RUN_MS;

/**
 * What a late scheduled run's agent is told: when it was due and when it
 * really started, so "this morning" or "since yesterday" are read from the
 * slot, not from whenever the computer woke up.
 */
const lateNote = (scheduledFor: number, at: number, timezone: string) => {
  const zone = isTimeZone(timezone) ? timezone : "UTC";
  return `Note: this run was due ${runClock(scheduledFor, zone)} (${zone}), but Handoff wasn't running then (the computer was off or asleep), so it started late, ${runClock(at, zone)}.`;
};

/** The routine's instruction, with the late note when the run started late. */
const scheduledBrief = (
  prompt: string,
  scheduledFor: number | undefined,
  at: number,
  timezone: string
) => {
  if (scheduledFor === undefined || !isLate(scheduledFor, at)) {
    return prompt;
  }
  const note = lateNote(scheduledFor, at, timezone);
  return `${prompt.slice(0, BRIEF_MAX - note.length - 2)}\n\n${note}`;
};

/**
 * Opens a run's thread on the owner's behalf (todo, source `routine`, on
 * their Claude subscription) and records a `started` run. Throws when the
 * thread can't be created (deleted repository, archived orchestrator...).
 */
const startRoutineRun = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  run: {
    event?: RoutineEvent;
    eventKey?: string;
    scheduledFor?: number;
    trigger: Doc<"routineRuns">["trigger"];
    triggeredBy?: string;
  }
): Promise<{ key: string; threadId: Id<"threads"> }> => {
  const now = Date.now();
  const trigger = triggerOf(routine);
  const label = run.event
    ? eventRunLabel(run.event)
    : runDate(now, routine.timezone);
  // A folder routine works on the computer's files (move_file), not in a
  // repository: none unless the person picked one.
  const repositoryId =
    trigger.kind === "folder"
      ? (routine.repositoryId ?? null)
      : routine.repositoryId;
  const created = await createManualThread(
    ctx,
    { organizationId: routine.organizationId, userId: routine.ownerUserId },
    {
      title: `${routine.name} · ${label}`.slice(0, 120),
      brief: run.event
        ? eventBrief(routine.prompt, run.event, trigger, BRIEF_MAX)
        : scheduledBrief(
            routine.prompt,
            run.trigger === "schedule" ? run.scheduledFor : undefined,
            now,
            routine.timezone
          ),
      repositoryId,
      orchestratorId: routine.orchestratorId,
      priority: routine.priority,
      permissionMode: routine.permissionMode,
      status: "todo",
      actingUserId: routine.ownerUserId,
      source: { kind: "routine", label: routine.name, routineId: routine._id },
    }
  );
  await ctx.db.insert("routineRuns", {
    routineId: routine._id,
    organizationId: routine.organizationId,
    trigger: run.trigger,
    scheduledFor: run.scheduledFor,
    firedAt: now,
    status: "started",
    threadId: created.threadId,
    triggeredBy: run.triggeredBy,
    ...(run.event ? { event: run.event } : {}),
    ...(run.eventKey ? { eventKey: run.eventKey } : {}),
  });
  const fresh = await ctx.db.get("routines", routine._id);
  await ctx.db.patch("routines", routine._id, {
    lastRunAt: now,
    runCount: (fresh?.runCount ?? routine.runCount) + 1,
    ...(run.event
      ? {
          lastEventAt: now,
          eventsHandled:
            (fresh?.eventsHandled ?? routine.eventsHandled ?? 0) + 1,
        }
      : {}),
  });
  return created;
};

// ---- Public writes -------------------------------------------------------------------

type NewRoutine = Omit<
  Doc<"routines">,
  "_creationTime" | "_id" | "triggerKind" | "nextRunAt" | "nextRunJobId"
>;

/**
 * Inserts a routine (its `triggerKind` kept for the indexes) and, when it
 * starts active on a schedule, schedules its first fire.
 */
export const insertRoutine = async (
  ctx: MutationCtx,
  fields: NewRoutine
): Promise<Id<"routines">> => {
  const { trigger, ...rest } = fields;
  const routineId = await ctx.db.insert("routines", {
    ...rest,
    ...(trigger && trigger.kind !== "schedule"
      ? { trigger, triggerKind: trigger.kind }
      : {}),
  });
  if (fields.status === "active") {
    await ctx.db.patch(
      "routines",
      routineId,
      await scheduleNext(
        ctx,
        {
          _id: routineId,
          schedule: fields.schedule,
          timezone: fields.timezone,
          trigger,
        },
        fields.createdAt
      )
    );
  }
  return routineId;
};

/**
 * Saves a routine owned by the caller. `priority: "none"` = unset;
 * `enabled: false` creates it paused; `overlap` defaults to `skip`.
 */
export const create = mutation({
  args: {
    name: v.string(),
    prompt: v.string(),
    repositoryId: v.optional(v.id("repositories")),
    orchestratorId: v.optional(v.id("orchestrators")),
    priority: v.optional(threadPriorityValidator),
    permissionMode: v.optional(permissionModeValidator),
    schedule: routineScheduleValidator,
    /** Unset = the schedule. */
    trigger: v.optional(routineTriggerValidator),
    /** "When…" in the person's words, and the preview they approved. */
    when: v.optional(v.string()),
    whenPreview: v.optional(v.string()),
    timezone: v.string(),
    overlap: v.optional(routineOverlapValidator),
    enabled: v.optional(v.boolean()),
  },
  returns: v.object({ routineId: v.id("routines") }),
  handler: async (ctx, args) => {
    const actor = actorOf(await requirePermission(ctx, THREAD_CREATE));
    await requirePermissionModeSetter(ctx, args.permissionMode);
    await limitWrites(ctx, actor);
    const name = cleanName(args.name);
    const prompt = cleanPrompt(args.prompt);
    const schedule = normalizeSchedule(args.schedule);
    checkSchedule(schedule, args.timezone);
    const trigger = args.trigger ? checkTrigger(args.trigger) : undefined;
    await checkRepository(ctx, actor.organizationId, args.repositoryId);
    await checkOrchestrator(ctx, actor.organizationId, args.orchestratorId);
    const existing = await ctx.db
      .query("routines")
      .withIndex("by_organizationId_and_createdAt", (q) =>
        q.eq("organizationId", actor.organizationId)
      )
      .take(MAX_ROUTINES);
    if (existing.length >= MAX_ROUTINES) {
      throw threadError(
        "limit",
        `A workspace can have up to ${MAX_ROUTINES} routines. Remove one first.`
      );
    }
    const enabled = args.enabled ?? true;
    const now = Date.now();
    const routineId = await insertRoutine(ctx, {
      organizationId: actor.organizationId,
      name,
      prompt,
      repositoryId: args.repositoryId,
      orchestratorId: args.orchestratorId,
      priority: args.priority ? storedPriority(args.priority) : undefined,
      permissionMode: args.permissionMode,
      ownerUserId: actor.userId,
      schedule,
      trigger,
      ...whenFields(args),
      timezone: args.timezone,
      status: enabled ? "active" : "paused",
      pauseReason: enabled ? undefined : "manual",
      overlap: args.overlap ?? "skip",
      consecutiveFailures: 0,
      runCount: 0,
      createdAt: now,
      updatedAt: now,
    });
    return { routineId };
  },
});

/**
 * The fields a new schedule / timezone patches. An active routine is
 * rescheduled, except when a fire is due (`nextRunAt <= now`): that job
 * stays, reads the new schedule and computes the next slot from it.
 */
export const retime = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  args: {
    schedule?: RoutineSchedule;
    timezone?: string;
    trigger?: RoutineTrigger;
  }
): Promise<Partial<Doc<"routines">>> => {
  const schedule = normalizeSchedule(args.schedule ?? routine.schedule);
  const timezone = args.timezone ?? routine.timezone;
  checkSchedule(schedule, timezone);
  const trigger = args.trigger ? checkTrigger(args.trigger) : routine.trigger;
  const triggerFields: Partial<Doc<"routines">> =
    trigger && trigger.kind !== "schedule"
      ? { trigger, triggerKind: trigger.kind }
      : { trigger: undefined, triggerKind: undefined };
  const kindChanged = triggerOf({ trigger }).kind !== triggerOf(routine).kind;
  const now = Date.now();
  const fireDue = routine.nextRunAt !== undefined && routine.nextRunAt <= now;
  if (routine.status !== "active" || (fireDue && !kindChanged)) {
    return { schedule, timezone, ...triggerFields };
  }
  await cancelRoutineJob(ctx, routine);
  return {
    schedule,
    timezone,
    ...triggerFields,
    ...(await scheduleNext(
      ctx,
      { _id: routine._id, schedule, timezone, trigger },
      now
    )),
  };
};

/**
 * Edits a routine (owner only). `null` clears `repositoryId`,
 * `orchestratorId` and `permissionMode`; `priority: "none"` clears it.
 * A new schedule or timezone reschedules an active routine.
 */
export const update = mutation({
  args: {
    routineId: v.id("routines"),
    name: v.optional(v.string()),
    prompt: v.optional(v.string()),
    repositoryId: v.optional(v.union(v.id("repositories"), v.null())),
    orchestratorId: v.optional(v.union(v.id("orchestrators"), v.null())),
    priority: v.optional(threadPriorityValidator),
    permissionMode: v.optional(v.union(permissionModeValidator, v.null())),
    schedule: v.optional(routineScheduleValidator),
    trigger: v.optional(routineTriggerValidator),
    when: v.optional(v.string()),
    whenPreview: v.optional(v.string()),
    timezone: v.optional(v.string()),
    overlap: v.optional(routineOverlapValidator),
  },
  returns: v.null(),
  handler: async (ctx, { routineId, when, whenPreview, ...args }) => {
    const { actor, routine } = await requireEditor(ctx, routineId);
    await requirePermissionModeSetter(ctx, args.permissionMode ?? undefined);
    await limitWrites(ctx, actor);
    const patch: Partial<Doc<"routines">> = { updatedAt: Date.now() };
    if (args.name !== undefined) {
      patch.name = cleanName(args.name);
    }
    if (args.prompt !== undefined) {
      patch.prompt = cleanPrompt(args.prompt);
    }
    if (args.repositoryId !== undefined) {
      await checkRepository(
        ctx,
        actor.organizationId,
        args.repositoryId ?? undefined
      );
      patch.repositoryId = args.repositoryId ?? undefined;
    }
    if (args.orchestratorId !== undefined) {
      await checkOrchestrator(
        ctx,
        actor.organizationId,
        args.orchestratorId ?? undefined
      );
      patch.orchestratorId = args.orchestratorId ?? undefined;
    }
    if (args.priority !== undefined) {
      patch.priority = storedPriority(args.priority);
    }
    if (args.permissionMode !== undefined) {
      patch.permissionMode = args.permissionMode ?? undefined;
    }
    if (args.overlap !== undefined) {
      patch.overlap = args.overlap;
    }
    if (when !== undefined || whenPreview !== undefined) {
      Object.assign(patch, whenFields({ when, whenPreview }));
    }
    if (
      args.schedule !== undefined ||
      args.timezone !== undefined ||
      args.trigger !== undefined
    ) {
      Object.assign(patch, await retime(ctx, routine, args));
    }
    await ctx.db.patch("routines", routine._id, patch);
    return null;
  },
});

const pause = async (ctx: MutationCtx, routine: Doc<"routines">) => {
  if (routine.status === "paused") {
    return;
  }
  await cancelRoutineJob(ctx, routine);
  await ctx.db.patch("routines", routine._id, {
    status: "paused",
    pauseReason: "manual",
    ...STOPPED,
    updatedAt: Date.now(),
  });
};

/**
 * Resumes a paused or errored routine: failures before now stop counting.
 * The stored schedule was validated when saved, so it isn't re-checked
 * (a DST repeat must not block a resume); one with no next run goes to
 * `error` / `schedule_invalid` (scheduleNext).
 */
const resume = async (ctx: MutationCtx, routine: Doc<"routines">) => {
  if (routine.status === "active") {
    return;
  }
  const now = Date.now();
  await cancelRoutineJob(ctx, routine);
  await ctx.db.patch("routines", routine._id, {
    status: "active",
    pauseReason: undefined,
    consecutiveFailures: 0,
    failuresResetAt: now,
    ...(await scheduleNext(ctx, routine, now)),
    updatedAt: now,
  });
  await resolveRoutineRows(ctx, routine._id);
};

/**
 * Pause (owner or `agent:manage`) or resume (owner; resets the failure
 * count). Resuming a routine in `error` works the same way.
 */
export const setEnabled = mutation({
  args: { routineId: v.id("routines"), enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { routineId, enabled }) => {
    if (!enabled) {
      const { routine } = await requireManager(ctx, routineId);
      await pause(ctx, routine);
      return null;
    }
    const { actor, routine } = await requireEditor(ctx, routineId);
    await requirePermissionModeSetter(ctx, routine.permissionMode);
    await limitWrites(ctx, actor);
    await resume(ctx, routine);
    return null;
  },
});

/**
 * The caller becomes the owner (`agent:manage` + `thread:create`): runs go
 * on their Claude subscription from now on. A paused routine stays paused.
 */
export const takeOver = mutation({
  args: { routineId: v.id("routines") },
  returns: v.null(),
  handler: async (ctx, { routineId }) => {
    const actor = actorOf(
      await requirePermission(ctx, { ...THREAD_CREATE, ...AGENT_MANAGE })
    );
    const routine = await requireRoutine(ctx, routineId, actor.organizationId);
    await limitWrites(ctx, actor);
    if (routine.ownerUserId === actor.userId) {
      return null;
    }
    await ctx.db.patch("routines", routine._id, {
      ownerUserId: actor.userId,
      updatedAt: Date.now(),
    });
    // Someone took it over: "owner left" / "can no longer run it" rows are done.
    await resolveRoutineRows(ctx, routine._id);
    return null;
  },
});

/** Deletes a routine (owner or `agent:manage`); its runs go in batches. */
export const remove = mutation({
  args: { routineId: v.id("routines") },
  returns: v.null(),
  handler: async (ctx, { routineId }) => {
    const { routine } = await requireManager(ctx, routineId);
    await deleteRoutine(ctx, routine);
    return null;
  },
});

/**
 * Starts a run now (owner): works in any status and ignores the overlap
 * setting. Rate limited per routine.
 */
export const runNow = mutation({
  args: { routineId: v.id("routines") },
  returns: v.object({ threadId: v.id("threads"), key: v.string() }),
  handler: async (ctx, { routineId }) => {
    const { actor, routine } = await requireEditor(ctx, routineId);
    await requirePermissionModeSetter(ctx, routine.permissionMode);
    await enforce(ctx, "routineRunNow", routine._id);
    return await startRoutineRun(ctx, routine, {
      trigger: "manual",
      triggeredBy: actor.userId,
    });
  },
});

// ---- Firing -----------------------------------------------------------------------------

/** Why the owner can no longer run the routine, or null. */
const ownerPauseReason = async (
  ctx: MutationCtx,
  routine: Doc<"routines">
): Promise<RoutinePauseReason | null> => {
  const permissions = await memberPermissions(
    ctx,
    routine.organizationId,
    routine.ownerUserId
  );
  if (!permissions) {
    return "owner_removed";
  }
  const allowed =
    hasCapability(permissions, "thread:create") &&
    (routine.permissionMode !== "bypassPermissions" ||
      hasCapability(permissions, "agent:manage"));
  return allowed ? null : "owner_lost_permission";
};

/**
 * Failed runs in a row: failed runs fired after the later of the last
 * resume (`failuresResetAt`) and the newest succeeded run, capped at
 * FAILURE_LIMIT. Runs are inserted in `firedAt` order, so walking failed
 * runs newest first can stop at the first one inside the window.
 */
const countFailures = async (
  ctx: MutationCtx,
  routine: Doc<"routines">
): Promise<number> => {
  const lastSuccess = await ctx.db
    .query("routineRuns")
    .withIndex("by_routineId_and_status", (q) =>
      q.eq("routineId", routine._id).eq("status", "succeeded")
    )
    .order("desc")
    .first();
  const since = Math.max(
    routine.failuresResetAt ?? 0,
    lastSuccess?.firedAt ?? 0
  );
  const failed = await ctx.db
    .query("routineRuns")
    .withIndex("by_routineId_and_status", (q) =>
      q.eq("routineId", routine._id).eq("status", "failed")
    )
    .order("desc")
    .take(FAILURE_LIMIT);
  let count = 0;
  for (const run of failed) {
    if (run.firedAt <= since) {
      break;
    }
    count += 1;
  }
  return count;
};

/** A run still open after this long is ended as `timed_out`. */
export const ROUTINE_RUN_MAX_MS = 24 * 60 * 60 * 1000;
/** Consecutive `previous_run_open` skips that tell the owner. */
export const SKIPPED_RUNS_NOTICE = 3;

/**
 * Settles `started` runs whose thread finished (done -> succeeded, failed
 * -> failed, cancelled or deleted -> cancelled), newest first (at most
 * MAX_SETTLE_RUNS, so a pile of old open runs can't starve new ones).
 * Returns the failed runs in a row after them and the runs still open,
 * newest first.
 */
const settleRuns = async (
  ctx: MutationCtx,
  routine: Doc<"routines">
): Promise<{ failures: number; open: Doc<"routineRuns">[] }> => {
  const started = await ctx.db
    .query("routineRuns")
    .withIndex("by_routineId_and_status", (q) =>
      q.eq("routineId", routine._id).eq("status", "started")
    )
    .order("desc")
    .take(MAX_SETTLE_RUNS);
  const open: Doc<"routineRuns">[] = [];
  const now = Date.now();
  for (const run of started) {
    const thread = run.threadId
      ? // biome-ignore lint/performance/noAwaitInLoops: at most MAX_SETTLE_RUNS.
        await ctx.db.get("threads", run.threadId)
      : null;
    const status = liveRunStatus(run, thread);
    if (status === "running" && now - run.firedAt >= ROUTINE_RUN_MAX_MS) {
      await ctx.db.patch("routineRuns", run._id, {
        status: "failed",
        reason: "timed_out",
        error: "The run's thread was still open after 24 hours.",
        endedAt: now,
      });
      continue;
    }
    if (status === "running") {
      open.push(run);
      continue;
    }
    await ctx.db.patch("routineRuns", run._id, {
      status,
      endedAt: thread?.closedAt ?? now,
    });
  }
  return { failures: await countFailures(ctx, routine), open };
};

const recordEndedRun = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  run: Pick<
    Doc<"routineRuns">,
    "error" | "reason" | "scheduledFor" | "status" | "threadId"
  >
) => {
  const now = Date.now();
  await ctx.db.insert("routineRuns", {
    routineId: routine._id,
    organizationId: routine.organizationId,
    trigger: "schedule",
    firedAt: now,
    endedAt: now,
    ...run,
  });
};

/**
 * Puts a routine in `error` after FAILURE_LIMIT failed runs in a row and
 * tells its owner (with the latest run error, if any).
 */
const failOut = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  failures: number
) => {
  await cancelRoutineJob(ctx, routine);
  await ctx.db.patch("routines", routine._id, {
    status: "error",
    pauseReason: "failures",
    consecutiveFailures: failures,
    ...STOPPED,
    updatedAt: Date.now(),
  });
  const lastFailed = await ctx.db
    .query("routineRuns")
    .withIndex("by_routineId_and_status", (q) =>
      q.eq("routineId", routine._id).eq("status", "failed")
    )
    .order("desc")
    .first();
  await notifyRoutineStopped(ctx, routine, "failures", lastFailed?.error);
};

/**
 * After a `previous_run_open` skip: the owner hears once, on exactly the
 * SKIPPED_RUNS_NOTICE-th skip in a row (the fourth does not repeat it).
 */
const noticeRepeatedSkips = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  blockerId: Id<"threads"> | undefined
) => {
  const latest = await ctx.db
    .query("routineRuns")
    .withIndex("by_routineId_and_firedAt", (q) =>
      q.eq("routineId", routine._id)
    )
    .order("desc")
    .take(SKIPPED_RUNS_NOTICE + 1);
  const streak = latest.findIndex(
    (run) => !(run.status === "skipped" && run.reason === "previous_run_open")
  );
  const length = streak === -1 ? latest.length : streak;
  if (length !== SKIPPED_RUNS_NOTICE) {
    return;
  }
  const blocker = blockerId ? await ctx.db.get("threads", blockerId) : null;
  await notifyRoutineSkipped(
    ctx,
    routine,
    blocker ? threadKey(blocker.number) : "the previous run"
  );
};

/**
 * Whether a late fire (Handoff wasn't running at `scheduledFor`) is dropped:
 * the next slot is nearer than MISSED_RUN_NEXT_SHARE of the gap between
 * slots, so that run covers it rather than two runs back to back. Otherwise
 * the late fire runs once (missed slots are never backfilled one by one).
 */
const missedSlot = (
  routine: Pick<Doc<"routines">, "schedule" | "timezone">,
  scheduledFor: number,
  nextRunAt: number | undefined
) => {
  const now = Date.now();
  if (nextRunAt === undefined || !isLate(scheduledFor, now)) {
    return false;
  }
  const [following] = nextRuns(
    routine.schedule,
    routine.timezone,
    scheduledFor,
    1
  );
  if (following === undefined) {
    return false;
  }
  const gap = following - scheduledFor;
  return nextRunAt - now < gap * MISSED_RUN_NEXT_SHARE;
};

/**
 * One scheduled fire (docs/plans/routines.md 4): idempotent on
 * `nextRunAt`; pauses when the owner can't run it any more; settles open
 * runs; errors out after FAILURE_LIMIT failures; schedules the next fire
 * before doing any work (from now: missed slots aren't backfilled); then
 * skips (overlap) or starts the run.
 */
const fireRoutine = async (
  ctx: MutationCtx,
  routineId: Id<"routines">,
  scheduledFor: number
) => {
  const routine = await ctx.db.get("routines", routineId);
  if (routine?.status !== "active" || routine.nextRunAt !== scheduledFor) {
    return;
  }
  const pauseReason = await ownerPauseReason(ctx, routine);
  if (pauseReason) {
    await ctx.db.patch("routines", routine._id, {
      status: "paused",
      pauseReason,
      ...STOPPED,
      updatedAt: Date.now(),
    });
    await notifyRoutineStopped(ctx, routine, pauseReason);
    return;
  }
  const { failures, open } = await settleRuns(ctx, routine);
  if (failures >= FAILURE_LIMIT) {
    await failOut(ctx, { ...routine, nextRunJobId: undefined }, failures);
    return;
  }
  const next = await scheduleNext(
    ctx,
    routine,
    Math.max(Date.now(), scheduledFor)
  );
  await ctx.db.patch("routines", routine._id, {
    consecutiveFailures: failures,
    ...next,
    ...(next.status === undefined ? {} : { updatedAt: Date.now() }),
  });
  if (next.status === "error") {
    await notifyRoutineStopped(ctx, routine, "schedule_invalid");
    return;
  }
  if (missedSlot(routine, scheduledFor, next.nextRunAt)) {
    await recordEndedRun(ctx, routine, {
      scheduledFor,
      status: "skipped",
      reason: "missed",
    });
    return;
  }
  const [newestOpen] = open;
  if (routine.overlap === "skip" && newestOpen) {
    await recordEndedRun(ctx, routine, {
      scheduledFor,
      status: "skipped",
      reason: "previous_run_open",
      threadId: newestOpen.threadId,
    });
    await noticeRepeatedSkips(ctx, routine, newestOpen.threadId);
    return;
  }
  if (routine.overlap === "allow" && open.length >= MAX_OPEN_RUNS) {
    await recordEndedRun(ctx, routine, {
      scheduledFor,
      status: "skipped",
      reason: "too_many_open",
      threadId: newestOpen?.threadId,
    });
    return;
  }
  try {
    await ctx.runMutation(internal.routines.startRun, {
      routineId: routine._id,
      trigger: "schedule",
      scheduledFor,
    });
  } catch (error) {
    await recordEndedRun(ctx, routine, {
      scheduledFor,
      status: "failed",
      reason: "start_error",
      error: runError(error),
    });
    const failed = failures + 1;
    if (failed >= FAILURE_LIMIT) {
      await failOut(ctx, { ...routine, ...next }, failed);
      return;
    }
    await ctx.db.patch("routines", routine._id, {
      consecutiveFailures: failed,
    });
  }
};

// ---- Internal -----------------------------------------------------------------------

/** A scheduled fire; a no-op unless it's the routine's current `nextRunAt`. */
export const fire = internalMutation({
  args: { routineId: v.id("routines"), scheduledFor: v.number() },
  returns: v.null(),
  handler: async (ctx, { routineId, scheduledFor }) => {
    await fireRoutine(ctx, routineId, scheduledFor);
    return null;
  },
});

/** Opens the run's thread on the owner's behalf and records a `started` run. */
export const startRun = internalMutation({
  args: {
    routineId: v.id("routines"),
    trigger: routineRunTriggerValidator,
    scheduledFor: v.optional(v.number()),
    triggeredBy: v.optional(v.string()),
    event: v.optional(routineEventValidator),
    eventKey: v.optional(v.string()),
  },
  returns: v.object({ threadId: v.id("threads"), key: v.string() }),
  handler: async (ctx, { routineId, ...run }) => {
    const routine = await ctx.db.get("routines", routineId);
    if (!routine) {
      throw threadError("not_found", "Routine not found.");
    }
    return await startRoutineRun(ctx, routine, run);
  },
});

/** Run rows older than ROUTINE_RUN_RETENTION_DAYS, oldest first. */
const expiredRuns = (ctx: MutationCtx, now: number) =>
  ctx.db
    .query("routineRuns")
    .withIndex("by_firedAt", (q) =>
      q.lt("firedAt", now - ROUTINE_RUN_RETENTION_DAYS * DAY_MS)
    );

/**
 * Every 10 minutes: schedules a fire for each active routine more than
 * SWEEP_GRACE_MS past its `nextRunAt` and a start for each overdue
 * scheduled thread (both idempotent, each its own transaction, so one
 * failure or a big batch can't sink the sweep), and starts run retention
 * (pruneRuns) when anything expired.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff = now - SWEEP_GRACE_MS;
    const routines = await ctx.db
      .query("routines")
      .withIndex("by_status_and_nextRunAt", (q) =>
        q.eq("status", "active").gte("nextRunAt", 0).lt("nextRunAt", cutoff)
      )
      .take(MAX_SWEEP_FIRES);
    for (const routine of routines) {
      if (routine.nextRunAt !== undefined) {
        // biome-ignore lint/performance/noAwaitInLoops: bounded, one job each.
        await ctx.scheduler.runAfter(0, internal.routines.fire, {
          routineId: routine._id,
          scheduledFor: routine.nextRunAt,
        });
      }
    }
    const threads = await ctx.db
      .query("threads")
      .withIndex("by_scheduledStartAt", (q) =>
        q.gte("scheduledStartAt", 0).lt("scheduledStartAt", cutoff)
      )
      .take(MAX_SWEEP_FIRES);
    for (const thread of threads) {
      if (thread.scheduledStartAt !== undefined) {
        // biome-ignore lint/performance/noAwaitInLoops: bounded, one job each.
        await ctx.scheduler.runAfter(0, internal.threads.fireScheduledStart, {
          threadId: thread._id,
          at: thread.scheduledStartAt,
        });
      }
    }
    if (await expiredRuns(ctx, now).first()) {
      await ctx.scheduler.runAfter(0, internal.routines.pruneRuns, {});
    }
    return null;
  },
});

/** Deletes one batch of expired run rows, then schedules the next. */
export const pruneRuns = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const batch = await expiredRuns(ctx, Date.now()).take(DELETE_BATCH);
    for (const run of batch) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded batch.
      await ctx.db.delete("routineRuns", run._id);
    }
    if (batch.length === DELETE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.routines.pruneRuns, {});
    }
    return null;
  },
});

/** Deletes one batch of a removed routine's runs, then schedules the next. */
export const deleteRunsBatch = internalMutation({
  args: { routineId: v.id("routines") },
  returns: v.null(),
  handler: async (ctx, { routineId }) => {
    const batch = await ctx.db
      .query("routineRuns")
      .withIndex("by_routineId_and_firedAt", (q) =>
        q.eq("routineId", routineId)
      )
      .take(DELETE_BATCH);
    for (const run of batch) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded batch.
      await ctx.db.delete("routineRuns", run._id);
    }
    if (batch.length === DELETE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.routines.deleteRunsBatch, {
        routineId,
      });
    }
    return null;
  },
});

// ---- Event routines -------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const SECOND_MS = 1000;

/** What became of one event (routines.fireEvent). */
const fireEventResultValidator = v.object({
  status: v.union(
    v.literal("started"),
    v.literal("duplicate"),
    v.literal("inactive"),
    v.literal("skipped"),
    v.literal("failed")
  ),
  threadId: v.optional(v.id("threads")),
  message: v.optional(v.string()),
});
type FireEventResult = typeof fireEventResultValidator.type;

/** Runs this routine started since `since` (bounded by `cap`). */
const runsSince = async (
  ctx: MutationCtx,
  routineId: Id<"routines">,
  since: number,
  cap: number
): Promise<number> =>
  (
    await ctx.db
      .query("routineRuns")
      .withIndex("by_routineId_and_firedAt", (q) =>
        q.eq("routineId", routineId).gte("firedAt", since)
      )
      .take(cap)
  ).filter((run) => run.trigger === "event" && run.status !== "skipped").length;

/** Over the folder's per-minute cap or the hourly brake. */
const overEventLimit = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  now: number
): Promise<boolean> => {
  const trigger = triggerOf(routine);
  if (trigger.kind === "script" && trigger.cooldownSeconds > 0) {
    const recent = await runsSince(
      ctx,
      routine._id,
      now - trigger.cooldownSeconds * SECOND_MS,
      1
    );
    if (recent > 0) {
      return true;
    }
  }
  if (trigger.kind === "folder") {
    const lastMinute = await runsSince(
      ctx,
      routine._id,
      now - MINUTE_MS,
      trigger.maxPerMinute + 1
    );
    if (lastMinute >= trigger.maxPerMinute) {
      return true;
    }
  }
  const lastHour = await runsSince(
    ctx,
    routine._id,
    now - HOUR_MS,
    EVENT_RUNS_PER_HOUR_MAX + 1
  );
  return lastHour >= EVENT_RUNS_PER_HOUR_MAX;
};

const fireRoutineEvent = async (
  ctx: MutationCtx,
  routineId: Id<"routines">,
  event: RoutineEvent,
  eventKey: string | undefined
): Promise<FireEventResult> => {
  const routine = await ctx.db.get("routines", routineId);
  if (routine?.status !== "active" || triggerOf(routine).kind !== event.kind) {
    return { status: "inactive" };
  }
  if (eventKey) {
    const seen = await ctx.db
      .query("routineRuns")
      .withIndex("by_routineId_and_eventKey", (q) =>
        q.eq("routineId", routine._id).eq("eventKey", eventKey)
      )
      .first();
    if (seen) {
      return { status: "duplicate", threadId: seen.threadId };
    }
  }
  const pauseReason = await ownerPauseReason(ctx, routine);
  if (pauseReason) {
    await ctx.db.patch("routines", routine._id, {
      status: "paused",
      pauseReason,
      updatedAt: Date.now(),
    });
    await notifyRoutineStopped(ctx, routine, pauseReason);
    return { status: "inactive" };
  }
  const now = Date.now();
  const { failures } = await settleRuns(ctx, routine);
  if (failures >= FAILURE_LIMIT) {
    await failOut(ctx, routine, failures);
    return { status: "inactive" };
  }
  if (await overEventLimit(ctx, routine, now)) {
    await ctx.db.insert("routineRuns", {
      routineId: routine._id,
      organizationId: routine.organizationId,
      trigger: "event",
      firedAt: now,
      endedAt: now,
      status: "skipped",
      reason: "rate_limited",
      event,
      ...(eventKey ? { eventKey } : {}),
    });
    return { status: "skipped", message: "Too many runs: slowed down." };
  }
  try {
    const started: { threadId: Id<"threads"> } = await ctx.runMutation(
      internal.routines.startRun,
      {
        routineId: routine._id,
        trigger: "event",
        event,
        ...(eventKey ? { eventKey } : {}),
      }
    );
    return { status: "started", threadId: started.threadId };
  } catch (error) {
    const message = runError(error);
    await ctx.db.insert("routineRuns", {
      routineId: routine._id,
      organizationId: routine.organizationId,
      trigger: "event",
      firedAt: now,
      endedAt: now,
      status: "failed",
      reason: "start_error",
      error: message,
      event,
      ...(eventKey ? { eventKey } : {}),
    });
    const failed = failures + 1;
    if (failed >= FAILURE_LIMIT) {
      await failOut(ctx, routine, failed);
    } else {
      await ctx.db.patch("routines", routine._id, {
        consecutiveFailures: failed,
      });
    }
    return { status: "failed", message };
  }
};

/**
 * One event for one routine (the desktop host's folder watcher, or
 * routineEvents.emitRoutineEvent): a no-op unless the routine is active
 * with that trigger; the same `eventKey` never starts two runs. Starts a
 * run whose brief carries what happened.
 */
export const fireEvent = internalMutation({
  args: {
    routineId: v.id("routines"),
    event: routineEventValidator,
    eventKey: v.optional(v.string()),
  },
  returns: fireEventResultValidator,
  handler: async (ctx, { routineId, event, eventKey }) =>
    await fireRoutineEvent(ctx, routineId, event, eventKey),
});

/** Routines the host watches at once, across workspaces (one computer). */
const MAX_WATCHED = 200;

/**
 * The active routines the desktop host watches (its watcher polls this with
 * the admin key): folder routines and written checks (`script`). A check
 * only reaches the host once a person turned it on (create from the routine
 * sheet, or Resume on one an agent proposed): awaiting-approval routines
 * are paused, so they're never listed.
 */
export const watchList = internalQuery({
  args: {},
  returns: v.array(
    v.object({
      routineId: v.id("routines"),
      name: v.string(),
      trigger: routineTriggerValidator,
      updatedAt: v.number(),
    })
  ),
  handler: async (ctx) => {
    const watched: {
      name: string;
      routineId: Id<"routines">;
      trigger: RoutineTrigger;
      updatedAt: number;
    }[] = [];
    for (const kind of ["folder", "script"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: two kinds.
      const routines = await ctx.db
        .query("routines")
        .withIndex("by_triggerKind_and_status", (q) =>
          q.eq("triggerKind", kind).eq("status", "active")
        )
        .take(MAX_WATCHED);
      for (const routine of routines) {
        if (routine.trigger && isWatchedTrigger(routine.trigger)) {
          watched.push({
            routineId: routine._id,
            name: routine.name,
            trigger: routine.trigger,
            updatedAt: routine.updatedAt,
          });
        }
      }
    }
    return watched;
  },
});

/** The host's watcher says how watching a folder goes (only on a change). */
export const reportWatch = internalMutation({
  args: {
    routineId: v.id("routines"),
    state: watchStateValidator.fields.state,
    message: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { routineId, state, message }) => {
    const routine = await ctx.db.get("routines", routineId);
    if (!routine) {
      return null;
    }
    const clipped = message?.slice(0, ROUTINE_RUN_ERROR_MAX);
    if (routine.watch?.state === state && routine.watch.message === clipped) {
      return null;
    }
    await ctx.db.patch("routines", routineId, {
      watch: {
        state,
        at: Date.now(),
        ...(clipped ? { message: clipped } : {}),
      },
    });
    return null;
  },
});
