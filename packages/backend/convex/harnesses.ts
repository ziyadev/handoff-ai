import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { recordAudit } from "./auditLog";
import { harnessLabel, isHarnessModel } from "./harnessModels";
import type { Account, AttemptStatus, HarnessId } from "./harnessProtocol";
import {
  accountValidator,
  attemptErrorValidator,
  checkWrite,
  connectionHealthValidator,
  connectionsToRefresh,
  harnessIdValidator,
  healthOfTest,
  liveHarnessIdValidator,
  loginModeValidator,
  sanitizeClaudeCode,
  sanitizeToken,
  sanitizeWorkspaceKey,
  TERMINAL_STATUSES,
  workerAttemptFields,
} from "./harnessProtocol";
import type { WorkerIdentity } from "./harnessWorker";
import {
  attemptErrorOf,
  cancelLoginRequest,
  connectionStatusRequest,
  connectionTestRequest,
  connectTokenRequest,
  disconnectRequest,
  remoteControlLoginStatusRequest,
  remoteControlLogoutRequest,
  startLoginRequest,
  submitCodeRequest,
  workerConfigured,
} from "./harnessWorker";
import type { PermissionMap } from "./permissions";
import { rateLimiter } from "./ratelimits";
import schema from "./schema";
import { WORKSPACE_RUN_AS } from "./threadModel";
import { requirePermission, resolveActive } from "./workspaces";

// Coding harness connections (Claude, GitHub Copilot, Cursor; Codex is
// parked), see docs/harness-auth-plan.md "Interfaces". Each harness is connected once
// with a single static token that the runtime Worker stores encrypted and
// injects into every task container. Convex keeps metadata only (status,
// account email/label/plan, health): a pasted token passes through
// `connectWithToken` on its way to the Worker but is never stored, logged or
// returned. Claude can also get its token in-app (`startLogin` runs
// `claude setup-token` in a Worker container; the Worker reports progress to
// POST /harness/callback (harnessCallback.ts), which lands in `applyAttempt`).
//
// One Claude sign-in: `startLogin({ harnessId: "claude-code" })` runs the
// full `claude auth login --claudeai` in a Worker container (same
// `loginAttempt` / `submitClaudeCode` / `cancelLogin`). That claude.ai login
// is the user's Claude credential for worker turns AND Remote Control (the
// runtime hands turns only access tokens and serializes refreshes, see
// packages/runtime/src/claude-credential.ts). The row records it as
// `credentialKind: "full"`; rows from before (setup-tokens, pasted tokens)
// read as `legacy` and keep working for turns. `claudeConnection` is the
// one status. `remoteControlLogins` only keeps logins from the earlier
// separate Remote Control sign-in readable until the user reconnects.

const MAX_CONNECTIONS = 20;
const MAX_OPEN_ATTEMPTS = 20;
/** Provisional deadline until the Worker reports its own `expiresAt`. */
const ATTEMPT_TTL_MS = 16 * 60_000;
/** Let the Worker report `expired` itself before Convex gives up. */
const EXPIRY_GRACE_MS = 60_000;
/** Keep finished attempts this long (the web may still be watching), then delete. */
const ATTEMPT_RETENTION_MS = 60 * 60_000;

const harnessError = (code: string, message: string) =>
  new ConvexError({ code, message });

const toConvexError = (error: unknown) => {
  const { code, message } = attemptErrorOf(error);
  const failure = harnessError(code, message);
  failure.cause = error;
  return failure;
};

const isTerminal = (status: AttemptStatus) => TERMINAL_STATUSES.has(status);

const findConnection = async (
  ctx: QueryCtx | MutationCtx,
  key: { harnessId: HarnessId; organizationId: string; userId: string }
) =>
  await ctx.db
    .query("harnessConnections")
    .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
      q
        .eq("organizationId", key.organizationId)
        .eq("userId", key.userId)
        .eq("harnessId", key.harnessId)
    )
    .first();

const upsertConnection = async (
  ctx: MutationCtx,
  key: { harnessId: HarnessId; organizationId: string; userId: string },
  fields: Partial<
    Pick<
      Doc<"harnessConnections">,
      | "accountEmail"
      | "accountLabel"
      | "connectedAt"
      | "credentialKind"
      | "defaultModelId"
      | "health"
      | "lastCheckedAt"
      | "needsReconnect"
      | "plan"
      | "status"
    >
  >
) => {
  const existing = await findConnection(ctx, key);
  if (existing) {
    await ctx.db.patch("harnessConnections", existing._id, fields);
    return;
  }
  const now = Date.now();
  await ctx.db.insert("harnessConnections", {
    ...key,
    status: "connected",
    connectedAt: now,
    lastCheckedAt: now,
    health: "ok",
    ...fields,
  });
};

const findRemoteControlLogin = async (
  ctx: QueryCtx | MutationCtx,
  key: { organizationId: string; userId: string }
) =>
  await ctx.db
    .query("remoteControlLogins")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", key.organizationId).eq("userId", key.userId)
    )
    .first();

/** The one Claude connection, as the UI and Remote Control see it. */
export const claudeConnectionView = v.object({
  connected: v.boolean(),
  /** `full` = claude.ai login; `legacy` = a setup-token from before. */
  kind: v.union(v.literal("full"), v.literal("legacy"), v.null()),
  subscriptionType: v.optional(v.string()),
  /** The login is dead (refresh failed / rotated away): sign in again. */
  needsReconnect: v.boolean(),
  /** Legacy token: sign in once more to enable Continue in Claude. */
  needsUpgrade: v.boolean(),
  /** Continue in Claude can start under this login. */
  remoteControlReady: v.boolean(),
});
export type ClaudeConnection = typeof claudeConnectionView.type;

/**
 * The user's Claude connection: the `claude-code` row (a full claude.ai
 * login, or a legacy setup-token when `credentialKind` is absent), plus a
 * login from the earlier separate Remote Control sign-in, which still
 * enables Remote Control until the user reconnects.
 */
