import type { MutationCtx } from "./_generated/server";

// Removes a deleted workspace's harness connection metadata and login
// attempts (separate module so workspaces.ts doesn't import harnesses.ts).
// Credentials live in the runtime Worker, not here.

const MAX_ROWS = 500;

export const deleteWorkspaceHarnesses = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  const [connections, attempts] = await Promise.all([
    ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_ROWS),
    ctx.db
      .query("harnessLoginAttempts")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_ROWS),
  ]);
  await Promise.all([
    ...connections.map((row) => ctx.db.delete("harnessConnections", row._id)),
    ...attempts.map((row) => ctx.db.delete("harnessLoginAttempts", row._id)),
  ]);
};
