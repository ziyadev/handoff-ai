import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { recordAudit } from "./auditLog";
import { isDesktop, isRunnableHarnessId } from "./harnessFallback";
import { harnessLabel, isHarnessModel } from "./harnessModels";
import type { AttemptStatus, HarnessId } from "./harnessProtocol";
import {
  accountValidator,
  attemptErrorValidator,
  checkWrite,
  connectionHealthValidator,
  connectionsToRefresh,
  harnessIdValidator,
  healthOfTest,
  LIVE_HARNESS_IDS,
  liveHarnessIdValidator,
  loginModeValidator,
  sanitizeClaudeCode,
  sanitizeToken,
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
// parked): ONE connection per workspace and harness, used by every worker
// run in the workspace (runAs.ts). Convex keeps a metadata row with
// `userId: "workspace"` (WORKSPACE_RUN_AS), `scope: "workspace"` and
// `addedByUserId` (who connected it); the credential itself is encrypted in
// the runtime Worker's vault under the identity `${orgId}:workspace`. A
// pasted token passes through `connectWithToken` on its way to the Worker
// but is never stored, logged or returned.
//
// Everyone in the workspace sees the status (`connections`,
// `claudeConnection`); only members with `harness:manage` connect, replace
// (a second connect simply overwrites), test, disconnect or set the default
// model, and each change is audit-logged. Claude can also be signed in
// in-app: `startLogin` runs the full `claude auth login --claudeai` in a
// Worker container for the workspace identity; the attempt row belongs to
// the member who started it (`loginAttempt` / `submitClaudeCode` /
// `cancelLogin`), and the Worker reports progress to POST /harness/callback
// (harnessCallback.ts) with `userId: "workspace"`, which lands in
// `applyAttempt`. Subscriptions only: Anthropic API keys are refused.

const MAX_CONNECTIONS = 20;
const MAX_OPEN_ATTEMPTS = 50;
/** Provisional deadline until the Worker reports its own `expiresAt`. */
const ATTEMPT_TTL_MS = 16 * 60_000;
/** Let the Worker report `expired` itself before Convex gives up. */
const EXPIRY_GRACE_MS = 60_000;
/** Keep finished attempts this long (the web may still be watching), then delete. */
const ATTEMPT_RETENTION_MS = 60 * 60_000;

const HARNESS_MANAGE: PermissionMap = { harness: ["manage"] };
const CONNECTION_TOOL = "harnesses_connection";

const harnessError = (code: string, message: string) =>
  new ConvexError({ code, message });

const toConvexError = (error: unknown) => {
  const { code, message } = attemptErrorOf(error);
  const failure = harnessError(code, message);
  failure.cause = error;
  return failure;
};

const isTerminal = (status: AttemptStatus) => TERMINAL_STATUSES.has(status);

/** The runtime identity every workspace connection lives under. */
const workspaceIdentity = (organizationId: string): WorkerIdentity => ({
  organizationId,
  userId: WORKSPACE_RUN_AS,
});

/** The workspace's row for a harness (null when there is none). */
export const findWorkspaceConnection = async (
  ctx: QueryCtx | MutationCtx,
  key: { harnessId: HarnessId; organizationId: string }
): Promise<Doc<"harnessConnections"> | null> =>
  await ctx.db
    .query("harnessConnections")
    .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
      q
        .eq("organizationId", key.organizationId)
        .eq("userId", WORKSPACE_RUN_AS)
        .eq("harnessId", key.harnessId)
    )
    .first();

type ConnectionFields = Partial<
  Pick<
    Doc<"harnessConnections">,
    | "accountEmail"
    | "accountLabel"
    | "addedByUserId"
    | "connectedAt"
    | "credentialKind"
    | "defaultModelId"
    | "health"
    | "lastCheckedAt"
    | "needsReconnect"
    | "plan"
    | "preferred"
    | "source"
    | "status"
  >
>;

