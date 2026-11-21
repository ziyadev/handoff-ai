import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import type { AttemptStatus, HarnessId } from "./harnessProtocol";
import {
  accountValidator,
  attemptErrorValidator,
  checkWrite,
  connectionHealthValidator,
  connectionsToRefresh,
  harnessIdValidator,
  healthOfTest,
  liveHarnessIdValidator,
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
import { rateLimiter } from "./ratelimits";
import schema from "./schema";
import { resolveActive } from "./workspaces";

// Coding harness connections (Claude, GitHub Copilot, Cursor; Codex is
// parked), see docs/harness-auth-plan.md "Interfaces". Each harness is connected once
// with a single static token that the runtime Worker stores encrypted and
// injects into every task container. Convex keeps metadata only (status,
// account email/label/plan, health): a pasted token passes through
// `connectWithToken` on its way to the Worker but is never stored, logged or
// returned. Claude can also get its token in-app (`startLogin` runs
// `claude setup-token` in a Worker container; the Worker reports progress to
// POST /harness/callback (harnessCallback.ts), which lands in `applyAttempt`).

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
      | "health"
      | "lastCheckedAt"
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
 * container) and returns its attempt id; watch it with `loginAttempt`.
 * Worker failures (e.g. `busy`) land on the attempt as `status: "error"`
 * rather than being thrown.
 */
export const startLogin = action({
  args: { harnessId: v.literal("claude-code") },
  returns: v.object({ attemptId: v.id("harnessLoginAttempts") }),
  handler: async (ctx, { harnessId }) => {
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
        created.attemptId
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
        });
      })
    );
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
    const superseded = open.filter((row) => !isTerminal(row.status));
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
    });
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
  },
  returns: v.null(),
  handler: async (ctx, { connected, health, account, ...key }) => {
    const existing = await findConnection(ctx, key);
    const write = checkWrite(existing, { connected, health, account });
    const lastCheckedAt = Date.now();
    if (write.kind === "upsert") {
      await upsertConnection(ctx, key, { ...write.fields, lastCheckedAt });
    } else if (write.kind === "patch" && existing) {
      await ctx.db.patch("harnessConnections", existing._id, {
        ...write.fields,
        lastCheckedAt,
      });
    }
    return null;
  },
});
