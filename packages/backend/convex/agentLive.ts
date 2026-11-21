import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Live } from "./threadModel";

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

/** Sets (upserts) one orchestrator agent's live step. */
export const writeAgentLive = async (
  ctx: MutationCtx,
  thread: { _id: Id<"threads">; organizationId: string },
  agentKey: string,
  live: Live
): Promise<void> => {
  const row = await liveRow(ctx, thread._id, agentKey);
  if (row) {
    await ctx.db.patch("agentLive", row._id, { live });
    return;
  }
  await ctx.db.insert("agentLive", {
    threadId: thread._id,
    organizationId: thread.organizationId,
    agentKey,
    live,
  });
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