export const claudeConnectionOf = async (
  ctx: QueryCtx | MutationCtx,
  key: { organizationId: string; userId: string }
): Promise<ClaudeConnection> => {
  const [row, older] = await Promise.all([
    findConnection(ctx, { ...key, harnessId: "claude-code" }),
    findRemoteControlLogin(ctx, key),
  ]);
  const connected = row?.status === "connected";
  const kind = connected ? (row.credentialKind ?? "legacy") : null;
  const fullReady = kind === "full" && row?.needsReconnect !== true;
  const olderReady =
    older?.status === "connected" && older.needsReconnect !== true;
  const needsReconnect =
    (kind === "full" && row?.needsReconnect === true) ||
    (kind !== "full" &&
      older?.status === "connected" &&
      older.needsReconnect === true);
  const subscriptionType =
    (kind === "full" ? row?.plan : undefined) ??
    (older?.status === "connected" ? older.subscriptionType : undefined) ??
    row?.plan;
  return {
    connected,
    kind,
    ...(subscriptionType ? { subscriptionType } : {}),
    needsReconnect,
    needsUpgrade: kind === "legacy",
    remoteControlReady: fullReady || (kind !== "full" && olderReady),
  };
};

/**
 * Whether the user's Claude login can run Remote Control (sessions.ts): a
 * full login that isn't dead (or an older Remote Control sign-in).
 */
export const hasRemoteControlLogin = async (
  ctx: QueryCtx | MutationCtx,
  key: { organizationId: string; userId: string }
): Promise<boolean> => (await claudeConnectionOf(ctx, key)).remoteControlReady;

/** The login may be dead (rotated and lost): ask for a new sign-in. */
export const markRemoteControlReconnect = async (
  ctx: MutationCtx,
  key: { organizationId: string; userId: string }
) => {
  const main = await findConnection(ctx, { ...key, harnessId: "claude-code" });
  if (main?.status === "connected" && main.credentialKind === "full") {
    if (main.needsReconnect !== true) {
      await ctx.db.patch("harnessConnections", main._id, {
        needsReconnect: true,
      });
    }
    return;
  }
  const row = await findRemoteControlLogin(ctx, key);
  if (row?.status === "connected" && row.needsReconnect !== true) {
    await ctx.db.patch("remoteControlLogins", row._id, {
      needsReconnect: true,
      updatedAt: Date.now(),
    });
  }
};

/** The earlier separate Remote Control sign-in is gone (one login now). */
const closeOlderRemoteControlLogin = async (
  ctx: MutationCtx,
  key: { organizationId: string; userId: string }
) => {
  const older = await findRemoteControlLogin(ctx, key);
  if (older && older.status !== "disconnected") {
    await ctx.db.patch("remoteControlLogins", older._id, {
      status: "disconnected",
      updatedAt: Date.now(),
    });
  }
};

/** A login the Worker stored (or confirmed): metadata only. */
const recordRemoteControlConnected = async (
  ctx: MutationCtx,
  key: { organizationId: string; userId: string },
  account: Account | undefined
) => {
  const now = Date.now();
  const existing = await findRemoteControlLogin(ctx, key);
  const fields = {
    status: "connected" as const,
    subscriptionType: account?.plan,
    expiresAt: account?.expiresAt,
    needsReconnect: undefined,
    updatedAt: now,
  };
  if (existing) {
    await ctx.db.patch("remoteControlLogins", existing._id, {
      ...fields,
      connectedAt: existing.status === "connected" ? existing.connectedAt : now,
    });
    return;
  }
  await ctx.db.insert("remoteControlLogins", {
    ...key,
    ...fields,
    connectedAt: now,
  });
};

/** Patches an attempt; on reaching a terminal status, schedules its deletion. */
const patchAttempt = async (
  ctx: MutationCtx,
  row: Doc<"harnessLoginAttempts">,
  fields: Partial<Doc<"harnessLoginAttempts">>
) => {
  await ctx.db.patch("harnessLoginAttempts", row._id, {
    ...fields,
    updatedAt: Date.now(),
  });
  if (fields.status && isTerminal(fields.status) && !isTerminal(row.status)) {
    await ctx.scheduler.runAfter(
      ATTEMPT_RETENTION_MS,
      internal.harnesses.deleteAttempt,
      { attemptId: row._id }
    );
  }
};

// ---- Action helpers -----------------------------------------------------------

/** The signed-in active member (any role) acting on their own harnesses. */
type Viewer = WorkerIdentity;

const requireViewer = async (ctx: ActionCtx): Promise<Viewer> => {
  const viewer: Viewer | null = await ctx.runQuery(
    internal.harnesses.viewerAccess,
    {}
  );
  if (!viewer) {
    throw harnessError("no_workspace", "No active workspace.");
  }
  return viewer;
};

const requireWorker = () => {
  if (!workerConfigured()) {
    throw harnessError(
      "not_configured",
      "Harness sign-in isn't configured on this deployment yet."
    );
  }
};

const enforceLimit = async (
  ctx: ActionCtx,
  name:
    | "harnessLoginStart"
    | "harnessCodeSubmit"
    | "harnessConnectionTest"
    | "harnessTokenSubmit",
  viewer: WorkerIdentity
) => {
  const status = await rateLimiter.limit(ctx, name, {
    key: `${viewer.organizationId}:${viewer.userId}`,
  });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil(status.retryAfter / 1000));
    throw harnessError(
      "rate_limited",
      `Too many attempts. Try again in ${seconds} seconds.`
    );
  }
};

/** The viewer's own attempt in their active workspace, or throws. */
const requireOwnAttempt = async (
  ctx: ActionCtx,
  viewer: Viewer,
  attemptId: Id<"harnessLoginAttempts">
): Promise<Doc<"harnessLoginAttempts">> => {
  const attempt: Doc<"harnessLoginAttempts"> | null = await ctx.runQuery(
    internal.harnesses.ownAttempt,
    {
      attemptId,
      userId: viewer.userId,
      organizationId: viewer.organizationId,
    }
  );
  if (!attempt) {
    throw harnessError("not_found", "Sign-in not found.");
  }
  return attempt;
};

const applyFromWorker = async (
  ctx: ActionCtx,
  viewer: WorkerIdentity,
  attempt: Awaited<ReturnType<typeof startLoginRequest>>
) => {
  const { attemptId, ...fields } = attempt;
  await ctx.runMutation(internal.harnesses.applyAttempt, {
    attemptId,
    userId: viewer.userId,
    organizationId: viewer.organizationId,
    ...fields,
  });
};

