import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import type { TeamHandoffContext } from "./agentHandoffModel";
import { AGENT_HANDOFF_LIST_MAX, teammatesOf } from "./agentHandoffModel";
import { isChatThread, threadKey } from "./threadModel";

// The acting orchestrator's handoff_to_agent context: who it can hand work
// to, and what this task handed on so far with each one's status and
// result (orchestratorContext.load; rendered by teamHandoffLines).

const MAX_TEAMS = 100;

export const teamHandoffContextOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  sourceId: Id<"orchestrators">
): Promise<TeamHandoffContext | undefined> => {
  if (isChatThread(thread)) {
    return;
  }
  const teams = await ctx.db
    .query("orchestrators")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", thread.organizationId)
    )
    .take(MAX_TEAMS);
  const names = new Map(teams.map((team) => [team._id, team.name]));
  const rows = await ctx.db
    .query("agentHandoffs")
    .withIndex("by_fromThreadId_and_createdAt", (q) =>
      q.eq("fromThreadId", thread._id)
    )
    .take(AGENT_HANDOFF_LIST_MAX);
  const out = await Promise.all(
    rows.map(async (row) => {
      const opened = await ctx.db.get("threads", row.toThreadId);
      return {
        toName: names.get(row.toOrchestratorId) ?? "A removed team",
        threadKey: opened ? threadKey(opened.number) : "a deleted task",
        task: row.task,
        status: row.status,
        ...(row.result ? { result: row.result.summary } : {}),
      };
    })
  );
  return {
    teammates: teammatesOf(teams, sourceId).map((team) => ({
      slug: team.slug,
      name: team.name,
      charter: team.charter,
    })),
    out,
  };
};