/** Creates or patches the workspace row (always `scope: "workspace"`). */
const upsertWorkspaceConnection = async (
  ctx: MutationCtx,
  key: { harnessId: HarnessId; organizationId: string },
  fields: ConnectionFields
) => {
  const existing = await findWorkspaceConnection(ctx, key);
  if (existing) {
    await ctx.db.patch("harnessConnections", existing._id, {
      ...fields,
      scope: "workspace",
    });
    return;
  }
  const now = Date.now();
  await ctx.db.insert("harnessConnections", {
    ...key,
    userId: WORKSPACE_RUN_AS,
    status: "connected",
    connectedAt: now,
    lastCheckedAt: now,
    health: "ok",
    ...fields,
    scope: "workspace",
  });
};

const connectionTarget = (harnessId: HarnessId) => ({
  kind: "harness",
  ref: harnessId,
  label: `${harnessLabel(harnessId)} connection`,
});

const accountOfRow = (
  row: Pick<Doc<"harnessConnections">, "accountEmail" | "accountLabel" | "plan">
) => ({
  ...(row.accountEmail ? { accountEmail: row.accountEmail } : {}),
  ...(row.accountLabel ? { accountLabel: row.accountLabel } : {}),
  ...(row.plan ? { plan: row.plan } : {}),
});

/**
 * A new login or token became the workspace connection (connected, or
 * replacing another member's): the row now says who connected it, and the
 * change is audit-logged with the account it replaced.
 */
const recordConnected = async (
  ctx: MutationCtx,
  input: {
    actorUserId: string;
    fields: ConnectionFields;
    harnessId: HarnessId;
    organizationId: string;
    via: "sign-in" | "token";
  }
) => {
  const { actorUserId, fields, harnessId, organizationId } = input;
  const key = { organizationId, harnessId };
  const existing = await findWorkspaceConnection(ctx, key);
  const replaced = existing?.status === "connected";
  // A new login replaces the old account details entirely.
  await upsertWorkspaceConnection(ctx, key, {
    accountEmail: undefined,
    accountLabel: undefined,
    plan: undefined,
    needsReconnect: undefined,
    preferred: undefined,
    ...fields,
    addedByUserId: actorUserId,
  });
  await recordAudit(ctx, {
    organizationId,
    tool: CONNECTION_TOOL,
    actor: { kind: "user", userId: actorUserId },
    target: connectionTarget(harnessId),
    summary: `${replaced ? "Replaced" : "Connected"} the workspace's ${harnessLabel(harnessId)} connection (${input.via})`,
    ...(existing && replaced
      ? {
          before: {
            ...accountOfRow(existing),
            ...(existing.addedByUserId
              ? { addedByUserId: existing.addedByUserId }
              : {}),
          },
        }
      : {}),
    after: {
      ...(fields.accountEmail ? { accountEmail: fields.accountEmail } : {}),
      ...(fields.accountLabel ? { accountLabel: fields.accountLabel } : {}),
      ...(fields.plan ? { plan: fields.plan } : {}),
      addedByUserId: actorUserId,
    },
    outcome: "ok",
  });
};

// ---- Claude connection view ----------------------------------------------------------

/** The workspace's Claude connection, as the UI and Remote Control see it. */
export const claudeConnectionView = v.object({
  connected: v.boolean(),
  /** `full` = claude.ai login; `legacy` = a setup-token. */
  kind: v.union(v.literal("full"), v.literal("legacy"), v.null()),
  subscriptionType: v.optional(v.string()),
  /** The login is dead (refresh failed / rotated away): sign in again. */
  needsReconnect: v.boolean(),
  /** Setup-token: sign in once more to enable Continue in Claude. */
  needsUpgrade: v.boolean(),
  /** Continue in Claude can start under this login. */
  remoteControlReady: v.boolean(),
  /**
   * The viewer is the member who connected it (only they may Continue in
   * Claude: the session opens in their claude.ai account).
   */
  connectedByViewer: v.boolean(),
});
export type ClaudeConnection = typeof claudeConnectionView.type;

const NOT_CONNECTED: ClaudeConnection = {
  connected: false,
  kind: null,
  needsReconnect: false,
  needsUpgrade: false,
  remoteControlReady: false,
  connectedByViewer: false,
};

