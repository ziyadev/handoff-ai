import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { harnessLabel } from "./harnessModels";
import type { HarnessId } from "./harnessProtocol";
import { HARNESS_IDS, harnessIdValidator } from "./harnessProtocol";
import { disconnectRequest, workerConfigured } from "./harnessWorker";
import { WORKSPACE_RUN_AS } from "./threadModel";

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
 * A member left the workspace (workspaces.memberRemoved). Every workspace
 * connection they connected is disconnected at once (row `disconnected`,
 * audit-logged; runs block until an admin reconnects) and the runtime
 * deletes its credential (dropDepartedConnections), so nothing runs on a
 * departed person's subscription. Their login attempts, any leftover
 * per-member rows from before the workspace connection, and their live
 * Remote Control go too.
 */
export const deleteMemberHarnesses = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string
): Promise<void> => {
  const [own, workspaceRows, attempts] = await Promise.all([
    ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId)
      )
      .take(MAX_ROWS),
    ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", WORKSPACE_RUN_AS)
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
    ...own.map((row) => ctx.db.delete("harnessConnections", row._id)),
    ...attempts.map((row) => ctx.db.delete("harnessLoginAttempts", row._id)),
  ]);
  const theirs = workspaceRows.filter(
    (row) => row.addedByUserId === userId && row.status !== "disconnected"
  );
  const now = Date.now();
  for (const row of theirs) {
    // biome-ignore lint/performance/noAwaitInLoops: one row per harness.
    await ctx.db.patch("harnessConnections", row._id, {
      status: "disconnected",
      needsReconnect: undefined,
      lastCheckedAt: now,
    });
    // auditLog.record (not recordAudit: auditLog imports workspaces, which
    // imports this module).
    await ctx.runMutation(internal.auditLog.record, {
      organizationId,
      tool: "harnesses_connection",
      actor: { kind: "user", userId },
      target: {
        kind: "harness",
        ref: row.harnessId,
        label: `${harnessLabel(row.harnessId)} connection`,
      },
      summary: `Disconnected the workspace's ${harnessLabel(row.harnessId)} connection: the member who connected it left`,
      before: {
        ...(row.accountEmail ? { accountEmail: row.accountEmail } : {}),
        ...(row.accountLabel ? { accountLabel: row.accountLabel } : {}),
        addedByUserId: userId,
      },
      outcome: "ok",
    });
  }
  if (theirs.length > 0) {
    await ctx.scheduler.runAfter(
      0,
      internal.harnessCleanup.dropDepartedConnections,
      {
        organizationId,
        userId,
        harnessIds: theirs.map((row) => row.harnessId),
      }
    );
  }
  const claudeGone = theirs.some((row) => row.harnessId === "claude-code");
  // Their own live Remote Control ends; all of them when Claude went away.
  await ctx.scheduler.runAfter(0, internal.sessions.stopRemoteControlsOf, {
    organizationId,
    ...(claudeGone ? {} : { userId }),
  });
  if (own.length > 0) {
    await ctx.scheduler.runAfter(0, internal.harnessCleanup.purgeRuntime, {
      organizationId,
      userIds: [userId],
    });
  }
};

/**
 * Harnesses whose workspace row is still disconnected and still names
 * `userId` as its connector (a reconnect by an admin in the meantime wins).
 */
export const departedHarnesses = internalQuery({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    harnessIds: v.array(harnessIdValidator),
  },
  returns: v.array(harnessIdValidator),
  handler: async (ctx, { organizationId, userId, harnessIds }) => {
    const rows = await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", WORKSPACE_RUN_AS)
      )
      .take(MAX_ROWS);
    return harnessIds.filter((harnessId) =>
      rows.some(
        (row) =>
          row.harnessId === harnessId &&
          row.status === "disconnected" &&
          row.addedByUserId === userId
      )
    );
  },
});

/** Retry delays for a runtime delete that failed (then give up, audited). */
const DROP_RETRY_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];

/**
 * Deletes the departed connector's workspace credentials in the runtime.
 * Harnesses whose delete fails are retried with backoff (DROP_RETRY_MS);
 * after the last attempt the failure is audit-logged (`outcome: "error"`)
 * so an admin can disconnect again by hand.
 */
export const dropDepartedConnections = internalAction({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    harnessIds: v.array(harnessIdValidator),
    /** 0 on the first run. */
    attempt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!workerConfigured()) {
      return null; // No runtime on this deployment: nothing is stored there.
    }
    const { organizationId, userId } = args;
    const attempt = args.attempt ?? 0;
    const harnessIds: HarnessId[] = await ctx.runQuery(
      internal.harnessCleanup.departedHarnesses,
      { organizationId, userId, harnessIds: args.harnessIds }
    );
    const results = await Promise.allSettled(
      harnessIds.map((harnessId) =>
        disconnectRequest(
          { organizationId, userId: WORKSPACE_RUN_AS },
          harnessId
        )
      )
    );
    const failed = harnessIds.filter(
      (_harnessId, index) => results[index]?.status === "rejected"
    );
    if (failed.length === 0) {
      return null;
    }
    const delay = DROP_RETRY_MS[attempt];
    if (delay !== undefined) {
      await ctx.scheduler.runAfter(
        delay,
        internal.harnessCleanup.dropDepartedConnections,
        { organizationId, userId, harnessIds: failed, attempt: attempt + 1 }
      );
      return null;
    }
    for (const harnessId of failed) {
      // biome-ignore lint/performance/noAwaitInLoops: one entry per harness.
      await ctx.runMutation(internal.auditLog.record, {
        organizationId,
        tool: "harnesses_connection",
        actor: { kind: "user", userId },
        target: {
          kind: "harness",
          ref: harnessId,
          label: `${harnessLabel(harnessId)} connection`,
        },
        summary: `Couldn't delete the departed member's ${harnessLabel(harnessId)} credential in the runtime; disconnect it again in Settings > Harnesses`,
        outcome: "error",
        error: `Gave up after ${attempt + 1} attempts.`,
      });
    }
    return null;
  },
});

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
