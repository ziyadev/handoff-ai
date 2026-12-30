import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, mutation } from "./_generated/server";
import { withoutApprovalMark } from "./browserModel";
import { resolveInboxApproval } from "./inboxNotify";
import { wakeOrchestrator, wakeOwner } from "./orchestratorWake";
import { requireThread, requireThreadWriter } from "./threadAccess";
import { settleAttention } from "./threadAttention";
import { findAgent, setAgentStatus, workspaceMembers } from "./threadCore";
import {
  CLOSED_THREAD_STATUSES,
  isTerminalSession,
  threadError,
  userKey,
} from "./threadModel";

// Approvals across an app restart (the desktop app quit, crashed or
// restarted while a person's answer was pending or on its way). Started
// by orchestratorWake.recoverAfterRestart, the startup pass the host runs
// on every start, which replaces the turns that died; this is its part for
// approvals, enforced in code:
// - A pending request whose asker can still take the answer stays pending
//   and in front of the person (the thread needs them again): the asker's
//   run waits in the runtime, and the answer reaches it when given (an
//   orchestrator through its event queue; a worker through its session,
//   which the runtime restores after the restart).
// - A pending request whose asker can't take the answer any more (a
//   worker's step whose session ended with the app) is closed as
//   `interrupted`, never silently: its card says so and offers Try again,
//   which hands the step back to the orchestrator that owns the worker.
// - An answer the app took but never got to the worker's run (it quit in
//   between) is delivered again, with the same message id, so the runtime
//   never runs it twice (threadCore.deliverToSession marks it; messageRun
//   clears the mark once the runtime has it).

/** Rows one startup pass looks at, per kind (the next start takes the rest). */
const RESTART_APPROVALS_MAX = 100;

/**
 * An answer older than this goes to the orchestrator instead of the worker:
 * the work has likely moved on since.
 */
const REDELIVERY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The worker's session a step was asked from, while it can still answer. */
const liveStepSession = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey: string
): Promise<Doc<"sessions"> | null> => {
  const agent = await findAgent(ctx, threadId, agentKey);
  const session = agent?.sessionId
    ? await ctx.db.get("sessions", agent.sessionId)
    : null;
  return session && !isTerminalSession(session.state) ? session : null;
};

/** Closes a request nobody can take the answer to; the card offers Try again. */
const interrupt = async (
  ctx: MutationCtx,
  row: Doc<"threadActivities">,
  agentKey: string
) => {
  await ctx.db.patch("threadActivities", row._id, {
    state: "superseded",
    supersededReason: "interrupted",
    resolvedAt: Date.now(),
  });
  // The inbox row goes: the task's card is where Try again is.
  await resolveInboxApproval(ctx, row._id, agentKey);
  const agent = await findAgent(ctx, row.threadId, agentKey);
  if (agent) {
    await setAgentStatus(
      ctx,
      agent,
      "needs-you",
      "Stopped when Handoff closed"
    );
  }
  // Still needs the person: Try again waits on them (threadAttention.ts).
  await settleAttention(ctx, row.threadId);
};

/** Pending requests after a restart: kept in front of the person, or closed. */
const recoverPending = async (ctx: MutationCtx) => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_type_and_state", (q) =>
      q.eq("type", "approval").eq("state", "pending")
    )
    .take(RESTART_APPROVALS_MAX);
  const settled = new Set<Id<"threads">>();
  let interrupted = 0;
  for (const row of rows) {
    if (row.type !== "approval") {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: a few rows, one thread each.
    const thread = await ctx.db.get("threads", row.threadId);
    if (!thread || CLOSED_THREAD_STATUSES.has(thread.status)) {
      continue;
    }
    const agentKey = row.purpose?.kind === "step" ? row.purpose.agent : null;
    if (agentKey && !(await liveStepSession(ctx, row.threadId, agentKey))) {
      await interrupt(ctx, row, agentKey);
      interrupted += 1;
      continue;
    }
    if (!settled.has(row.threadId)) {
      settled.add(row.threadId);
      await settleAttention(ctx, row.threadId);
    }
  }
  return { pending: rows.length - interrupted, interrupted };
};