// ---- Public -------------------------------------------------------------------

/** The viewer's harness connections in the active workspace. */
export const connections = query({
  args: {},
  returns: v.array(schema.doc("harnessConnections")),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return [];
    }
    const organizationId = current.access.organization.id;
    return await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", current.userId)
      )
      .take(MAX_CONNECTIONS);
  },
});

/** Sets the viewer's default model on one of their connected harnesses. */
export const setDefaultModel = mutation({
  args: { harnessId: harnessIdValidator, modelId: v.string() },
  returns: v.null(),
  handler: async (ctx, { harnessId, modelId }) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      throw new ConvexError("No active workspace.");
    }
    if (!isHarnessModel(harnessId, modelId)) {
      throw new ConvexError("That model isn't available on this harness.");
    }
    const row = await findConnection(ctx, {
      harnessId,
      organizationId: current.access.organization.id,
      userId: current.userId,
    });
    if (!row || row.status === "disconnected") {
      throw new ConvexError("Connect this harness first.");
    }
    await ctx.db.patch("harnessConnections", row._id, {
      defaultModelId: modelId,
    });
    return null;
  },
});

/** One of the viewer's login attempts (null if unknown or not theirs). */
export const loginAttempt = query({
  args: { attemptId: v.id("harnessLoginAttempts") },
  returns: v.union(v.null(), schema.doc("harnessLoginAttempts")),
  handler: async (ctx, { attemptId }) => {
    const current = await resolveActive(ctx);
    const attempt = await ctx.db.get("harnessLoginAttempts", attemptId);
    if (!(current && attempt) || attempt.userId !== current.userId) {
      return null;
    }
    return attempt;
  },
});

/**
 * Starts the in-app Claude sign-in (`claude setup-token` in a Worker
 * container; with `mode: "remote-control"` the full claude.ai login
 * Remote Control needs) and returns its attempt id; watch it with
 * `loginAttempt`, send the code with `submitClaudeCode`. Worker failures
 * (e.g. `busy`) land on the attempt as `status: "error"` rather than being
 * thrown.
 */
export const startLogin = action({
  args: {
    harnessId: v.literal("claude-code"),
    mode: v.optional(loginModeValidator),
  },
  returns: v.object({ attemptId: v.id("harnessLoginAttempts") }),
  handler: async (ctx, { harnessId }) => {
    // One Claude sign-in: always the full claude.ai login (`mode` is kept
    // only so older clients' calls still validate).
    const fullLogin = "remote-control" as const;
    const viewer = await requireViewer(ctx);
    requireWorker();
    await enforceLimit(ctx, "harnessLoginStart", viewer);
    const created: {
      attemptId: Id<"harnessLoginAttempts">;
      superseded: Id<"harnessLoginAttempts">[];
    } = await ctx.runMutation(internal.harnesses.createAttempt, {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      harnessId,
      mode: fullLogin,
    });
    // Free the Worker's per-user lock held by logins this one replaces.
    await Promise.all(
      created.superseded.map((id) =>
        cancelLoginRequest(viewer, id).catch(() => null)
      )
    );
    try {
      const attempt = await startLoginRequest(
        viewer,
        harnessId,
        created.attemptId,
        fullLogin
      );
      await applyFromWorker(ctx, viewer, attempt);
    } catch (error) {
      await ctx.runMutation(internal.harnesses.endAttempt, {
        attemptId: created.attemptId,
        status: "error",
        error: attemptErrorOf(error),
      });
    }
    return { attemptId: created.attemptId };
  },
});

/** Sends the code pasted from Claude's sign-in page (`<code>#<state>`). */
export const submitClaudeCode = action({
  args: { attemptId: v.id("harnessLoginAttempts"), code: v.string() },
  returns: v.null(),
  handler: async (ctx, { attemptId, code }) => {
    const viewer = await requireViewer(ctx);
    const attempt = await requireOwnAttempt(ctx, viewer, attemptId);
    if (attempt.harnessId !== "claude-code") {
      throw harnessError(
        "invalid_request",
        "This sign-in doesn't take a code."
      );
    }
    if (attempt.status !== "awaiting-user") {
      throw harnessError(
        "invalid_state",
        "This sign-in isn't waiting for a code anymore."
      );
    }
    const cleaned = sanitizeClaudeCode(code);
    if (!cleaned.ok) {
      throw harnessError(cleaned.error.code, cleaned.error.message);
    }
    requireWorker();
    await enforceLimit(ctx, "harnessCodeSubmit", viewer);
    try {
      const updated = await submitCodeRequest(viewer, attemptId, cleaned.code);
      await applyFromWorker(ctx, viewer, updated);
    } catch (error) {
      // Keep the status (the user may retry while still awaiting-user).
      await ctx.runMutation(internal.harnesses.setAttemptError, {
        attemptId,
        error: attemptErrorOf(error),
      });
    }
    return null;
  },
});

export const cancelLogin = action({
  args: { attemptId: v.id("harnessLoginAttempts") },
  returns: v.null(),
  handler: async (ctx, { attemptId }) => {
    const viewer = await requireViewer(ctx);
    const attempt = await requireOwnAttempt(ctx, viewer, attemptId);
    if (isTerminal(attempt.status)) {
      return null;
    }
    try {
      // If the login finished meanwhile, record that instead of cancelling.
      await applyFromWorker(
        ctx,
        viewer,
        await cancelLoginRequest(viewer, attemptId)
      );
    } catch {
      // Best effort: the Worker's own deadline cleans up its side.
    }
    await ctx.runMutation(internal.harnesses.endAttempt, {
      attemptId,
      status: "cancelled",
    });
    return null;
  },
});

/**
 * Connects a harness with a pasted token (Claude `setup-token` output, a
 * fine-grained GitHub PAT, a Cursor API key). The Worker validates it with a
 * real prompt and stores it encrypted only if that works. A rejected token
 * is a result (`connected: false` + the test's error), not a throw.
 */
