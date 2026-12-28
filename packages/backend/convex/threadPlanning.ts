import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { memberPermissions } from "./handoffTools/actor";
import { renameInboxRows } from "./inboxActor";
import { hasCapability } from "./permissions";
import { isTimeZone } from "./routineSchedule";
import { leadKey, postEvent } from "./threadCore";
import {
  BRIEF_MAX,
  isParkedThread,
  storedPriority,
  THREAD_PRIORITY_LABELS,
  TITLE_MAX,
  threadError,
  threadKey,
  threadPriorityValidator,
  userKey,
} from "./threadModel";
import {
  clearThreadSchedule,
  scheduledStartError,
  scheduleThreadStart,
} from "./threadSchedule";
import { moveThreadStatus } from "./threads";

// Planning a thread without starting work (docs: backlog-schedule plan):
// renaming it, editing its brief, scheduling its start, its priority, and
// starting it on a person's request. The db-level helpers are shared by the
// registry tools (handoffTools/threadPlanning.ts, MCP + cross-thread
// orchestrator calls) and the lead's native planning tools
// (orchestratorPlanning.ts), which call the internal mutations below.

const MINUTE = 60_000;
const DAY = 86_400_000;
/** A brief is the creator's first message, posted with the thread. */
const BRIEF_WINDOW_MS = 10_000;
/** start_thread needs a person's message this fresh. */
export const START_REQUEST_WINDOW_MS = 10 * MINUTE;
const RECENT_MESSAGES = 50;
const LOCAL_YEAR_FORMAT = "numeric";

/**
 * Separates "updated the brief" from the previous brief in the event text,
 * so an edit never loses the text it replaced (the web may render what
 * follows collapsed).
 */
export const PREVIOUS_BRIEF_MARKER = ". Previous brief:\n\n";

// ---- Time --------------------------------------------------------------------------------

const ISO_DATE_TIME =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})[T ](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.\d{1,9})?)?(?<offset>Z|[+-]\d{2}(?::?\d{2})?)?$/iu;
const OFFSET = /^(?<sign>[+-])(?<hours>\d{2}):?(?<minutes>\d{2})?$/u;

const FORMAT_HINT =
  'Use an ISO date and time: "2026-12-01T09:00" (wall time in `timezone`, else the member\'s zone, else UTC) or with an offset, "2026-12-01T09:00:00+01:00" / "2026-12-01T08:00:00Z".';

interface WallTime {
  day: number;
  hour: number;
  minute: number;
  month: number;
  second: number;
  year: number;
}

const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const wallTimeOf = (groups: Record<string, string | undefined>): WallTime => {
  const wall = {
    year: Number(groups.year),
    month: Number(groups.month),
    day: Number(groups.day),
    hour: Number(groups.hour),
    minute: Number(groups.minute),
    second: Number(groups.second ?? "0"),
  };
  const valid =
    wall.month >= 1 &&
    wall.month <= 12 &&
    wall.day >= 1 &&
    wall.day <= daysInMonth(wall.year, wall.month) &&
    wall.hour <= 23 &&
    wall.minute <= 59 &&
    wall.second <= 59;
  if (!valid) {
    throw threadError("invalid", `That date doesn't exist. ${FORMAT_HINT}`);
  }
  return wall;
};

const wallUtc = (wall: WallTime) =>
  Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second
  );

/** Minutes east of UTC for "Z" / "+01:00" / "-0530" / "+02". */
const offsetMinutes = (offset: string): number => {
  if (offset.toUpperCase() === "Z") {
    return 0;
  }
  const groups = OFFSET.exec(offset)?.groups;
  const hours = Number(groups?.hours ?? "0");
  const minutes = Number(groups?.minutes ?? "0");
  if (hours > 23 || minutes > 59) {
    throw threadError("invalid", `"${offset}" isn't a UTC offset.`);
  }
  const total = hours * 60 + minutes;
  return groups?.sign === "-" ? -total : total;
};

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

const zoneFormatter = (zone: string): Intl.DateTimeFormat => {
  const cached = zoneFormatters.get(zone);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  zoneFormatters.set(zone, formatter);
  return formatter;
};

/** The zone's UTC offset at instant `at`, in ms (zone wall time - UTC). */
const zoneOffsetAt = (zone: string, at: number): number => {
  const whole = Math.floor(at / 1000) * 1000;
  const parts = zoneFormatter(zone).formatToParts(whole);
  const field = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const asUtc = Date.UTC(
    field("year"),
    field("month") - 1,
    field("day"),
    field("hour"),
    field("minute"),
    field("second")
  );
  return asUtc - whole;
};

