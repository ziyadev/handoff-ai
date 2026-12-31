import type { TableNamesInDataModel } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";

// Removes a deleted workspace's threads and everything under them (agents,
// timeline, links, sessions with their transcripts and CI runs, orchestrator
// events, inbox rows, read marks, plan items, agents' to-do lists, results,
// attachments with their files), then the workspace's
// unsent uploads, upload tickets, orchestrator spend and the counter, BATCH rows per run, rescheduling until done.
// Separate module so workspaces.ts doesn't import threads.ts.

const BATCH = 200;

type Tables = TableNamesInDataModel<DataModel>;

/** One delete per row of `table`, run later (the caller keeps to its budget). */
const deletesOf = <T extends Tables>(
  ctx: MutationCtx,
  table: T,
  rows: readonly { _id: Id<T> }[]
) => rows.map((row) => () => ctx.db.delete(table, row._id));

/**
 * Deletes up to `budget` rows under one session (transcript, CI runs and
 * failures, PR watches and feedback, queue and run slot, worker reports and
 * tokens, to-do lists), then the session once none are left. Returns how
 * many it deleted.
 */
const deleteSession = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  budget: number
): Promise<number> => {
  const [
    items,
    checks,
    runSeqs,
    todoLists,
    failures,
    watches,
    feedback,
    queued,
    reports,
    slots,
    tokens,
  ] = await Promise.all([
    ctx.db
      .query("sessionItems")
      .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("sessionChecks")
      .withIndex("by_sessionId_and_runKey", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("sessionRunSeqs")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("sessionTodos")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("ciFailures")
      .withIndex("by_sessionId_and_headSha", (q) =>
        q.eq("sessionId", sessionId)
      )
      .take(budget),
    ctx.db
      .query("prWatches")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("prFeedbackItems")
      .withIndex("by_sessionId_and_at", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("sessionQueue")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("workerReports")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("runSlots")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .take(budget),
    ctx.db
      .query("apiTokens")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .take(budget),
  ]);
  const all = [
    ...deletesOf(ctx, "sessionItems", items),
    ...deletesOf(ctx, "sessionChecks", checks),
    ...deletesOf(ctx, "sessionRunSeqs", runSeqs),
    ...deletesOf(ctx, "sessionTodos", todoLists),
    ...deletesOf(ctx, "ciFailures", failures),
    ...deletesOf(ctx, "prWatches", watches),
    ...deletesOf(ctx, "prFeedbackItems", feedback),
    ...deletesOf(ctx, "sessionQueue", queued),
    ...deletesOf(ctx, "workerReports", reports),
    ...deletesOf(ctx, "runSlots", slots),
    ...deletesOf(ctx, "apiTokens", tokens),
  ];
  const deletions = all.slice(0, budget);
  await Promise.all(deletions.map((run) => run()));
  if (deletions.length < all.length || deletions.length >= budget) {
    return deletions.length;
  }
  await ctx.db.delete("sessions", sessionId);
  return deletions.length + 1;
};

/**
 * Deletes up to `budget` rows of the thread's results (artifacts: their
 * versions, an app's records and refresh setting), each artifact once its
 * rows are gone. Returns how many it deleted.
 */
const deleteArtifacts = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  budget: number
): Promise<number> => {
  let deleted = 0;
  const artifacts = await ctx.db
    .query("artifacts")
    .withIndex("by_threadId_and_updatedAt", (q) => q.eq("threadId", threadId))
    .take(budget);
  for (const artifact of artifacts) {
    const room = budget - deleted;
    // biome-ignore lint/performance/noAwaitInLoops: bounded batch, sequential to respect the budget.
    const [versions, records, settings] = await Promise.all([
      ctx.db
        .query("artifactVersions")
        .withIndex("by_artifactId_and_version", (q) =>
          q.eq("artifactId", artifact._id)
        )
        .take(room),
      ctx.db
        .query("artifactRows")
        .withIndex("by_artifactId_and_createdAt", (q) =>
          q.eq("artifactId", artifact._id)
        )
        .take(room),
      ctx.db
        .query("appDataSettings")
        .withIndex("by_artifactId", (q) => q.eq("artifactId", artifact._id))
        .take(room),
    ]);
    const all = [
      ...deletesOf(ctx, "artifactVersions", versions),
      ...deletesOf(ctx, "artifactRows", records),
      ...deletesOf(ctx, "appDataSettings", settings),
    ];
    const deletions = all.slice(0, room);
    await Promise.all(deletions.map((run) => run()));
    deleted += deletions.length;
    if (deletions.length < all.length || deleted >= budget) {
      return deleted;
    }
    await ctx.db.delete("artifacts", artifact._id);
    deleted += 1;
  }
  return deleted;
};

/**
 * Deletes up to `budget` child rows of one thread; returns how many. Every
 * table keyed by the thread or one of its sessions is covered (the cascade
 * test in tests/chat-archive.test.ts lists them); workspace records that
 * only mention it (audit log, routine runs, memories, agent file history)
 * stay and show it as deleted.
 */
const deleteThreadChildren = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  budget: number,
  ownerUserId?: string
): Promise<number> => {
  let deleted = 0;
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", threadId))
    .take(budget);
  for (const session of sessions) {
    // biome-ignore lint/performance/noAwaitInLoops: bounded batch, sequential to respect the budget.
    deleted += await deleteSession(ctx, session._id, budget - deleted);
    if (deleted >= budget) {
      return deleted;
    }
  }
  deleted += await deleteArtifacts(ctx, threadId, budget - deleted);
  if (deleted >= budget) {
    return deleted;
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
    parts,
    presence,
    viewers,
    browserSessions,
    browserTabs,
    contextSummaries,
    notifications,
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
    ctx.db
      .query("pendingMessageParts")
      .withIndex("by_threadId_and_authorKey", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadPresence")
      .withIndex("by_threadId_and_userId", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("threadViewers")
      .withIndex("by_threadId_and_userId", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("browserSessions")
      .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("browserTabs")
      .withIndex("by_threadId_and_tabId", (q) => q.eq("threadId", threadId))
      .take(budget),
    ctx.db
      .query("contextSummaries")
      .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
      .take(budget),
    // A chat's notifications went to its person (a task's to many people;
    // those expire on their own).
    ownerUserId === undefined
      ? Promise.resolve([])
      : ctx.db
          .query("desktopNotifications")
          .withIndex("by_userId_and_threadId_and_createdAt", (q) =>
            q.eq("userId", ownerUserId).eq("threadId", threadId)
          )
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
    ...deletesOf(ctx, "pendingMessageParts", parts),
    ...deletesOf(ctx, "threadPresence", presence),
    ...deletesOf(ctx, "threadViewers", viewers),
    ...deletesOf(ctx, "browserSessions", browserSessions),
    ...deletesOf(ctx, "browserTabs", browserTabs),
    ...deletesOf(ctx, "contextSummaries", contextSummaries),
    ...deletesOf(ctx, "desktopNotifications", notifications),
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
 * lose their `parentChatId` link. `ownerUserId`: a chat's person, whose
 * desktop notifications about it go too.
 */
export const deleteThreadBatch = internalMutation({
  args: { threadId: v.id("threads"), ownerUserId: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { threadId, ownerUserId }) => {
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
      children.length +
      (await deleteThreadChildren(ctx, threadId, BATCH, ownerUserId));
    if (deleted > 0) {
      await ctx.scheduler.runAfter(
        0,
        internal.threadCleanup.deleteThreadBatch,
        { threadId, ...(ownerUserId === undefined ? {} : { ownerUserId }) }
      );
    }
    return null;
  },
});
