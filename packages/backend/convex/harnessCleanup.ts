import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { internalAction } from "./_generated/server";
import { HARNESS_IDS } from "./harnessProtocol";
import { disconnectRequest, workerConfigured } from "./harnessWorker";

// Removes a deleted workspace's harness connection metadata and login
// attempts (separate module so workspaces.ts doesn't import harnesses.ts),
// and schedules the runtime Worker to drop each member's credentials there
// (Codex auth.json in UserVault, the saved Claude home and its container).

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
  const userIds = [
    ...new Set([...connections, ...attempts].map((row) => row.userId)),
  ];
  await Promise.all([
    ...connections.map((row) => ctx.db.delete("harnessConnections", row._id)),
    ...attempts.map((row) => ctx.db.delete("harnessLoginAttempts", row._id)),
  ]);
  if (userIds.length > 0) {
    await ctx.scheduler.runAfter(0, internal.harnessCleanup.purgeRuntime, {
      organizationId,
      userIds,
    });
  }
};

/** Asks the Worker to delete the given members' harness credentials. */
export const purgeRuntime = internalAction({
  args: { organizationId: v.string(), userIds: v.array(v.string()) },
  returns: v.null(),
  handler: async (_ctx, { organizationId, userIds }) => {
    if (!workerConfigured()) {
      return null;
    }
    const results = await Promise.allSettled(
      userIds.flatMap((userId) =>
        HARNESS_IDS.map((harnessId) =>
          disconnectRequest({ organizationId, userId }, harnessId)
        )
      )
    );
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length > 0) {
      throw new Error(
        `Couldn't delete ${failed.length} harness credential(s) in the runtime.`
      );
    }
    return null;
  },
});