export const connectWithToken = action({
  args: { harnessId: liveHarnessIdValidator, token: v.string() },
  returns: v.object({
    connected: v.boolean(),
    account: v.optional(accountValidator),
    test: v.object({
      ok: v.boolean(),
      account: v.optional(accountValidator),
      reply: v.optional(v.string()),
      durationMs: v.optional(v.number()),
      error: v.optional(attemptErrorValidator),
    }),
  }),
  handler: async (ctx, { harnessId, token }) => {
    const viewer = await requireViewer(ctx);
    const cleaned = sanitizeToken(harnessId, token);
    if (!cleaned.ok) {
      throw harnessError(cleaned.error.code, cleaned.error.message);
    }
    requireWorker();
    await enforceLimit(ctx, "harnessTokenSubmit", viewer);
    let result: Awaited<ReturnType<typeof connectTokenRequest>>;
    try {
      result = await connectTokenRequest(viewer, harnessId, cleaned.token);
    } catch (error) {
      throw toConvexError(error);
    }
    if (result.connected) {
      await ctx.runMutation(internal.harnesses.recordTokenConnect, {
        organizationId: viewer.organizationId,
        userId: viewer.userId,
        harnessId,
        health: healthOfTest(result.test).health,
        account: result.account,
      });
    }
    return result;
  },
});

/** Deletes the harness's stored token in the viewer's runtime vault. */
export const disconnect = action({
  args: { harnessId: liveHarnessIdValidator },
  returns: v.null(),
  handler: async (ctx, { harnessId }) => {
    const viewer = await requireViewer(ctx);
    requireWorker();
    if (harnessId === "claude-code") {
      // One Claude login: Remote Control runs under it, so those end too.
      await ctx.runMutation(internal.sessions.stopRemoteControlsOf, {
        organizationId: viewer.organizationId,
        userId: viewer.userId,
      });
    }
    try {
      await disconnectRequest(viewer, harnessId);
    } catch (error) {
      throw toConvexError(error);
    }
    await ctx.runMutation(internal.harnesses.recordDisconnect, {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      harnessId,
    });
    if (harnessId === "claude-code") {
      await ctx.runMutation(internal.harnesses.recordRemoteControlLogin, {
        organizationId: viewer.organizationId,
        userId: viewer.userId,
        connected: false,
      });
    }
    return null;
  },
});

/**
 * Sends a tiny real prompt ("Reply with exactly: HANDOFF_OK") through the
 * viewer's own login in the runtime Worker and records the outcome as the
 * connection's health. A failed prompt is a result (`ok: false` + `error`),
 * not a throw; only an unreachable/misbehaving Worker throws.
 */
export const testConnection = action({
  args: { harnessId: liveHarnessIdValidator },
  returns: v.object({
    ok: v.boolean(),
    account: v.optional(accountValidator),
    reply: v.optional(v.string()),
    durationMs: v.optional(v.number()),
    error: v.optional(attemptErrorValidator),
  }),
  handler: async (ctx, { harnessId }) => {
    const viewer = await requireViewer(ctx);
    requireWorker();
    await enforceLimit(ctx, "harnessConnectionTest", viewer);
    let result: Awaited<ReturnType<typeof connectionTestRequest>>;
    try {
      result = await connectionTestRequest(viewer, harnessId);
    } catch (error) {
      throw toConvexError(error);
    }
    await ctx.runMutation(internal.harnesses.recordCheck, {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      harnessId,
      ...healthOfTest(result),
      account: result.account,
    });
    return result;
  },
});

const remoteControlLoginView = v.object({
  connected: v.boolean(),
  /** `pro`, `max`, ... as the CLI reports it. */
  subscriptionType: v.optional(v.string()),
  /** Refresh token expiry (ms), when known. */
  expiresAt: v.optional(v.number()),
  connectedAt: v.optional(v.number()),
  /** Sign in again: a run may have rotated the login and lost it. */
  needsReconnect: v.optional(v.boolean()),
});

/**
 * The viewer's Remote Control login ("Continue in Claude"), metadata only.
 * Sign in with `startLogin({ harnessId: "claude-code", mode:
 * "remote-control" })`.
 */
export const remoteControlLogin = query({
  args: {},
  returns: remoteControlLoginView,
  handler: async (ctx): Promise<typeof remoteControlLoginView.type> => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return { connected: false };
    }
    const status = await claudeConnectionOf(ctx, {
      organizationId: current.access.organization.id,
      userId: current.userId,
    });
    const connected = status.remoteControlReady || status.needsReconnect;
    return {
      connected,
      ...(connected && status.subscriptionType
        ? { subscriptionType: status.subscriptionType }
        : {}),
      ...(status.needsReconnect ? { needsReconnect: true } : {}),
    };
  },
});

/**
 * The viewer's one Claude connection (Settings > Harnesses and Continue in
 * Claude): `kind`, plan, `needsReconnect`, `needsUpgrade` (a legacy
 * setup-token: sign in once more with `startLogin`), `remoteControlReady`.
 */
export const claudeConnection = query({
  args: {},
  returns: claudeConnectionView,
  handler: async (ctx): Promise<ClaudeConnection> => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return {
        connected: false,
        kind: null,
        needsReconnect: false,
        needsUpgrade: false,
        remoteControlReady: false,
      };
    }
    return await claudeConnectionOf(ctx, {
      organizationId: current.access.organization.id,
      userId: current.userId,
    });
  },
});

/** Re-reads the Remote Control login from the runtime vault (no container). */
export const refreshRemoteControlLogin = action({
  args: {},
  returns: remoteControlLoginView,
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    requireWorker();
    let status: Awaited<ReturnType<typeof remoteControlLoginStatusRequest>>;
    try {
      status = await remoteControlLoginStatusRequest(viewer);
    } catch (error) {
      throw toConvexError(error);
    }
    await ctx.runMutation(internal.harnesses.recordRemoteControlLogin, {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      connected: status.connected,
      account: {
        ...(status.subscriptionType ? { plan: status.subscriptionType } : {}),
        ...(status.expiresAt === undefined
          ? {}
          : { expiresAt: status.expiresAt }),
      },
    });
    return status;
  },
});

/**
 * Deletes the viewer's Remote Control login (the worker token stays) and
 * ends any Remote Control running under it.
 */
