/**
 * Research tasks: a task (or thread) without a repository or folder, e.g.
 * "research how orchestrators with agents are built". Its workers run in an
 * empty scratch workspace (threadRuns: no clone, branch, commit or PR) and
 * report findings. Once the lead has answered after the workers' reports,
 * the task closes as Done on its own (no review, merge or ship step), which
 * sends the findings to the chat it came from (orchestratorChat.ts).
 */
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { isResearchThread } from "./orchestratorChat";
import { taskReviewIssues } from "./taskCards";
import { leadKey } from "./threadCore";
import {
  CLOSED_THREAD_STATUSES,
  isParkedThread,
  isTerminalSession,
  leadTurnState,
} from "./threadModel";
import { setThreadStatus } from "./threadOps";

/** A thread's worker sessions read (research tasks have a few). */
const MAX_SESSIONS = 50;
/** Recent report cards and messages read for the latest of each. */
const ACTIVITY_SCAN = 20;

/** The newest `at` of a thread's activities of `type` by `author` (any when unset). */
const latestAt = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  type: "message" | "report" | "update",
  author?: (key: string | undefined) => boolean
): Promise<number | undefined> => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", type)
    )
    .order("desc")
    .take(ACTIVITY_SCAN);
  return rows.find((row) => (author ? author(row.authorKey) : true))?.at;
};

/** Every worker session is between turns or over; at least one ran. */
const workersSettled = (sessions: readonly Doc<"sessions">[]): boolean =>
  sessions.length > 0 &&
  sessions.every(
    (session) =>
      isTerminalSession(session.state) ||
      session.state === "waiting" ||
      session.state === "suspended"
  );

/**
 * Whether the research task is answered: no repository, open and not
 * waiting on anyone, the lead between turns, every worker settled, and the
 * lead's latest message comes after the workers' latest report.
 */
export const researchAnswered = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<boolean> => {
  if (
    !isResearchThread(thread) ||
    CLOSED_THREAD_STATUSES.has(thread.status) ||
    isParkedThread(thread) ||
    thread.attention === "needs-you" ||
    (await leadTurnState(ctx, thread)).running
  ) {
    return false;
  }
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", thread._id))
    .take(MAX_SESSIONS);
  if (!workersSettled(sessions)) {
    return false;
  }
  const workers = new Set(sessions.map((session) => session.agentKey));
  const byWorker = (key: string | undefined) =>
    key !== undefined && workers.has(key);
  const [report, update] = await Promise.all([
    latestAt(ctx, thread._id, "report", byWorker),
    latestAt(ctx, thread._id, "update", byWorker),
  ]);
  const reported = Math.max(report ?? 0, update ?? 0);
  if (reported === 0) {
    return false;
  }
  // The status gate: a reviewer's open issues keep it open.
  if ((await taskReviewIssues(ctx, thread._id)).length > 0) {
    return false;
  }
  const lead = await leadKey(ctx, thread);
  const answered = await latestAt(
    ctx,
    thread._id,
    "message",
    (key) => key === lead
  );
  // Same millisecond counts: the lead can only answer once it read the report.
  return answered !== undefined && answered >= reported;
};

/**
 * After a lead turn (orchestratorWake.endTurn): closes an answered research
 * task as Done (setThreadStatus reports it, findings included, to its chat).
 */
export const closeIfAnswered = internalMutation({
  args: { threadId: v.id("threads") },
  returns: v.boolean(),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!(thread && (await researchAnswered(ctx, thread)))) {
      return false;
    }
    return await setThreadStatus(
      ctx,
      thread,
      "done",
      await leadKey(ctx, thread)
    );
  },
});