/**
 * The instant a wall time in `zone` names. A time skipped by a DST jump
 * resolves later (02:30 -> 03:30 on spring forward); a repeated one, to
 * its first occurrence (like Temporal's "compatible").
 */
export const zonedWallTimeToEpoch = (wall: WallTime, zone: string): number => {
  const guess = wallUtc(wall);
  const before = zoneOffsetAt(zone, guess - DAY);
  const after = zoneOffsetAt(zone, guess + DAY);
  const candidates = [guess - before, guess - after].filter(
    (at) => at + zoneOffsetAt(zone, at) === guess
  );
  if (candidates.length === 0) {
    // In a gap: read with the offset before the jump (lands after it).
    return guess - before;
  }
  return Math.min(...candidates);
};

/** "Tue, Dec 1, 09:00 Europe/Paris" (the year only when it isn't this one). */
const localText = (at: number, zone: string, now: number): string => {
  const yearOf = (time: number) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: LOCAL_YEAR_FORMAT,
    }).format(time);
  const text = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(yearOf(at) === yearOf(now) ? {} : { year: LOCAL_YEAR_FORMAT }),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
  return `${text} ${zone}`;
};

export interface ResolvedStart {
  /** Epoch ms. */
  at: number;
  /** "Tue, Dec 1, 09:00 Europe/Paris". */
  local: string;
  /** The zone the time was read (or is shown) in. */
  zone: string;
}

/**
 * Reads a start time from a tool caller: `at` with `Z` or an offset is
 * exact; without one it's wall time in `timezone` (IANA), else
 * `fallbackZone` (the member's profile zone), else UTC. Checks the
 * scheduled-start window (now + 1 minute .. now + 365 days). Throws
 * `threadError("invalid")`.
 */
export const resolveStartTime = (
  at: string,
  timezone: string | undefined,
  fallbackZone: string | undefined,
  now: number
): ResolvedStart => {
  const zoneArg = timezone?.trim();
  if (zoneArg && !isTimeZone(zoneArg)) {
    throw threadError(
      "invalid",
      `"${zoneArg.slice(0, 64)}" isn't a time zone; use an IANA name like Europe/Paris.`
    );
  }
  const fallback =
    fallbackZone && isTimeZone(fallbackZone) ? fallbackZone : undefined;
  const zone = zoneArg || fallback || "UTC";
  const groups = ISO_DATE_TIME.exec(at.trim())?.groups;
  if (!groups) {
    throw threadError(
      "invalid",
      `"${at.slice(0, 40)}" isn't a date and time. ${FORMAT_HINT}`
    );
  }
  const wall = wallTimeOf(groups);
  const epoch = groups.offset
    ? wallUtc(wall) - offsetMinutes(groups.offset) * MINUTE
    : zonedWallTimeToEpoch(wall, zone);
  const local = localText(epoch, zone, now);
  const invalid = scheduledStartError(epoch, now);
  if (invalid) {
    throw threadError(
      "invalid",
      `${invalid} (${at.trim()} is ${local}; it's ${localText(now, zone, now)} now.)`
    );
  }
  return { at: epoch, zone, local };
};

/** A member's profile time zone, when set. */
export const profileZone = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  userId: string
): Promise<string | undefined> => {
  const profile = await ctx.db
    .query("memberProfiles")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId)
    )
    .unique();
  return profile?.timezone;
};

// ---- Title and brief -----------------------------------------------------------------------

/** Trimmed `value`, refused when empty or longer than `max`. */
const requiredText = (label: string, value: string, max: number): string => {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw threadError("invalid", `${label} can't be empty.`);
  }
  if (trimmed.length > max) {
    throw threadError("invalid", `${label} is too long (max ${max}).`);
  }
  return trimmed;
};

/**
 * Renames a thread (event `renamed the thread to "<title>" (was "<old>")`).
 * Returns whether it changed.
 */
export const renameThread = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  title: string,
  actorKey: string
): Promise<boolean> => {
  const next = requiredText("Title", title, TITLE_MAX);
  const previous = thread.title;
  if (next === previous) {
    return false;
  }
  await ctx.db.patch("threads", thread._id, { title: next });
  await renameInboxRows(ctx, thread._id, next);
  await postEvent(ctx, thread, {
    actorId: actorKey,
    kind: "status",
    text: `renamed the thread to "${next}" (was "${previous}")`,
  });
  return true;
};

/**
 * The thread's brief: the first message, posted by whoever opened it with
 * the thread itself (null when it was opened without one, or by a signal).
 */