export const disconnectRemoteControl = action({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    requireWorker();
    await ctx.runMutation(internal.sessions.stopRemoteControlsOf, {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
    });
    try {
      await remoteControlLogoutRequest(viewer);
    } catch (error) {
      throw toConvexError(error);
    }
    await ctx.runMutation(internal.harnesses.recordRemoteControlLogin, {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      connected: false,
    });
    return null;
  },
});

/** Re-check at most this often per connection (each check may boot a container). */
const REFRESH_MIN_AGE_MS = 60_000;

/**
 * Reconciles the viewer's connection rows with the Worker (`/connection/status`),
 * so a login the runtime lost (e.g. a deleted Claude home) shows up as
 * "Authorization expired" instead of "Connected". The web calls this when
 * the harnesses page opens. Unreachable Worker = nothing changes.
 */
export const refreshConnections = action({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    if (!workerConfigured()) {
      return null;
    }
    const rows: Doc<"harnessConnections">[] = await ctx.runQuery(
      internal.harnesses.viewerConnections,
      { organizationId: viewer.organizationId, userId: viewer.userId }
    );
    const stale = connectionsToRefresh(rows, Date.now(), REFRESH_MIN_AGE_MS);
    await Promise.all(
      stale.map(async ({ harnessId }) => {
        let status: Awaited<ReturnType<typeof connectionStatusRequest>>;
        try {
          status = await connectionStatusRequest(viewer, harnessId);
        } catch {
          return; // Inconclusive: keep the row as it is.
        }
        await ctx.runMutation(internal.harnesses.recordCheck, {
          organizationId: viewer.organizationId,
          userId: viewer.userId,
          harnessId,
          connected: status.connected,
          account: status.account,
          ...(status.kind ? { kind: status.kind } : {}),
          ...(status.needsReconnect ? { needsReconnect: true } : {}),
        });
      })
    );
    return null;
  },
});

// ---- Workspace key ----------------------------------------------------------------
//
// One shared credential per harness per workspace (docs/plans/team-launch.md
// 1.3): Claude Code only, an Anthropic Console API key billed to the
// company. Stored in the runtime vault under the reserved user id
// `workspace` (WORKSPACE_RUN_AS); Convex keeps a normal metadata row with
// `userId: "workspace"`, `scope: "workspace"`, `preferred`, `addedByUserId`.
// Members with `harness:manage` add, replace, test and remove it; every
// change is audit-logged. Runs use it when the requester has no connection,
// or always when `preferred` is on (runAs.ts).

const HARNESS_MANAGE: PermissionMap = { harness: ["manage"] };
/** Test errors that mean the key itself was rejected (not a transient failure). */
const KEY_AUTH_FAILURES: ReadonlySet<string> = new Set([
  "invalid_token",
  "not_logged_in",
  "unauthorized",
  "forbidden",
]);
const WORKSPACE_KEY_TOOL = "harnesses_workspace_key";

const workspaceIdentity = (organizationId: string): WorkerIdentity => ({
  organizationId,
  userId: WORKSPACE_RUN_AS,
});

const keyTarget = (harnessId: HarnessId) => ({
  kind: "harness",
  ref: harnessId,
  label: `${harnessLabel(harnessId)} workspace key`,
});

const findWorkspaceKey = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  harnessId: HarnessId
) =>
  await findConnection(ctx, {
    organizationId,
    harnessId,
    userId: WORKSPACE_RUN_AS,
  });

const workspaceKeyView = v.object({
  harnessId: harnessIdValidator,
  status: v.union(
    v.literal("connected"),
    v.literal("disconnected"),
    v.literal("error")
  ),
  health: connectionHealthValidator,
  /** "Always use the workspace key": personal connections aren't used. */
  preferred: v.boolean(),
  addedByUserId: v.optional(v.string()),
  accountEmail: v.optional(v.string()),
  accountLabel: v.optional(v.string()),
  connectedAt: v.number(),
  lastCheckedAt: v.number(),
});

/**
 * The active workspace's harness keys (metadata only; any member may see
 * whether runs can fall back to one). Empty when none was added.
 */
export const workspaceKeys = query({
  args: {},
  returns: v.array(workspaceKeyView),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return [];
    }
    const organizationId = current.access.organization.id;
    const rows = await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", WORKSPACE_RUN_AS)
      )
      .take(MAX_CONNECTIONS);
    return rows
      .filter((row) => row.scope === "workspace")
      .map((row) => ({
        harnessId: row.harnessId,
        status: row.status,
        health: row.health,
        preferred: row.preferred === true,
        addedByUserId: row.addedByUserId,
        accountEmail: row.accountEmail,
        accountLabel: row.accountLabel,
        connectedAt: row.connectedAt,
        lastCheckedAt: row.lastCheckedAt,
      }));
  },
});

/**
 * Adds or replaces the workspace key (`harness:manage`). Only an Anthropic
 * Console API key (`sk-ant-api…`); subscription tokens are refused. The
 * Worker validates it with a real prompt and stores it only if that works
 * (a rejected key is a result, not a throw). `preferred` sets "Always use
 * the workspace key" (omitted: unchanged, off for a new key).
 */
export const connectWorkspaceKey = action({
  args: {
    harnessId: liveHarnessIdValidator,
    token: v.string(),
    preferred: v.optional(v.boolean()),
  },
  returns: v.object({
    connected: v.boolean(),
    account: v.optional(accountValidator),
    test: v.object({
      ok: v.boolean(),
      account: v.optional(accountValidator),
      reply: v.optional(v.string()),
      durationMs: v.optional(v.number()),
      error: v.optional(attemptErrorValidator),
    }),
  }),
  handler: async (ctx, { harnessId, token, preferred }) => {
    const cleaned = sanitizeWorkspaceKey(harnessId, token);
    if (!cleaned.ok) {
      throw harnessError(cleaned.error.code, cleaned.error.message);
    }
    const manager: WorkerIdentity = await ctx.runMutation(
      internal.harnesses.requireKeyManager,
      {}
    );
    requireWorker();
    await enforceLimit(ctx, "harnessTokenSubmit", manager);
    let result: Awaited<ReturnType<typeof connectTokenRequest>>;
    try {
      result = await connectTokenRequest(
        workspaceIdentity(manager.organizationId),
        harnessId,
        cleaned.token
      );
    } catch (error) {
      throw toConvexError(error);
    }
    if (result.connected) {
      await ctx.runMutation(internal.harnesses.recordWorkspaceKey, {
        organizationId: manager.organizationId,
        actorUserId: manager.userId,
        harnessId,
        health: healthOfTest(result.test).health,
        account: result.account,
        preferred,
      });
    }
    return result;
  },
});

