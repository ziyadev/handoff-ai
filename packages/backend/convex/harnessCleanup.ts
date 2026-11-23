import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { HARNESS_IDS } from "./harnessProtocol";
import { disconnectRequest, workerConfigured } from "./harnessWorker";

// Removes a deleted workspace's harness connection metadata and login
// attempts (separate module so workspaces.ts doesn't import harnesses.ts),
// and schedules the runtime Worker to drop each member's credentials there
// (every harness token in UserVault, the parked Codex auth.json, any legacy
// Claude home archive).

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

/**
 * A member left the workspace (workspaces.memberRemoved): their harness
 * connection rows and login attempts there go, the runtime deletes their
 * credentials in that workspace's vault, and every open session running on
 * their account is blocked (threadRuns.blockMemberSessions), so nothing
 * runs on their subscription again. Remote Control they hold ends too.
 */
export const deleteMemberHarnesses = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string
): Promise<void> => {
  const [connections, attempts] = await Promise.all([
    ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId)
      )
      .take(MAX_ROWS),
    ctx.db
      .query("harnessLoginAttempts")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId)
      )
      .take(MAX_ROWS),
  ]);
  await Promise.all([
    ...connections.map((row) => ctx.db.delete("harnessConnections", row._id)),
    ...attempts.map((row) => ctx.db.delete("harnessLoginAttempts", row._id)),
  ]);
  await ctx.scheduler.runAfter(0, internal.threadRuns.blockMemberSessions, {
    organizationId,
    userId,
  });
  await ctx.scheduler.runAfter(0, internal.sessions.stopRemoteControlsOf, {
    organizationId,
    userId,
  });
  await ctx.scheduler.runAfter(0, internal.harnessCleanup.purgeRuntime, {
    organizationId,
    userIds: [userId],
  });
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

// ---- One-off: switch to the single-token model ----------------------------------

interface Legacy {
  _id: Doc<"harnessConnections">["_id"];
  harnessId: "claude-code" | "codex";
  organizationId: string;
  userId: string;
}

/**
 * Connections made before the single-token model: every Codex connection
 * (Codex is parked) and every Claude connection from the old per-user
 * container login. `before` keeps Claude tokens connected later safe.
 */
export const legacyConnections = internalQuery({
  args: { before: v.number() },
  returns: v.array(
    v.object({
      _id: v.id("harnessConnections"),
      organizationId: v.string(),
      userId: v.string(),
      harnessId: v.union(v.literal("claude-code"), v.literal("codex")),
    })
  ),
  handler: async (ctx, { before }) => {
    const rows: Doc<"harnessConnections">[] = await ctx.db
      .query("harnessConnections")
      .take(MAX_ROWS);
    return rows.flatMap((row): Legacy[] => {
      const { _id, organizationId, userId, harnessId } = row;
      if (harnessId === "codex") {
        return [{ _id, organizationId, userId, harnessId }];
      }
      const oldClaude =
        harnessId === "claude-code" &&
        row.status !== "disconnected" &&
        row.connectedAt < before;
      return oldClaude ? [{ _id, organizationId, userId, harnessId }] : [];
    });
  },
});

export const deleteConnection = internalMutation({
  args: { connectionId: v.id("harnessConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    if (await ctx.db.get("harnessConnections", connectionId)) {
      await ctx.db.delete("harnessConnections", connectionId);
    }
    return null;
  },
});

/**
 * Run once per deployment when moving to the single-token model:
 * `bunx convex run harnessCleanup:switchToTokens '{"before": <ms epoch>}'`.
 * For each legacy Codex / Claude connection it deletes the runtime
 * credential (Codex auth.json in UserVault; the Claude home archive in R2)
 * and then the Convex row, so the user reconnects Claude with a token and
 * Codex shows as coming soon. A row whose runtime cleanup fails is kept
 * (rerun to retry).
 */
export const switchToTokens = internalAction({
  args: { before: v.optional(v.number()) },
  returns: v.object({ removed: v.number(), failed: v.number() }),
  handler: async (ctx, { before }) => {
    if (!workerConfigured()) {
      throw new Error("HARNESS_WORKER_URL / SERVICE_SECRET are not set.");
    }
    const rows: Legacy[] = await ctx.runQuery(
      internal.harnessCleanup.legacyConnections,
      {
        before: before ?? Date.now(),
      }
    );
    const results = await Promise.allSettled(
      rows.map(async (row) => {
        await disconnectRequest(
          { organizationId: row.organizationId, userId: row.userId },
          row.harnessId
        );
        await ctx.runMutation(internal.harnessCleanup.deleteConnection, {
          connectionId: row._id,
        });
      })
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    const removed = results.length - failed;
    return { removed, failed };
  },
});