/** Answers the app took but never got to the worker: sent again. */
const redeliverAnswers = async (ctx: MutationCtx) => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_undeliveredAnswer_at", (q) =>
      q.gt("undeliveredAnswer.at", 0)
    )
    .take(RESTART_APPROVALS_MAX);
  let redelivered = 0;
  for (const row of rows) {
    if (row.type !== "approval" || !row.undeliveredAnswer) {
      continue;
    }
    const answer = row.undeliveredAnswer;
    // biome-ignore lint/performance/noAwaitInLoops: a few rows.
    const session = await ctx.db.get("sessions", answer.sessionId);
    const fresh = Date.now() - answer.at < REDELIVERY_MAX_AGE_MS;
    if (session && fresh && !isTerminalSession(session.state)) {
      await ctx.scheduler.runAfter(0, internal.threadRuns.messageRun, {
        sessionId: session._id,
        text: answer.text,
        messageId: answer.messageId,
        approvalId: row._id,
      });
      redelivered += 1;
      continue;
    }
    // The worker is gone (or the answer too old): its orchestrator gets it.
    await ctx.db.patch("threadActivities", row._id, {
      undeliveredAnswer: undefined,
    });
    const agentKey = row.purpose?.kind === "step" ? row.purpose.agent : null;
    if (agentKey) {
      await wakeOwner(ctx, row.threadId, agentKey, {
        kind: "approval",
        text: `@${agentKey} didn't get this answer before Handoff closed: ${withoutApprovalMark(answer.text)}`,
        payload: {
          activityId: row._id,
          approved: row.state === "approved",
        },
      });
    }
  }
  return redelivered;
};

/**
 * The startup pass for approvals (scheduled by
 * orchestratorWake.recoverAfterRestart once per app start).
 */
export const recoverAfterRestart = internalMutation({
  args: {},
  returns: v.object({
    pending: v.number(),
    interrupted: v.number(),
    redelivered: v.number(),
  }),
  handler: async (ctx) => {
    const redelivered = await redeliverAnswers(ctx);
    const { pending, interrupted } = await recoverPending(ctx);
    if (interrupted + redelivered > 0) {
      console.warn(
        `approvals after restart: ${pending} pending, ${interrupted} interrupted, ${redelivered} answers sent again`
      );
    }
    return { pending, interrupted, redelivered };
  },
});

/** messageRun: the runtime took the answer (or can't): no redelivery. */
export const answerSettled = internalMutation({
  args: { approvalId: v.id("threadActivities") },
  returns: v.null(),
  handler: async (ctx, { approvalId }) => {
    const row = await ctx.db.get("threadActivities", approvalId);
    if (row?.type === "approval" && row.undeliveredAnswer) {
      await ctx.db.patch("threadActivities", approvalId, {
        undeliveredAnswer: undefined,
      });
    }
    return null;
  },
});

/** What the orchestrator hears on Try again. */
export const retryText = (
  name: string,
  agentKey: string,
  question: string
): string =>
  `${name} pressed Try again: @${agentKey} stopped when Handoff closed, before they could answer "${question}". Have @${agentKey} do that step again (delegate it again if its session ended); it asks them first.`;

/**
 * Try again on a request a restart cut off: the step goes back to the
 * orchestrator that owns the worker, which runs it again (the worker asks
 * again). Once per request.
 */
export const retry = mutation({
  args: { activityId: v.id("threadActivities") },
  returns: v.null(),
  handler: async (ctx, { activityId }) => {
    const actor = await requireThreadWriter(ctx);
    const row = await ctx.db.get("threadActivities", activityId);
    if (
      row?.type !== "approval" ||
      row.organizationId !== actor.organizationId
    ) {
      throw threadError("not_found", "Approval not found.");
    }
    if (row.supersededReason !== "interrupted") {
      throw threadError("conflict", "This request doesn't need Try again.");
    }
    if (row.retriedAt !== undefined) {
      return null;
    }
    const thread = await requireThread(ctx, row.threadId, actor.organizationId);
    // Who pressed it and when: the card reads "Tried again".
    await ctx.db.patch("threadActivities", row._id, {
      retriedAt: Date.now(),
      resolvedBy: userKey(actor.userId),
    });
    await settleAttention(ctx, thread._id);
    const members = await workspaceMembers(ctx, actor.organizationId);
    const name =
      members.find((member) => member.userId === actor.userId)?.name ??
      "A teammate";
    const agentKey = row.purpose?.kind === "step" ? row.purpose.agent : null;
    const input = {
      kind: "approval-retry",
      text: retryText(name, agentKey ?? row.authorId, row.question),
      payload: { activityId: row._id, userId: actor.userId },
    };
    if (agentKey) {
      const agent = await findAgent(ctx, thread._id, agentKey);
      if (agent) {
        await setAgentStatus(ctx, agent, "working", "Trying again");
      }
      await wakeOwner(ctx, thread._id, agentKey, input);
      return null;
    }
    await wakeOrchestrator(ctx, thread._id, input);
    return null;
  },
});