export const briefActivity = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">
): Promise<Doc<"threadActivities"> | null> => {
  const [opened, first] = await Promise.all([
    ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", thread._id).eq("type", "event")
      )
      .first(),
    ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", thread._id).eq("type", "message")
      )
      .first(),
  ]);
  if (
    opened?.type !== "event" ||
    opened.kind !== "opened" ||
    first?.type !== "message"
  ) {
    return null;
  }
  const byOpener =
    first.authorId === opened.actorId ||
    (thread.createdBy !== undefined &&
      first.authorId === userKey(thread.createdBy));
  return byOpener && first.at <= thread.createdAt + BRIEF_WINDOW_MS
    ? first
    : null;
};

/** The brief's text ("" when there is none). */
export const briefText = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">
): Promise<string> => {
  const brief = await briefActivity(ctx, thread);
  return brief?.type === "message" ? brief.body : "";
};

/**
 * Rewrites the thread's brief. The event keeps the text it replaced
 * (after PREVIOUS_BRIEF_MARKER); a thread without one gets the brief as a
 * new message by `actorKey`. Returns whether it changed.
 */
export const updateThreadBrief = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  brief: string,
  actorKey: string
): Promise<boolean> => {
  const next = requiredText("Brief", brief, BRIEF_MAX);
  const current = await briefActivity(ctx, thread);
  if (current?.type === "message") {
    const previous = current.body.trim();
    if (previous === next) {
      return false;
    }
    await ctx.db.patch("threadActivities", current._id, { body: next });
    await postEvent(ctx, thread, {
      actorId: actorKey,
      kind: "status",
      text: previous
        ? `updated the brief${PREVIOUS_BRIEF_MARKER}${previous}`
        : "updated the brief",
    });
    return true;
  }
  // Inserted directly, not through insertActivity: a planning edit never
  // notifies anyone (no @mention inbox rows) and isn't a "last update".
  await ctx.db.insert("threadActivities", {
    type: "message",
    threadId: thread._id,
    organizationId: thread.organizationId,
    at: Date.now(),
    authorKey: actorKey,
    authorId: actorKey,
    body: next,
  });
  await postEvent(ctx, thread, {
    actorId: actorKey,
    kind: "status",
    text: "added a brief",
  });
  return true;
};

// ---- The lead's planning mutations (orchestratorPlanning.ts) -----------------------------

/**
 * Only a member who can start threads may ask an agent to plan one (the
 * sender of this turn's latest message, never model input).
 */
export const requireRequester = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  requestedBy: string | undefined
): Promise<string> => {
  const permissions = requestedBy
    ? await memberPermissions(ctx, thread.organizationId, requestedBy)
    : null;
  if (
    !(requestedBy && permissions && hasCapability(permissions, "thread:create"))
  ) {
    throw threadError(
      "forbidden",
      "Only a workspace member who can start threads can ask for this."
    );
  }
  return requestedBy;
};

const leadOnlyArgs = {
  threadId: v.id("threads"),
  /** A specialist's key; absent = the lead (looked up). */
  agentKey: v.optional(v.string()),
  /** The member whose message this turn answers (never model input). */
  requestedBy: v.optional(v.string()),
};

interface LeadCall {
  actorKey: string;
  thread: Doc<"threads">;
}

/** The thread and the lead's key; specialists don't plan threads. */
const leadCall = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined
): Promise<LeadCall> => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    throw threadError("not_found", "Thread not found.");
  }
  if (agentKey !== undefined) {
    throw threadError(
      "forbidden",
      "Only the lead orchestrator plans the thread."
    );
  }
  return { thread, actorKey: await leadKey(ctx, thread) };
};

const requireBacklog = (thread: Doc<"threads">, message: string) => {
  if (!isParkedThread(thread)) {
    throw threadError("invalid", message);
  }
};

