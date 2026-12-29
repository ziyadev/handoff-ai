import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";

// Removes a deleted workspace's threads and everything under them (agents,
// timeline, links, sessions with their transcripts and CI runs, orchestrator
// events, inbox rows, read marks, plan items, agents' to-do lists, attachments with their files), then the workspace's
// unsent uploads, upload tickets, orchestrator spend and the counter, BATCH rows per run, rescheduling until done.
// Separate module so workspaces.ts doesn't import threads.ts.

const BATCH = 200;

/** Deletes up to `budget` child rows of one thread; returns how many. */
const deleteThreadChildren = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  budget: number
): Promise<number> => {
  let deleted = 0;
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", threadId))
    .take(budget);
  for (const session of sessions) {
    // biome-ignore lint/performance/noAwaitInLoops: bounded batch, sequential to respect the budget.
    const [items, checks] = await Promise.all([
      ctx.db
        .query("sessionItems")
        .withIndex("by_sessionId_and_seq", (q) =>
          q.eq("sessionId", session._id)
        )
        .take(budget - deleted),
      ctx.db
        .query("sessionChecks")
        .withIndex("by_sessionId_and_runKey", (q) =>
          q.eq("sessionId", session._id)
        )
        .take(budget - deleted),
    ]);
    const rows = [...items, ...checks].slice(0, budget - deleted);
    await Promise.all(
      rows.map((row) =>
        "seq" in row
          ? ctx.db.delete("sessionItems", row._id as Id<"sessionItems">)
          : ctx.db.delete("sessionChecks", row._id as Id<"sessionChecks">)
      )
    );
    deleted += rows.length;
    if (deleted >= budget) {
      return deleted;
    }
    const runSeqs = await ctx.db
      .query("sessionRunSeqs")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", session._id))
      .take(BATCH);
    const todoLists = await ctx.db
      .query("sessionTodos")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", session._id))
      .take(BATCH);
    await Promise.all([
      ...runSeqs.map((row) => ctx.db.delete("sessionRunSeqs", row._id)),
      ...todoLists.map((row) => ctx.db.delete("sessionTodos", row._id)),
    ]);
    await ctx.db.delete("sessions", session._id);
    deleted += 1 + runSeqs.length + todoLists.length;
  }
  const [
    activities,
    agents,
    links,
    events,
    inboxRows,
    turnStats,
    overrides,
    liveRows,
    workRows,
    attachments,
    todos,
    plans,
    turns,
    approvalHeads,
    marks,
    handoffsOut,
    handoffsIn,
  ] = await Promise.all([
    ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadLinks")
      .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("orchestratorEvents")
      .withIndex("by_threadId_and_consumedAt_and_at", (q) =>
        q.eq("threadId", threadId)
      )
      .take(budget),
    ctx.db
      .query("inboxItems")
      .withIndex("by_threadId_and_kind_and_resolvedAt", (q) =>
        q.eq("threadId", threadId)
      )
      .take(budget),
    ctx.db
      .query("orchestratorTurnStats")
      .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadRoleOverrides")
      .withIndex("by_threadId_and_roleId", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("agentLive")
      .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("turnWork")
      .withIndex("by_threadId_and_endedAt", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadAttachments")
      .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadTodos")
      .withIndex("by_threadId_and_position", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadPlans")
      .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadTurns")
      .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("approvalHeads")
      .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadMarks")
      .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("agentHandoffs")
      .withIndex("by_fromThreadId_and_createdAt", (q) =>
        q.eq("fromThreadId", threadId)
      )
      .take(budget),
    ctx.db
      .query("agentHandoffs")
      .withIndex("by_toThreadId", (q) => q.eq("toThreadId", threadId))
      .take(budget),
  ]);
  const room = Math.max(0, budget - deleted);
  const deletions = [
    ...activities.map(
      (row) => () => ctx.db.delete("threadActivities", row._id)
    ),
    ...agents.map((row) => () => ctx.db.delete("threadAgents", row._id)),
    ...links.map((row) => () => ctx.db.delete("threadLinks", row._id)),
    ...events.map((row) => () => ctx.db.delete("orchestratorEvents", row._id)),
    ...inboxRows.map((row) => () => ctx.db.delete("inboxItems", row._id)),
    ...turnStats.map(
      (row) => () => ctx.db.delete("orchestratorTurnStats", row._id)
    ),
    ...overrides.map(
      (row) => () => ctx.db.delete("threadRoleOverrides", row._id)
    ),
    ...liveRows.map((row) => () => ctx.db.delete("agentLive", row._id)),
    ...workRows.map((row) => () => ctx.db.delete("turnWork", row._id)),
    ...todos.map((row) => () => ctx.db.delete("threadTodos", row._id)),
    ...plans.map((row) => () => ctx.db.delete("threadPlans", row._id)),
    ...turns.map((row) => () => ctx.db.delete("threadTurns", row._id)),
    ...approvalHeads.map(
      (row) => () => ctx.db.delete("approvalHeads", row._id)
    ),
    ...marks.map((row) => () => ctx.db.delete("threadMarks", row._id)),
    // A hand-off row links two tasks: it goes with either one.
    ...[...handoffsOut, ...handoffsIn].map(
      (row) => () => ctx.db.delete("agentHandoffs", row._id)
    ),
    // The file goes too, so its download URL stops working.
    ...attachments.map((row) => async () => {
      await ctx.storage.delete(row.storageId);
      await ctx.db.delete("threadAttachments", row._id);
    }),
  ].slice(0, room);
  await Promise.all(deletions.map((run) => run()));
  return deleted + deletions.length;
};

/**
 * Workspace rows outside any thread: uploads never sent (with their files),
 * open upload tickets, orchestrator spend. Returns how many it deleted.
 */
const deleteWorkspaceLeftovers = async (
  ctx: MutationCtx,
  organizationId: string,
  budget: number
): Promise<number> => {
  const [attachments, tickets, spend] = await Promise.all([
    ctx.db
      .query("threadAttachments")
      .withIndex("by_organizationId_and_at", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(budget),
    ctx.db
      .query("attachmentUploads")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(budget),
    ctx.db
      .query("orchestratorSpend")
      .withIndex("by_organizationId_and_month", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(budget),
  ]);
  const deletions = [
    ...attachments.map((row) => async () => {
      await ctx.storage.delete(row.storageId);
      await ctx.db.delete("threadAttachments", row._id);
    }),
    ...tickets.map((row) => () => ctx.db.delete("attachmentUploads", row._id)),
    ...spend.map((row) => () => ctx.db.delete("orchestratorSpend", row._id)),
  ].slice(0, budget);
  await Promise.all(deletions.map((run) => run()));
  return deletions.length;
};

export const deleteWorkspaceBatch = internalMutation({
  args: { organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    const thread = await ctx.db
      .query("threads")
      .withIndex("by_organizationId_and_updatedAt", (q) =>
        q.eq("organizationId", organizationId)
      )
      .first();
    if (!thread) {
      if ((await deleteWorkspaceLeftovers(ctx, organizationId, BATCH)) > 0) {
        await ctx.scheduler.runAfter(
          0,
          internal.threadCleanup.deleteWorkspaceBatch,
          { organizationId }
        );
        return null;
      }
      const counter = await ctx.db
        .query("threadCounters")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", organizationId)
        )
        .first();
      if (counter) {
        await ctx.db.delete("threadCounters", counter._id);
      }
      const reservations = await ctx.db
        .query("threadNumberReservations")
        .withIndex("by_organizationId_and_number", (q) =>
          q.eq("organizationId", organizationId)
        )
        .take(BATCH);
      await Promise.all(
        reservations.map((row) =>
          ctx.db.delete("threadNumberReservations", row._id)
        )
      );
      if (reservations.length === BATCH) {
        await ctx.scheduler.runAfter(
          0,
          internal.threadCleanup.deleteWorkspaceBatch,
          { organizationId }
        );
      }
      return null;
    }
    const deleted = await deleteThreadChildren(ctx, thread._id, BATCH);
    if (deleted < BATCH) {
      await ctx.db.delete("threads", thread._id);
    }
    await ctx.scheduler.runAfter(
      0,
      internal.threadCleanup.deleteWorkspaceBatch,
      {
        organizationId,
      }
    );
    return null;
  },
});

/** Workspace deletion (workspaces.deleteWorkspaceData): starts the batches. */
export const deleteWorkspaceThreads = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  await ctx.scheduler.runAfter(0, internal.threadCleanup.deleteWorkspaceBatch, {
    organizationId,
  });
};

/**
 * One deleted thread's rows (chats.remove deletes the thread itself first),
 * BATCH per run, rescheduling until none are left. Tasks started from it
 * lose their `parentChatId` link.
 */
export const deleteThreadBatch = internalMutation({
  args: { threadId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { threadId }) => {
    const children = await ctx.db
      .query("threads")
      .withIndex("by_parentChatId", (q) => q.eq("parentChatId", threadId))
      .take(BATCH);
    await Promise.all(
      children.map((child) =>
        ctx.db.patch("threads", child._id, { parentChatId: undefined })
      )
    );
    const deleted =
      children.length + (await deleteThreadChildren(ctx, threadId, BATCH));
    if (deleted > 0) {
      await ctx.scheduler.runAfter(
        0,
        internal.threadCleanup.deleteThreadBatch,
        {
          threadId,
        }
      );
    }
    return null;
  },
});