/** Turns "Always use the workspace key" on or off (`harness:manage`). */
export const setWorkspaceKeyPreferred = mutation({
  args: { harnessId: liveHarnessIdValidator, preferred: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { harnessId, preferred }) => {
    const current = await requirePermission(ctx, HARNESS_MANAGE);
    const organizationId = current.access.organization.id;
    const row = await findWorkspaceKey(ctx, organizationId, harnessId);
    if (row?.scope !== "workspace") {
      throw harnessError("not_found", "Add a workspace key first.");
    }
    if ((row.preferred === true) === preferred) {
      return null;
    }
    await ctx.db.patch("harnessConnections", row._id, { preferred });
    await recordAudit(ctx, {
      organizationId,
      tool: WORKSPACE_KEY_TOOL,
      actor: { kind: "user", userId: current.userId },
      target: keyTarget(harnessId),
      summary: preferred
        ? `Turned on "Always use the workspace key" for ${harnessLabel(harnessId)}`
        : `Turned off "Always use the workspace key" for ${harnessLabel(harnessId)}`,
      before: { preferred: row.preferred === true },
      after: { preferred },
      outcome: "ok",
    });
    return null;
  },
});

/**
 * Sends the test prompt through the workspace key (`harness:manage`) and
 * records the outcome as its health. A failed prompt is a result.
 */
export const testWorkspaceKey = action({
  args: { harnessId: liveHarnessIdValidator },
  returns: v.object({
    ok: v.boolean(),
    account: v.optional(accountValidator),
    reply: v.optional(v.string()),
    durationMs: v.optional(v.number()),
    error: v.optional(attemptErrorValidator),
  }),
  handler: async (ctx, { harnessId }) => {
    const manager: WorkerIdentity = await ctx.runMutation(
      internal.harnesses.requireKeyManager,
      {}
    );
    requireWorker();
    await enforceLimit(ctx, "harnessConnectionTest", manager);
    let result: Awaited<ReturnType<typeof connectionTestRequest>>;
    try {
      result = await connectionTestRequest(
        workspaceIdentity(manager.organizationId),
        harnessId
      );
    } catch (error) {
      throw toConvexError(error);
    }
    await ctx.runMutation(internal.harnesses.recordWorkspaceKeyCheck, {
      organizationId: manager.organizationId,
      harnessId,
      ok: result.ok,
      ...(result.error ? { errorCode: result.error.code } : {}),
    });
    return result;
  },
});

/**
 * Removes the workspace key (`harness:manage`): the runtime deletes it,
 * then its row goes. Runs then need each requester's own connection.
 */
export const removeWorkspaceKey = action({
  args: { harnessId: liveHarnessIdValidator },
  returns: v.null(),
  handler: async (ctx, { harnessId }) => {
    const manager: WorkerIdentity = await ctx.runMutation(
      internal.harnesses.requireKeyManager,
      {}
    );
    requireWorker();
    try {
      await disconnectRequest(
        workspaceIdentity(manager.organizationId),
        harnessId
      );
    } catch (error) {
      throw toConvexError(error);
    }
    await ctx.runMutation(internal.harnesses.recordWorkspaceKeyRemoved, {
      organizationId: manager.organizationId,
      actorUserId: manager.userId,
      harnessId,
    });
    return null;
  },
});

/** The caller holds `harness:manage` in the active workspace (else throws). */
export const requireKeyManager = internalMutation({
  args: {},
  returns: v.object({ organizationId: v.string(), userId: v.string() }),
  handler: async (ctx) => {
    const current = await requirePermission(ctx, HARNESS_MANAGE);
    return {
      organizationId: current.access.organization.id,
      userId: current.userId,
    };
  },
});

/** A workspace key the Worker validated and stored: the row + audit entry. */
export const recordWorkspaceKey = internalMutation({
  args: {
    organizationId: v.string(),
    actorUserId: v.string(),
    harnessId: harnessIdValidator,
    health: connectionHealthValidator,
    account: v.optional(accountValidator),
    preferred: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId, harnessId, actorUserId, account } = args;
    const existing = await findWorkspaceKey(ctx, organizationId, harnessId);
    const preferred = args.preferred ?? existing?.preferred === true;
    const now = Date.now();
    const fields = {
      status: "connected" as const,
      accountEmail: account?.email,
      accountLabel: account?.label,
      plan: account?.plan,
      connectedAt: now,
      lastCheckedAt: now,
      health: args.health,
      needsReconnect: undefined,
      credentialKind: undefined,
      scope: "workspace" as const,
      preferred,
      addedByUserId: actorUserId,
    };
    if (existing) {
      await ctx.db.patch("harnessConnections", existing._id, fields);
    } else {
      await ctx.db.insert("harnessConnections", {
        organizationId,
        userId: WORKSPACE_RUN_AS,
        harnessId,
        ...fields,
      });
    }
    await recordAudit(ctx, {
      organizationId,
      tool: WORKSPACE_KEY_TOOL,
      actor: { kind: "user", userId: actorUserId },
      target: keyTarget(harnessId),
      summary: `${existing ? "Replaced" : "Added"} the ${harnessLabel(harnessId)} workspace key`,
      ...(existing
        ? { before: { preferred: existing.preferred === true } }
        : {}),
      after: { preferred },
      outcome: "ok",
    });
    return null;
  },
});

/**
 * The workspace key's test outcome. Only an auth failure (the key was
 * rejected) takes it out of use (`status: "error"`, which blocks runs when
 * it is `preferred`); a timeout, rate limit or runtime hiccup only marks it
 * `degraded` and runs keep using it. A passing test restores it.
 */