/** update_thread: the title and/or brief of the lead's own thread. */
export const update = internalMutation({
  args: {
    ...leadOnlyArgs,
    title: v.optional(v.string()),
    brief: v.optional(v.string()),
  },
  returns: v.object({
    thread: v.string(),
    renamed: v.boolean(),
    briefUpdated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    if (args.title === undefined && args.brief === undefined) {
      throw threadError("invalid", "Give a new title, a new brief, or both.");
    }
    const { thread, actorKey } = await leadCall(
      ctx,
      args.threadId,
      args.agentKey
    );
    const renamed =
      args.title === undefined
        ? false
        : await renameThread(ctx, thread, args.title, actorKey);
    const fresh = (await ctx.db.get("threads", thread._id)) ?? thread;
    const briefUpdated =
      args.brief === undefined
        ? false
        : await updateThreadBrief(ctx, fresh, args.brief, actorKey);
    return { thread: threadKey(thread.number), renamed, briefUpdated };
  },
});

const scheduledResult = v.object({
  thread: v.string(),
  /** ISO, UTC. */
  startsAt: v.string(),
  local: v.string(),
  timezone: v.string(),
  rescheduled: v.boolean(),
});

/** schedule_start: starts as the requester, timeline event by the lead. */
export const schedule = internalMutation({
  args: {
    ...leadOnlyArgs,
    at: v.string(),
    timezone: v.optional(v.string()),
  },
  returns: scheduledResult,
  handler: async (ctx, args) => {
    const { thread, actorKey } = await leadCall(
      ctx,
      args.threadId,
      args.agentKey
    );
    requireBacklog(thread, "Only a backlog thread can be scheduled to start.");
    const requester = await requireRequester(ctx, thread, args.requestedBy);
    const resolved = resolveStartTime(
      args.at,
      args.timezone,
      await profileZone(ctx, thread.organizationId, requester),
      Date.now()
    );
    const rescheduled = thread.scheduledStartAt !== undefined;
    await scheduleThreadStart(ctx, thread, resolved.at, requester, actorKey);
    return {
      thread: threadKey(thread.number),
      startsAt: new Date(resolved.at).toISOString(),
      local: resolved.local,
      timezone: resolved.zone,
      rescheduled,
    };
  },
});

/** cancel_scheduled_start. */
export const cancelSchedule = internalMutation({
  args: leadOnlyArgs,
  returns: v.object({ thread: v.string(), cancelled: v.boolean() }),
  handler: async (ctx, args) => {
    const { thread, actorKey } = await leadCall(
      ctx,
      args.threadId,
      args.agentKey
    );
    const cancelled = await clearThreadSchedule(ctx, thread, actorKey);
    return { thread: threadKey(thread.number), cancelled };
  },
});

/** set_priority: parked threads, on a member's request. */
export const setPriority = internalMutation({
  args: { ...leadOnlyArgs, priority: threadPriorityValidator },
  returns: v.object({ thread: v.string(), changed: v.boolean() }),
  handler: async (ctx, args) => {
    const { thread, actorKey } = await leadCall(
      ctx,
      args.threadId,
      args.agentKey
    );
    requireBacklog(
      thread,
      "Priority is set by people once the thread is underway."
    );
    await requireRequester(ctx, thread, args.requestedBy);
    const next = storedPriority(args.priority);
    const key = threadKey(thread.number);
    if (thread.priority === next) {
      return { thread: key, changed: false };
    }
    await ctx.db.patch("threads", thread._id, { priority: next });
    await postEvent(ctx, thread, {
      actorId: actorKey,
      kind: "status",
      text:
        next === undefined
          ? "cleared the priority"
          : `set the priority to ${THREAD_PRIORITY_LABELS[args.priority]}`,
    });
    return { thread: key, changed: true };
  },
});

/** Whether `userId` wrote in the thread within START_REQUEST_WINDOW_MS. */
const wroteRecently = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  userId: string,
  now: number
): Promise<boolean> => {
  const recent = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q
        .eq("threadId", threadId)
        .eq("type", "message")
        .gte("at", now - START_REQUEST_WINDOW_MS)
    )
    .order("desc")
    .take(RECENT_MESSAGES);
  const author = userKey(userId);
  return recent.some(
    (activity) => activity.type === "message" && activity.authorId === author
  );
};

/**
 * start_thread: moves a backlog thread to todo as the member who asked, only
 * right after their message (CI, signals or replays can't start work).
 */
export const startByRequest = internalMutation({
  args: leadOnlyArgs,
  returns: v.object({ thread: v.string(), status: v.literal("todo") }),
  handler: async (ctx, args) => {
    const { thread, actorKey } = await leadCall(
      ctx,
      args.threadId,
      args.agentKey
    );
    requireBacklog(thread, "It already left Backlog.");
    const requester = await requireRequester(ctx, thread, args.requestedBy);
    if (!(await wroteRecently(ctx, thread._id, requester, Date.now()))) {
      throw threadError(
        "forbidden",
        "Start it only when the person asks in a message now; nobody asked in the last 10 minutes."
      );
    }
    await moveThreadStatus(
      ctx,
      { organizationId: thread.organizationId, userId: requester },
      thread,
      "todo",
      { key: actorKey, name: `@${actorKey}` }
    );
    return { thread: threadKey(thread.number), status: "todo" as const };
  },
});
