import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, QueryCtx } from "./_generated/server";
import type { TurnSetup } from "./orchestratorContext";
import type { TurnTools } from "./orchestratorMcp";

// What a turn reads first (orchestratorRuntime.ts). Types only from the
// modules that run it: the reads go out while those are still loading.

/** What a turn runs on (orchestratorContext.load); null = thread gone. */
export const loadSetup = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined
): Promise<TurnSetup | null> =>
  await ctx.runQuery(internal.orchestratorContext.load, {
    threadId,
    now: Date.now(),
    agentKey,
  });

/** Reads the tools granted to the turn; every call checks its grant again. */
export const loadTurnTools = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined
): Promise<TurnTools> =>
  await ctx.runQuery(internal.orchestratorMcp.turnTools, {
    threadId,
    agentKey,
  });

export const isPausedTurn = (
  self: Doc<"orchestrators"> | null,
  agent: Doc<"threadAgents"> | null
): boolean => self?.status === "paused" || agent?.status === "paused";

/** `TurnSetup.orchestratorPaused`, read on its own (orchestratorRuntime). */
export const turnPaused = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  agentKey: string | undefined
): Promise<boolean> => {
  const agent = agentKey
    ? await ctx.db
        .query("threadAgents")
        .withIndex("by_threadId_and_key", (q) =>
          q.eq("threadId", thread._id).eq("key", agentKey)
        )
        .unique()
    : null;
  const self = await ctx.db.get(
    "orchestrators",
    agent?.orchestratorId ?? thread.leadOrchestratorId
  );
  return isPausedTurn(self, agent);
};