/** The workspace's `claude-code` row as a status (`viewerId`: connectedByViewer). */
export const claudeConnectionOf = async (
  ctx: QueryCtx | MutationCtx,
  key: { organizationId: string; viewerId?: string }
): Promise<ClaudeConnection> => {
  const row = await findWorkspaceConnection(ctx, {
    organizationId: key.organizationId,
    harnessId: "claude-code",
  });
  if (row?.status !== "connected") {
    return NOT_CONNECTED;
  }
  const kind = row.credentialKind ?? "legacy";
  const needsReconnect = row.needsReconnect === true;
  return {
    connected: true,
    kind,
    ...(row.plan ? { subscriptionType: row.plan } : {}),
    needsReconnect,
    needsUpgrade: kind === "legacy",
    // A login found on the user's computer is never handed to a sandbox.
    remoteControlReady:
      kind === "full" && !needsReconnect && row.source !== "host",
    connectedByViewer:
      key.viewerId !== undefined && row.addedByUserId === key.viewerId,
  };
};

/**
 * Whether the workspace's Claude login can run Remote Control
 * (sessions.ts): a full login that isn't dead.
 */
export const hasRemoteControlLogin = async (
  ctx: QueryCtx | MutationCtx,
  key: { organizationId: string }
): Promise<boolean> => (await claudeConnectionOf(ctx, key)).remoteControlReady;

