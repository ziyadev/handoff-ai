import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Live, TurnWork } from "./threadModel";

// Orchestrators' live progress (`agentLive` rows, orchestratorLive.ts). A row
// exists only while that agent's turn runs, so the per-workspace read stays
// tiny. Read by threads.liveFor / threads.liveForWorkspace only.

/** Upper bound on rows read per query (a row = one orchestrator mid-turn). */
export const MAX_LIVE_ROWS = 100;

const liveRow = async (
  ctx: QueryCtx,
  threadId: Id<"threads">,
  agentKey: string
) =>
  await ctx.db
    .query("agentLive")
    .withIndex("by_threadId_and_agentKey", (q) =>
      q.eq("threadId", threadId).eq("agentKey", agentKey)
    )
    .first();

/**
 * Updates an agent's existing live row and reads nothing else, so progress
 * written many times a turn never conflicts with the thread's other writes.
 * False when there is no row yet (the caller creates it).
 */
export const patchAgentLive = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey: string,
  change: { draft: string } | { live: Live; work?: TurnWork }
): Promise<boolean> => {
  const row = await liveRow(ctx, threadId, agentKey);
  if (!row) {
    return false;
  }
  if ("live" in change) {
    await ctx.db.patch("agentLive", row._id, {
      live: change.live,
      ...(change.work ? { work: change.work } : {}),
    });
  } else if ((row.draft ?? "") !== change.draft) {
    await ctx.db.patch("agentLive", row._id, {
      draft: change.draft || undefined,
    });
  }
  return true;
};

/** Sets (upserts) one orchestrator agent's live step. */
export const writeAgentLive = async (
  ctx: MutationCtx,
  thread: { _id: Id<"threads">; organizationId: string },
  agentKey: string,
  live: Live,
  work?: TurnWork
): Promise<void> => {
  const row = await liveRow(ctx, thread._id, agentKey);
  if (row) {
    await ctx.db.patch("agentLive", row._id, {
      live,
      ...(work ? { work } : {}),
    });
    return;
  }
  await ctx.db.insert("agentLive", {
    threadId: thread._id,
    organizationId: thread.organizationId,
    agentKey,
    live,
    ...(work ? { work } : {}),
  });
};

/**
 * Sets one agent's draft reply ("" clears it). A draft that arrives before
 * the turn's first live step creates the row with `fallback` as its step;
 * returns whether it did (the caller then shows the agent as working).
 */
export const writeAgentDraft = async (
  ctx: MutationCtx,
  thread: { _id: Id<"threads">; organizationId: string },
  agentKey: string,
  draft: string,
  fallback: Live
): Promise<boolean> => {
  const row = await liveRow(ctx, thread._id, agentKey);
  if (row) {
    if ((row.draft ?? "") !== draft) {
      await ctx.db.patch("agentLive", row._id, { draft: draft || undefined });
    }
    return false;
  }
  if (!draft) {
    return false;
  }
  await ctx.db.insert("agentLive", {
    threadId: thread._id,
    organizationId: thread.organizationId,
    agentKey,
    live: fallback,
    draft,
  });
  return true;
};

/** Drops one agent's draft (its message just posted); no-op when absent. */
export const clearAgentDraft = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey: string
): Promise<void> => {
  const row = await liveRow(ctx, threadId, agentKey);
  if (row?.draft !== undefined) {
    await ctx.db.patch("agentLive", row._id, { draft: undefined });
  }
};

/** Removes one agent's live step (its turn is over); no-op when absent. */
export const clearAgentLive = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey: string
): Promise<void> => {
  const row = await liveRow(ctx, threadId, agentKey);
  if (row) {
    await ctx.db.delete("agentLive", row._id);
  }
};

/** Live rows of one thread. */
export const threadLiveRows = async (ctx: QueryCtx, threadId: Id<"threads">) =>
  await ctx.db
    .query("agentLive")
    .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", threadId))
    .take(MAX_LIVE_ROWS);

/** Live rows of a workspace (orchestrators mid-turn anywhere in it). */
export const workspaceLiveRows = async (
  ctx: QueryCtx,
  organizationId: string
) =>
  await ctx.db
    .query("agentLive")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_LIVE_ROWS);
