import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { monthKey } from "./budgetModel";
import { findAgent } from "./threadCore";

// Month-to-date spend per orchestrator (`orchestratorSpend`), fed by
// threadOps.afterCost after every addCost: orchestrator turns
// (threadOps.recordCost), worker turns (sessions.finishTurn) and worker
// update summaries (threadSummaries.postUpdate). Informational only: there
// are no budgets, caps or spend limits, and cost never stops any work.

const MONTH = /^\d{4}-\d{2}$/u;

/**
 * The orchestrator a cost counts toward: an orchestrator agent's own, a
 * worker's delegating orchestrator, else the thread's lead.
 */
export const spendOwnerOf = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents"> | null
): Promise<Id<"orchestrators">> => {
  if (agent?.kind === "orchestrator") {
    return agent.orchestratorId;
  }
  if (agent?.kind === "worker" && agent.delegatedByKey) {
    const by = await findAgent(ctx, thread._id, agent.delegatedByKey);
    if (by?.kind === "orchestrator") {
      return by.orchestratorId;
    }
  }
  return thread.leadOrchestratorId;
};

const spendRow = async (
  ctx: QueryCtx | MutationCtx,
  orchestratorId: Id<"orchestrators">,
  month: string
) =>
  await ctx.db
    .query("orchestratorSpend")
    .withIndex("by_orchestratorId_and_month", (q) =>
      q.eq("orchestratorId", orchestratorId).eq("month", month)
    )
    .unique();

export const monthSpendUsd = async (
  ctx: QueryCtx | MutationCtx,
  orchestratorId: Id<"orchestrators">,
  month: string
): Promise<number> =>
  (await spendRow(ctx, orchestratorId, month))?.spentUsd ?? 0;

/**
 * Adds a cost to an orchestrator's month (also for costs that belong to no
 * thread, such as a generated avatar).
 */
export const addMonthSpend = async (
  ctx: MutationCtx,
  orchestratorId: Id<"orchestrators">,
  deltaUsd: number
): Promise<void> => {
  const orchestrator = await ctx.db.get("orchestrators", orchestratorId);
  if (!(orchestrator && Number.isFinite(deltaUsd) && deltaUsd > 0)) {
    return;
  }
  const updatedAt = Date.now();
  const month = monthKey(updatedAt);
  const row = await spendRow(ctx, orchestratorId, month);
  if (row) {
    await ctx.db.patch("orchestratorSpend", row._id, {
      spentUsd: row.spentUsd + deltaUsd,
      updatedAt,
    });
    return;
  }
  await ctx.db.insert("orchestratorSpend", {
    organizationId: orchestrator.organizationId,
    orchestratorId,
    month,
    spentUsd: deltaUsd,
    updatedAt,
  });
};

/** Adds a cost to its orchestrator's month. */
export const recordSpend = async (
  ctx: MutationCtx,
  input: {
    agent: Doc<"threadAgents"> | null;
    deltaUsd: number;
    thread: Doc<"threads">;
  }
): Promise<void> => {
  const { thread, agent, deltaUsd } = input;
  if (!(Number.isFinite(deltaUsd) && deltaUsd > 0)) {
    return;
  }
  await addMonthSpend(ctx, await spendOwnerOf(ctx, thread, agent), deltaUsd);
};

// ---- Home ------------------------------------------------------------------------------

/** The workspace's month spend, every orchestrator's (archived included). */
export const workspaceMonth = async (
  ctx: QueryCtx,
  organizationId: string,
  orchestrators: readonly Doc<"orchestrators">[],
  month: string
): Promise<{ spentUsd: number } | null> => {
  if (!MONTH.test(month) || orchestrators.length === 0) {
    return null;
  }
  const rows = await ctx.db
    .query("orchestratorSpend")
    .withIndex("by_organizationId_and_month", (q) =>
      q.eq("organizationId", organizationId).eq("month", month)
    )
    .take(orchestrators.length * 2 + 10);
  return {
    // Archived orchestrators' spend still counts: the money was spent.
    spentUsd: rows.reduce((total, row) => total + row.spentUsd, 0),
  };
};