/** The workspace's Claude login may be dead (rotated and lost): ask for a new sign-in. */
export const markRemoteControlReconnect = async (
  ctx: MutationCtx,
  key: { organizationId: string }
) => {
  const row = await findWorkspaceConnection(ctx, {
    organizationId: key.organizationId,
    harnessId: "claude-code",
  });
  if (row?.status === "connected" && row.needsReconnect !== true) {
    await ctx.db.patch("harnessConnections", row._id, {
      needsReconnect: true,
    });
  }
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

/** The signed-in active member (any role). */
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

/** The signed-in member, who must hold `harness:manage` (else throws). */
const requireManager = async (ctx: ActionCtx): Promise<Viewer> =>
  await ctx.runMutation(internal.harnesses.requireHarnessManager, {});

/** The desktop app has nothing to connect: it uses the computer's logins. */
const HOST_LOGIN_MESSAGE =
  "The Handoff desktop app uses the logins on this computer. Sign in once in a terminal (`claude`, `codex login`, `gh auth login`, `agy login` or `gemini`), then press Refresh.";

const refuseOnDesktop = () => {
  if (isDesktop()) {
    throw harnessError("host_login", HOST_LOGIN_MESSAGE);
  }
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

/** Records a Worker `Attempt` (it always reports the workspace identity). */
const applyFromWorker = async (
  ctx: ActionCtx,
  organizationId: string,
  attempt: Awaited<ReturnType<typeof startLoginRequest>>
) => {
  const { attemptId, ...fields } = attempt;
  await ctx.runMutation(internal.harnesses.applyAttempt, {
    attemptId,
    userId: WORKSPACE_RUN_AS,
    organizationId,
    ...fields,
  });
};

// ---- Public -------------------------------------------------------------------

const connectionView = v.object({
  ...schema.doc("harnessConnections").fields,
  /** Who connected (or last replaced) it; null when unknown. */
  connectedBy: v.union(
    v.null(),
    v.object({ userId: v.string(), name: v.string() })
  ),
});

/**
 * The active workspace's harness connections (one per harness, shared by
 * every run), each with who connected it. Any member may read them.
 */
export const connections = query({
  args: {},
  returns: v.array(connectionView),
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
    if (rows.length === 0) {
      return [];
    }
    const members = await ctx.runQuery(
      components.betterAuth.workspace.listMembers,
      { organizationId }
    );
    const names = new Map(
      members.map((member) => [member.userId, member.name])
    );
    return rows.map((row) => ({
      ...row,
      connectedBy: row.addedByUserId
        ? {
            userId: row.addedByUserId,
            name: names.get(row.addedByUserId) ?? "A former member",
          }
        : null,
    }));
  },
});

/** Sets the workspace's default model on a connected harness (`harness:manage`). */
export const setDefaultModel = mutation({
  args: { harnessId: harnessIdValidator, modelId: v.string() },
  returns: v.null(),
  handler: async (ctx, { harnessId, modelId }) => {
    const current = await requirePermission(ctx, HARNESS_MANAGE);
    if (!isHarnessModel(harnessId, modelId)) {
      throw new ConvexError("That model isn't available on this harness.");
    }
    const organizationId = current.access.organization.id;
    const row = await findWorkspaceConnection(ctx, {
      harnessId,
      organizationId,
    });
    if (!row || row.status === "disconnected") {
      throw new ConvexError("Connect this harness first.");
    }
    if (row.defaultModelId === modelId) {
      return null;
    }
    await ctx.db.patch("harnessConnections", row._id, {
      defaultModelId: modelId,
    });
    await recordAudit(ctx, {
      organizationId,
      tool: CONNECTION_TOOL,
      actor: { kind: "user", userId: current.userId },
      target: connectionTarget(harnessId),
      summary: `Set the ${harnessLabel(harnessId)} default model to ${modelId}`,
      ...(row.defaultModelId
        ? { before: { defaultModelId: row.defaultModelId } }
        : {}),
      after: { defaultModelId: modelId },
      outcome: "ok",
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
 * Starts the in-app Claude sign-in for the workspace (`harness:manage`):
 * the full claude.ai login in a Worker container, stored under the
 * workspace identity. Returns its attempt id; watch it with `loginAttempt`,
 * send the code with `submitClaudeCode`. Worker failures (e.g. `busy`: an
 * admin is already signing in) land on the attempt as `status: "error"`
 * rather than being thrown.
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
    refuseOnDesktop();
    const manager = await requireManager(ctx);
    requireWorker();
    await enforceLimit(ctx, "harnessLoginStart", manager);
    const identity = workspaceIdentity(manager.organizationId);
    const created: {
      attemptId: Id<"harnessLoginAttempts">;
      superseded: Id<"harnessLoginAttempts">[];
    } = await ctx.runMutation(internal.harnesses.createAttempt, {
      organizationId: manager.organizationId,
      userId: manager.userId,
      harnessId,
      mode: fullLogin,
    });
    // Free the Worker's per-vault lock held by logins this one replaces.
    await Promise.all(
      created.superseded.map((id) =>
        cancelLoginRequest(identity, id).catch(() => null)
      )
    );
    try {
      const attempt = await startLoginRequest(
        identity,
        harnessId,
        created.attemptId,
        fullLogin
      );
      await applyFromWorker(ctx, manager.organizationId, attempt);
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
    const manager = await requireManager(ctx);
    const attempt = await requireOwnAttempt(ctx, manager, attemptId);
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
    await enforceLimit(ctx, "harnessCodeSubmit", manager);
    try {
      const updated = await submitCodeRequest(
        workspaceIdentity(manager.organizationId),
        attemptId,
        cleaned.code
      );
      await applyFromWorker(ctx, manager.organizationId, updated);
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

/** Cancels the viewer's own sign-in (no permission needed beyond owning it). */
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
        viewer.organizationId,
        await cancelLoginRequest(
          workspaceIdentity(viewer.organizationId),
          attemptId
        )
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
 * Connects (or replaces) the workspace's harness with a pasted token
 * (`harness:manage`): Claude `setup-token` output, a fine-grained GitHub
 * PAT, a Cursor API key. The Worker validates it with a real prompt and
 * stores it encrypted for the workspace only if that works. A rejected
 * token is a result (`connected: false` + the test's error), not a throw.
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
    refuseOnDesktop();
    const cleaned = sanitizeToken(harnessId, token);
    if (!cleaned.ok) {
      throw harnessError(cleaned.error.code, cleaned.error.message);
    }
    const manager = await requireManager(ctx);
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
      await ctx.runMutation(internal.harnesses.recordTokenConnect, {
        organizationId: manager.organizationId,
        actorUserId: manager.userId,
        harnessId,
        health: healthOfTest(result.test).health,
        account: result.account,
      });
    }
    return result;
  },
});

/**
 * Disconnects the workspace's harness (`harness:manage`): the runtime
 * deletes the stored credential and the row reads `disconnected`. Runs then
 * block until someone connects it again. For Claude, every live Remote
 * Control in the workspace ends too (it runs under that login).
 */
export const disconnect = action({
  args: { harnessId: liveHarnessIdValidator },
  returns: v.null(),
  handler: async (ctx, { harnessId }) => {
    refuseOnDesktop();
    const manager = await requireManager(ctx);
    requireWorker();
    if (harnessId === "claude-code") {
      await ctx.runMutation(internal.sessions.stopRemoteControlsOf, {
        organizationId: manager.organizationId,
      });
    }
    try {
      await disconnectRequest(
        workspaceIdentity(manager.organizationId),
        harnessId
      );
    } catch (error) {
      throw toConvexError(error);
    }
    await ctx.runMutation(internal.harnesses.recordDisconnect, {
      organizationId: manager.organizationId,
      actorUserId: manager.userId,
      harnessId,
    });
    return null;
  },
});

/**
 * Sends a tiny real prompt ("Reply with exactly: HANDOFF_OK") through the
 * workspace's login in the runtime Worker (`harness:manage`) and records the
 * outcome as the connection's health. A failed prompt is a result
 * (`ok: false` + `error`), not a throw; only an unreachable/misbehaving
 * Worker throws.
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
    const manager = await requireManager(ctx);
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
    await ctx.runMutation(internal.harnesses.recordCheck, {
      organizationId: manager.organizationId,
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
 * Whether the workspace's Claude login can run Remote Control ("Continue
 * in Claude"), metadata only. Kept for older clients; `claudeConnection`
 * has the same and more.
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
 * The workspace's Claude connection (Settings > Harnesses, the sidebar
 * badge and Continue in Claude): `kind`, plan, `needsReconnect`,
 * `needsUpgrade` (a setup-token: sign in once more with `startLogin`),
 * `remoteControlReady`, and whether the viewer connected it.
 */
export const claudeConnection = query({
  args: {},
  returns: claudeConnectionView,
  handler: async (ctx): Promise<ClaudeConnection> => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return NOT_CONNECTED;
    }
    return await claudeConnectionOf(ctx, {
      organizationId: current.access.organization.id,
      viewerId: current.userId,
    });
  },
});

/** Re-check at most this often per connection (each check may boot a container). */
const REFRESH_MIN_AGE_MS = 60_000;

/**
 * The harnesses to re-check: rows not checked lately, and on the desktop
 * app every runnable harness without a row (a login the user just made in a
 * terminal shows up). `force` (desktop only, the Refresh button) skips the
 * throttle: the check reads local files, nothing boots.
 */
const harnessesToRefresh = (
  rows: readonly Doc<"harnessConnections">[],
  force: boolean
): HarnessId[] => {
  const now = Date.now();
  if (!isDesktop()) {
    return connectionsToRefresh(rows, now, REFRESH_MIN_AGE_MS)
      .map((row) => row.harnessId)
      .filter(isRunnableHarnessId);
  }
  const lastChecked = new Map<string, number>(
    rows.map((row) => [row.harnessId, row.lastCheckedAt])
  );
  return LIVE_HARNESS_IDS.filter((id) => {
    const checkedAt = lastChecked.get(id);
    return (
      force || checkedAt === undefined || now - checkedAt >= REFRESH_MIN_AGE_MS
    );
  });
};

/**
 * Re-checks every runnable harness against the logins on the user's
 * computer (desktop app): before a run is blocked for want of a connection
 * (threadRuns.startSessionRun) and from the Refresh button.
 */
export const refreshHostLogins = async (
  ctx: ActionCtx,
  organizationId: string
): Promise<void> => {
  if (!(isDesktop() && workerConfigured())) {
    return;
  }
  await Promise.all(
    LIVE_HARNESS_IDS.map((harnessId) =>
      checkStatus(ctx, organizationId, harnessId)
    )
  );
};

/**
 * Reconciles the workspace's connection rows with the Worker
 * (`/connection/status`), so a login the runtime lost shows up as
 * "Authorization expired" instead of "Connected". Any member may trigger it
 * (the web calls it when the app opens and on the harnesses page). On the
 * desktop app it also picks up logins made on the computer since (rows for
 * harnesses that had none); `force` there re-checks everything now.
 * Unreachable Worker = nothing changes.
 */
export const refreshConnections = action({
  args: { force: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { force }) => {
    const viewer = await requireViewer(ctx);
    if (!workerConfigured()) {
      return null;
    }
    const rows: Doc<"harnessConnections">[] = await ctx.runQuery(
      internal.harnesses.workspaceConnections,
      { organizationId: viewer.organizationId }
    );
    await Promise.all(
      harnessesToRefresh(rows, force === true).map((harnessId) =>
        checkStatus(ctx, viewer.organizationId, harnessId)
      )
    );
    return null;
  },
});

/** One `/connection/status` check of the workspace row (no prompt, no throw). */
const checkStatus = async (
  ctx: ActionCtx,
  organizationId: string,
  harnessId: HarnessId
) => {
  let status: Awaited<ReturnType<typeof connectionStatusRequest>>;
  try {
    status = await connectionStatusRequest(
      workspaceIdentity(organizationId),
      harnessId
    );
  } catch {
    return; // Inconclusive: keep the row as it is.
  }
  await ctx.runMutation(internal.harnesses.recordCheck, {
    organizationId,
    harnessId,
    connected: status.connected,
    account: status.account,
    ...(status.expired ? { expired: true } : {}),
    ...(status.kind ? { kind: status.kind } : {}),
    ...(status.needsReconnect ? { needsReconnect: true } : {}),
    ...(status.source ? { source: status.source } : {}),
  });
};

/**
 * A run failed on a rejected login (sessions.failSession, `needs_reconnect`):
 * asks the runtime for the authoritative status of the workspace connection
 * (no container, no prompt) so Settings and the sidebar badge show it.
 */
export const checkWorkspaceConnection = internalAction({
  args: { organizationId: v.string(), harnessId: harnessIdValidator },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId }) => {
    if (workerConfigured()) {
      await checkStatus(ctx, organizationId, harnessId);
    }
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

/** The caller holds `harness:manage` in the active workspace (else throws). */
export const requireHarnessManager = internalMutation({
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

export const workspaceConnections = internalQuery({
  args: { organizationId: v.string() },
  returns: v.array(schema.doc("harnessConnections")),
  handler: async (ctx, { organizationId }) =>
    await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", WORKSPACE_RUN_AS)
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
 * New attempt row (its id is the Worker's attemptId), owned by the member
 * who started it. Any still-open attempt of the same kind for the workspace
 * and harness (by anyone: they share one vault) is cancelled; their ids are
 * returned so the action can release them in the Worker too.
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
        q.eq("organizationId", key.organizationId)
      )
      .order("desc")
      .take(MAX_OPEN_ATTEMPTS);
    const superseded = open.filter(
      (row) =>
        row.harnessId === key.harnessId &&
        !isTerminal(row.status) &&
        row.mode === key.mode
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
 * Worker runs every sign-in for the workspace identity, so `userId` must be
 * WORKSPACE_RUN_AS and the attempt must belong to that workspace (a callback
 * for a member identity, e.g. a sign-in started before the workspace
 * connection, is ignored). Terminal attempts never change, and a late
 * `starting` never overwrites progress. On `connected` the workspace row is
 * upserted with the attempt's member as `addedByUserId`.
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
      args.userId !== WORKSPACE_RUN_AS ||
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
    if (args.status !== "connected") {
      return "ok";
    }
    const now = Date.now();
    const fullLogin = row.mode === "remote-control";
    await recordConnected(ctx, {
      organizationId: row.organizationId,
      harnessId: row.harnessId,
      actorUserId: row.userId,
      via: "sign-in",
      fields: {
        status: "connected",
        ...(fullLogin
          ? { credentialKind: "full" as const }
          : {
              accountEmail: args.account?.email,
              accountLabel: args.account?.label,
            }),
        plan: args.account?.plan,
        connectedAt: now,
        lastCheckedAt: now,
        health: "ok",
      },
    });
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

/** A token the Worker validated and stored: (re)connects the workspace row. */
export const recordTokenConnect = internalMutation({
  args: {
    organizationId: v.string(),
    actorUserId: v.string(),
    harnessId: harnessIdValidator,
    health: connectionHealthValidator,
    account: v.optional(accountValidator),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { organizationId, actorUserId, harnessId, health, account }
  ) => {
    const now = Date.now();
    await recordConnected(ctx, {
      organizationId,
      harnessId,
      actorUserId,
      via: "token",
      fields: {
        status: "connected",
        accountEmail: account?.email,
        accountLabel: account?.label,
        plan: account?.plan,
        connectedAt: now,
        lastCheckedAt: now,
        health,
        // A pasted Claude token is a setup-token: turns only.
        ...(harnessId === "claude-code"
          ? { credentialKind: "legacy" as const }
          : {}),
      },
    });
    return null;
  },
});

/**
 * The workspace connection was deleted in the runtime: the row reads
 * `disconnected` (audited with the actor when a person did it).
 */
export const recordDisconnect = internalMutation({
  args: {
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    actorUserId: v.optional(v.string()),
    /** Audit summary override (e.g. the connector left the workspace). */
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId, actorUserId, reason }) => {
    const existing = await findWorkspaceConnection(ctx, {
      organizationId,
      harnessId,
    });
    if (!existing) {
      return null;
    }
    await ctx.db.patch("harnessConnections", existing._id, {
      status: "disconnected",
      needsReconnect: undefined,
      lastCheckedAt: Date.now(),
    });
    if (actorUserId) {
      await recordAudit(ctx, {
        organizationId,
        tool: CONNECTION_TOOL,
        actor: { kind: "user", userId: actorUserId },
        target: connectionTarget(harnessId),
        summary:
          reason ??
          `Disconnected the workspace's ${harnessLabel(harnessId)} connection`,
        before: {
          ...accountOfRow(existing),
          ...(existing.addedByUserId
            ? { addedByUserId: existing.addedByUserId }
            : {}),
        },
        outcome: "ok",
      });
    }
    return null;
  },
});

/** Stores a `/connection/status` or test result on the workspace row. */
/** A check that changes nothing rewrites the row at most this often. */
const CHECK_TOUCH_MS = 30_000;

/** Whether `row` already holds every field of `fields` (undefined = absent). */
const sameFields = (
  row: Record<string, unknown>,
  fields: Record<string, unknown>
): boolean =>
  Object.entries(fields).every(([name, value]) => row[name] === value);

export const recordCheck = internalMutation({
  args: {
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    connected: v.boolean(),
    /** With `connected`: "degraded" only records an inconclusive check. */
    health: v.optional(connectionHealthValidator),
    account: v.optional(accountValidator),
    /** Not connected: the sign-in stopped working (sign in again). */
    expired: v.optional(v.boolean()),
    /** Claude: the kind of login the runtime holds. */
    kind: v.optional(v.union(v.literal("full"), v.literal("legacy"))),
    /** Claude: the runtime found the login dead. */
    needsReconnect: v.optional(v.boolean()),
    /** `host`: the login is on the user's computer (desktop app). */
    source: v.optional(v.literal("host")),
  },
  returns: v.null(),
  handler: async (
    ctx,
    {
      connected,
      health,
      account,
      expired,
      kind,
      needsReconnect,
      source,
      ...key
    }
  ) => {
    const existing = await findWorkspaceConnection(ctx, key);
    const write = checkWrite(existing, {
      connected,
      health,
      account,
      ...(expired ? { expired } : {}),
      ...(source ? { source } : {}),
    });
    const lastCheckedAt = Date.now();
    const claude =
      key.harnessId === "claude-code" && connected && kind
        ? { credentialKind: kind, needsReconnect: needsReconnect || undefined }
        : {};
    const unchanged =
      write.kind !== "none" &&
      existing !== null &&
      lastCheckedAt - existing.lastCheckedAt < CHECK_TOUCH_MS &&
      sameFields(existing, {
        ...write.fields,
        ...claude,
        ...(write.kind === "upsert" && source ? { source } : {}),
      });
    if (unchanged) {
      // Many runs starting at once each check the login: the row (read by
      // every run start) is rewritten only when the answer changed.
      return null;
    }
    if (write.kind === "upsert") {
      await upsertWorkspaceConnection(ctx, key, {
        ...write.fields,
        ...claude,
        ...(source ? { source } : {}),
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
