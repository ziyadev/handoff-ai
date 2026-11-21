import type { MutationCtx } from "./_generated/server";

// Removes a deleted workspace's team: orchestrators, agent roles and rules,
// archived rows included (separate module so workspaces.ts doesn't import
// orchestrators.ts).

export const deleteWorkspaceTeam = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  // Archived rows aren't capped, so iterate instead of `.take()`.
  for await (const rule of ctx.db
    .query("orchestratorRules")
    .withIndex("by_organizationId_and_source_and_enabled", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("orchestratorRules", rule._id);
  }
  for await (const role of ctx.db
    .query("agentRoles")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("agentRoles", role._id);
  }
  for await (const orchestrator of ctx.db
    .query("orchestrators")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("orchestrators", orchestrator._id);
  }
};