export const recordWorkspaceKeyCheck = internalMutation({
  args: {
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    ok: v.boolean(),
    errorCode: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId, ok, errorCode }) => {
    const row = await findWorkspaceKey(ctx, organizationId, harnessId);
    if (row?.scope !== "workspace") {
      return null;
    }
    const lastCheckedAt = Date.now();
    if (ok) {
      await ctx.db.patch("harnessConnections", row._id, {
        status: "connected",
        health: "ok",
        lastCheckedAt,
      });
      return null;
    }
    const rejected = KEY_AUTH_FAILURES.has(errorCode ?? "");
    await ctx.db.patch("harnessConnections", row._id, {
      ...(rejected ? { status: "error" as const } : {}),
      health: rejected ? "failing" : "degraded",
      lastCheckedAt,
    });
    return null;
  },
});

/** The workspace key was deleted in the runtime: its row goes (audited). */
export const recordWorkspaceKeyRemoved = internalMutation({
  args: {
    organizationId: v.string(),
    actorUserId: v.string(),
    harnessId: harnessIdValidator,
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, actorUserId, harnessId }) => {
    const row = await findWorkspaceKey(ctx, organizationId, harnessId);
    if (!row) {
      return null;
    }
    await ctx.db.delete("harnessConnections", row._id);
    await recordAudit(ctx, {
      organizationId,
      tool: WORKSPACE_KEY_TOOL,
      actor: { kind: "user", userId: actorUserId },
      target: keyTarget(harnessId),
      summary: `Removed the ${harnessLabel(harnessId)} workspace key`,
      before: { preferred: row.preferred === true },
      outcome: "ok",
    });
    return null;
  },
});

// ---- Internal -------------------------------------------------------------------

export const viewerAccess = internalQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      userId: v.string(),
      organizationId: v.string(),
    })
  ),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return null;
    }
    return {
      userId: current.userId,
      organizationId: current.access.organization.id,
    };
  },
});

export const viewerConnections = internalQuery({
  args: { organizationId: v.string(), userId: v.string() },
  returns: v.array(schema.doc("harnessConnections")),
  handler: async (ctx, { organizationId, userId }) =>
    await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId)
      )
      .take(MAX_CONNECTIONS),
});

export const ownAttempt = internalQuery({
  args: {
    attemptId: v.id("harnessLoginAttempts"),
    userId: v.string(),
    organizationId: v.string(),
  },
  returns: v.union(v.null(), schema.doc("harnessLoginAttempts")),
  handler: async (ctx, { attemptId, userId, organizationId }) => {
    const attempt = await ctx.db.get("harnessLoginAttempts", attemptId);
    if (
      !attempt ||
      attempt.userId !== userId ||
      attempt.organizationId !== organizationId
    ) {
      return null;
    }
    return attempt;
  },
});

/**
 * New attempt row (its id is the Worker's attemptId). Any still-open attempt
 * for the same user + harness is cancelled; their ids are returned so the
 * action can release them in the Worker too.
 */
export const createAttempt = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    harnessId: harnessIdValidator,
    mode: v.optional(loginModeValidator),
  },
  returns: v.object({
    attemptId: v.id("harnessLoginAttempts"),
    superseded: v.array(v.id("harnessLoginAttempts")),
  }),
  handler: async (ctx, key) => {
    const open = await ctx.db
      .query("harnessLoginAttempts")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q
          .eq("organizationId", key.organizationId)
          .eq("userId", key.userId)
          .eq("harnessId", key.harnessId)
      )
      .order("desc")
      .take(MAX_OPEN_ATTEMPTS);
    // Only the same kind of login is replaced (a worker-token sign-in and
    // a Remote Control sign-in can run side by side).
    const superseded = open.filter(
      (row) => !isTerminal(row.status) && row.mode === key.mode
    );
    await Promise.all(
      superseded.map((row) =>
        patchAttempt(ctx, row, {
          status: "cancelled",
          error: {
            code: "superseded",
            message: "A newer sign-in replaced this one.",
          },
        })
      )
    );
    const now = Date.now();
    const expiresAt = now + ATTEMPT_TTL_MS;
    const attemptId = await ctx.db.insert("harnessLoginAttempts", {
      ...key,
      status: "starting",
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.scheduler.runAt(
      expiresAt + EXPIRY_GRACE_MS,
      internal.harnesses.expireAttempt,
      { attemptId }
    );
    return { attemptId, superseded: superseded.map((row) => row._id) };
  },
});

/**
 * Applies a Worker `Attempt` (action response or /harness/callback). The
 * attempt must belong to the given user + workspace. Terminal attempts never
 * change, and a late `starting` never overwrites progress. On `connected` the
 * connection row is upserted.
 */
export const applyAttempt = internalMutation({
  args: {
    attemptId: v.string(),
    userId: v.string(),
    organizationId: v.string(),
    ...workerAttemptFields,
  },
  returns: v.union(
    v.literal("ok"),
    v.literal("ignored"),
    v.literal("not_found")
  ),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("harnessLoginAttempts", args.attemptId);
    const row = id ? await ctx.db.get("harnessLoginAttempts", id) : null;
    if (
      !row ||
      row.userId !== args.userId ||
      row.organizationId !== args.organizationId ||
      row.harnessId !== args.harnessId
    ) {
      return "not_found";
    }
    if (
      isTerminal(row.status) ||
      (args.status === "starting" && row.status !== "starting")
    ) {
      return "ignored";
    }
    await patchAttempt(ctx, row, {
      status: args.status,
      expiresAt: args.expiresAt,
      verificationUrl: args.verificationUrl ?? row.verificationUrl,
      userCode: args.userCode ?? row.userCode,
      authorizeUrl: args.authorizeUrl ?? row.authorizeUrl,
      error: args.error,
    });
    if (args.status === "connected" && row.mode === "remote-control") {
      // The one Claude credential (replaces a setup-token and the older
      // separate Remote Control sign-in, which the runtime deleted).
      const now = Date.now();
      await upsertConnection(
        ctx,
        {
          organizationId: row.organizationId,
          userId: row.userId,
          harnessId: row.harnessId,
        },
        {
          status: "connected",
          credentialKind: "full",
          needsReconnect: undefined,
          accountEmail: undefined,
          accountLabel: undefined,
          plan: args.account?.plan,
          connectedAt: now,
          lastCheckedAt: now,
          health: "ok",
        }
      );
      await closeOlderRemoteControlLogin(ctx, row);
      return "ok";
    }
    if (args.status === "connected") {
      const now = Date.now();
      const key = {
        organizationId: row.organizationId,
        userId: row.userId,
        harnessId: row.harnessId,
      };
      // A new token replaces the old account details entirely.
      await upsertConnection(ctx, key, {
        status: "connected",
        accountEmail: args.account?.email,
        accountLabel: args.account?.label,
        plan: args.account?.plan,
        connectedAt: now,
        lastCheckedAt: now,
        health: "ok",
      });
    }
    return "ok";
  },
});

