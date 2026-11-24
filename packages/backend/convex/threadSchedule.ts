import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { SCHEDULED_START_MAX_MS, SCHEDULED_START_MIN_MS } from "./routineModel";
import { postEvent } from "./threadCore";
import { threadError, userKey } from "./threadModel";

// Scheduled start of a backlog thread (docs/plans/routines.md): at
// `scheduledStartAt` the job threads.fireScheduledStart moves it to todo on
// behalf of `scheduledStartBy`. Kept out of threads.ts so threadOps'
// setThreadStatus can clear the schedule when a thread leaves backlog.

/** Clears the schedule fields (no job cancel, no event). */
const CLEARED = {
  scheduledStartAt: undefined,
  scheduledStartBy: undefined,
  scheduledStartJobId: undefined,
} as const;

/** "Tue, Nov 25, 09:00 UTC": event text (the web shows local times elsewhere). */
const whenText = (at: number) =>
  `${new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at)} UTC`;

/** Why `at` can't be a scheduled start (now + 1 minute .. now + 365 days), or null. */
export const scheduledStartError = (at: number, now: number): string | null => {
  if (!Number.isFinite(at) || at < now + SCHEDULED_START_MIN_MS) {
    return "Pick a start time at least a minute from now.";
  }
  if (at > now + SCHEDULED_START_MAX_MS) {
    return "Pick a start time within the next year.";
  }
  return null;
};

const cancelJob = async (
  ctx: MutationCtx,
  thread: Pick<Doc<"threads">, "scheduledStartJobId">
) => {
  if (thread.scheduledStartJobId) {
    await ctx.scheduler.cancel(thread.scheduledStartJobId);
  }
};

/**
 * Schedules (or reschedules) a backlog thread's start at `at` for `userId`
 * (the member it starts as), with a timeline event by `actorKey` (default:
 * that member; an agent scheduling it passes its own key). The caller
 * checked access.
 */
export const scheduleThreadStart = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  at: number,
  userId: string,
  actorKey: string = userKey(userId)
): Promise<void> => {
  if (thread.status !== "backlog") {
    throw threadError(
      "invalid",
      "Only a backlog thread can be scheduled to start."
    );
  }
  const invalid = scheduledStartError(at, Date.now());
  if (invalid) {
    throw threadError("invalid", invalid);
  }
  const rescheduled = thread.scheduledStartAt !== undefined;
  await cancelJob(ctx, thread);
  const jobId = await ctx.scheduler.runAt(
    at,
    internal.threads.fireScheduledStart,
    { threadId: thread._id, at }
  );
  await ctx.db.patch("threads", thread._id, {
    scheduledStartAt: at,
    scheduledStartBy: userId,
    scheduledStartJobId: jobId,
  });
  await postEvent(ctx, thread, {
    actorId: actorKey,
    kind: "status",
    text: `${rescheduled ? "rescheduled the start for" : "scheduled the thread to start"} ${whenText(at)}`,
  });
};

/**
 * Cancels a thread's scheduled start. `actorKey` set: a person cancelled it
 * (timeline event); unset: it's cleared silently (the thread left backlog).
 * Returns whether one was set.
 */
export const clearThreadSchedule = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  actorKey?: string
): Promise<boolean> => {
  if (
    thread.scheduledStartAt === undefined &&
    thread.scheduledStartJobId === undefined
  ) {
    return false;
  }
  await cancelJob(ctx, thread);
  await ctx.db.patch("threads", thread._id, CLEARED);
  if (actorKey) {
    await postEvent(ctx, thread, {
      actorId: actorKey,
      kind: "status",
      text: "cancelled the scheduled start",
    });
  }
  return true;
};

/**
 * Clears the schedule when a thread leaves backlog (threadOps
 * setThreadStatus). Reads the thread fresh: the caller's copy may predate
 * a schedule set earlier in the same mutation.
 */
export const clearScheduleOnLeavingBacklog = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  status: Doc<"threads">["status"]
): Promise<void> => {
  if (thread.status !== "backlog" || status === "backlog") {
    return;
  }
  const fresh = await ctx.db.get("threads", thread._id);
  if (fresh) {
    await clearThreadSchedule(ctx, fresh);
  }
};

/** Clears the fields without cancelling (the firing job itself). */
export const clearFiredSchedule = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<void> => {
  await ctx.db.patch("threads", thread._id, CLEARED);
};
