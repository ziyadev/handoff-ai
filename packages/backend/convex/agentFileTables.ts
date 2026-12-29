import type { MutationCtx } from "./_generated/server";

// Agent files (agentFiles.ts) as workspace deletion cleans them up; kept
// out of agentFiles.ts (which imports the team guards) so teamCleanup.ts can
// use it without an import cycle.

/** Drops a deleted workspace's files, memories and history (teamCleanup.deleteWorkspaceTeam). */
export const deleteWorkspaceAgentFiles = async (
  ctx: MutationCtx,
  organizationId: string
): Promise<void> => {
  for await (const row of ctx.db
    .query("agentFiles")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("agentFiles", row._id);
  }
  for await (const row of ctx.db
    .query("agentFileChanges")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("agentFileChanges", row._id);
  }
  for await (const row of ctx.db
    .query("agentFileSnapshots")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("agentFileSnapshots", row._id);
  }
  for await (const row of ctx.db
    .query("agentMemories")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("agentMemories", row._id);
  }
};