/** Ends an open attempt (no-op once it is terminal). */
export const endAttempt = internalMutation({
  args: {
    attemptId: v.id("harnessLoginAttempts"),
    status: v.union(v.literal("error"), v.literal("cancelled")),
    error: v.optional(attemptErrorValidator),
  },
  returns: v.null(),
  handler: async (ctx, { attemptId, status, error }) => {
    const row = await ctx.db.get("harnessLoginAttempts", attemptId);
    if (row && !isTerminal(row.status)) {
      await patchAttempt(ctx, row, { status, error });
    }
    return null;
  },
});

/** Records a failed call on an open attempt without changing its status. */
export const setAttemptError = internalMutation({
  args: {
    attemptId: v.id("harnessLoginAttempts"),
    error: attemptErrorValidator,
  },
  returns: v.null(),
  handler: async (ctx, { attemptId, error }) => {
    const row = await ctx.db.get("harnessLoginAttempts", attemptId);
    if (row && !isTerminal(row.status)) {
      await patchAttempt(ctx, row, { error });
    }
    return null;
  },
});

/** Backstop deadline: expires an attempt the Worker never finished. */
export const expireAttempt = internalMutation({
  args: { attemptId: v.id("harnessLoginAttempts") },
  returns: v.null(),
  handler: async (ctx, { attemptId }) => {
    const row = await ctx.db.get("harnessLoginAttempts", attemptId);
    if (!row || isTerminal(row.status)) {
      return null;
    }
    const deadline = row.expiresAt + EXPIRY_GRACE_MS;
    if (Date.now() < deadline) {
      // The Worker extended the deadline; check again then.
      await ctx.scheduler.runAt(deadline, internal.harnesses.expireAttempt, {
        attemptId,
      });
      return null;
    }
    await patchAttempt(ctx, row, {
      status: "expired",
      error: {
        code: "timeout",
        message: "Sign-in took too long. Start again.",
      },
    });
    return null;
  },
});

export const deleteAttempt = internalMutation({
  args: { attemptId: v.id("harnessLoginAttempts") },
  returns: v.null(),
  handler: async (ctx, { attemptId }) => {
    if (await ctx.db.get("harnessLoginAttempts", attemptId)) {
      await ctx.db.delete("harnessLoginAttempts", attemptId);
    }
    return null;
  },
});

/** A token the Worker validated and stored: (re)connects the row. */
export const recordTokenConnect = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    harnessId: harnessIdValidator,
    health: connectionHealthValidator,
    account: v.optional(accountValidator),
  },
  returns: v.null(),
  handler: async (ctx, { health, account, ...key }) => {
    const now = Date.now();
    await upsertConnection(ctx, key, {
      status: "connected",
      accountEmail: account?.email,
      accountLabel: account?.label,
      plan: account?.plan,
      connectedAt: now,
      lastCheckedAt: now,
      health,
      // A pasted Claude token is a setup-token: turns only.
      ...(key.harnessId === "claude-code"
        ? { credentialKind: "legacy" as const, needsReconnect: undefined }
        : {}),
    });
    return null;
  },
});

/** Stores a Remote Control login check / sign-out (metadata only). */
export const recordRemoteControlLogin = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    connected: v.boolean(),
    account: v.optional(accountValidator),
  },
  returns: v.null(),
  handler: async (ctx, { connected, account, ...key }) => {
    if (connected) {
      await recordRemoteControlConnected(ctx, key, account);
      return null;
    }
    const existing = await findRemoteControlLogin(ctx, key);
    if (existing && existing.status !== "disconnected") {
      await ctx.db.patch("remoteControlLogins", existing._id, {
        status: "disconnected",
        updatedAt: Date.now(),
      });
    }
    return null;
  },
});

export const recordDisconnect = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    harnessId: harnessIdValidator,
  },
  returns: v.null(),
  handler: async (ctx, key) => {
    const existing = await findConnection(ctx, key);
    if (existing) {
      await ctx.db.patch("harnessConnections", existing._id, {
        status: "disconnected",
        lastCheckedAt: Date.now(),
      });
    }
    return null;
  },
});

/** Stores a `/connection/status` result on the connection row. */
export const recordCheck = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    harnessId: harnessIdValidator,
    connected: v.boolean(),
    /** With `connected`: "degraded" only records an inconclusive check. */
    health: v.optional(connectionHealthValidator),
    account: v.optional(accountValidator),
    /** Claude: the kind of login the runtime holds. */
    kind: v.optional(v.union(v.literal("full"), v.literal("legacy"))),
    /** Claude: the runtime found the login dead. */
    needsReconnect: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { connected, health, account, kind, needsReconnect, ...key }
  ) => {
    const existing = await findConnection(ctx, key);
    const write = checkWrite(existing, { connected, health, account });
    const lastCheckedAt = Date.now();
    const claude =
      key.harnessId === "claude-code" && connected && kind
        ? { credentialKind: kind, needsReconnect: needsReconnect || undefined }
        : {};
    if (write.kind === "upsert") {
      await upsertConnection(ctx, key, {
        ...write.fields,
        ...claude,
        lastCheckedAt,
      });
    } else if (write.kind === "patch" && existing) {
      await ctx.db.patch("harnessConnections", existing._id, {
        ...write.fields,
        ...claude,
        lastCheckedAt,
      });
    }
    return null;
  },
});
