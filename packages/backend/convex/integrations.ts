import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { AUTH_REQUEST_TTL_MS, beginAuthorization } from "./integrationOAuth";
import {
  authFailureReasonValidator,
  getIntegrationProvider,
  integrationScopeValidator,
} from "./integrationProviders";
import { deleteToolSchemas } from "./mcpToolSchemas";
import { hasCapability } from "./permissions";
import schema from "./schema";
import { requireActive, requirePermission, resolveActive } from "./workspaces";

// Integrations (remote MCP servers) for the web app. Connections are per
// workspace: `workspace` scope is shared with every member and managed by
// members with `integration:manage`; `personal` scope belongs to one member.
// Public functions only ever return the safe connection fields; tokens stay in
// integrationCredentials (see integrationOAuth.ts for the OAuth flow).

const MAX_CONNECTIONS = 100;
const MAX_TOOL_NAMES = 1000;
const MAX_CREDENTIAL_ROWS = 10;
/** Keep finished/expired auth requests this long, then delete them. */
const AUTH_REQUEST_RETENTION_MS = 60 * 60_000;

const MANAGE = { integration: ["manage"] };

const accountValidator = v.object({
  name: v.string(),
  email: v.optional(v.string()),
});

const connectionValidator = v.object({
  id: v.id("integrationConnections"),
  integrationId: v.string(),
  scope: integrationScopeValidator,
  account: accountValidator,
  authKind: v.union(v.literal("oauth"), v.literal("api-key")),
  disabledTools: v.array(v.string()),
  health: v.union(v.literal("healthy"), v.literal("auth-expired")),
  connectedAt: v.number(),
  lastUsedAt: v.optional(v.number()),
  /** From the last tool discovery; absent until the server was checked. */
  toolCount: v.optional(v.number()),
  readOnlyCount: v.optional(v.number()),
  /** Why the last tool discovery failed, if it did. */
  toolsError: v.optional(v.string()),
  /** Display name of the member who connected it. */
  connectedBy: v.string(),
  /** Whether the viewer may change tools or disconnect. */
  canEdit: v.boolean(),
});

const capTools = (tools: readonly string[]) => {
  if (tools.length > MAX_TOOL_NAMES) {
    throw new ConvexError("Too many tools.");
  }
  return [...new Set(tools)];
};

/** A user-facing error (ConvexError survives prod redaction) with the cause. */
const startFailed = (name: string, error: unknown) => {
  const reason = error instanceof Error ? error.message : String(error);
  const failure = new ConvexError(
    `Couldn't start signing in to ${name}: ${reason}`
  );
  failure.cause = error;
  return failure;
};

/** The connection a scope + owner maps to (at most one per integration). */
const findConnection = async (
  ctx: QueryCtx | MutationCtx,
  key: {
    integrationId: string;
    organizationId: string;
    scope: "workspace" | "personal";
    userId: string;
  }
) =>
  key.scope === "workspace"
    ? await ctx.db
        .query("integrationConnections")
        .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
          q
            .eq("organizationId", key.organizationId)
            .eq("scope", "workspace")
            .eq("integrationId", key.integrationId)
        )
        .first()
    : await ctx.db
        .query("integrationConnections")
        .withIndex("by_organizationId_and_ownerUserId_and_integrationId", (q) =>
          q
            .eq("organizationId", key.organizationId)
            .eq("ownerUserId", key.userId)
            .eq("integrationId", key.integrationId)
        )
        .first();

const deleteCredentials = async (
  ctx: MutationCtx,
  connectionId: Id<"integrationConnections">
) => {
  const rows = await ctx.db
    .query("integrationCredentials")
    .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
    .take(MAX_CREDENTIAL_ROWS);
  await Promise.all(
    rows.map((row) => ctx.db.delete("integrationCredentials", row._id))
  );
};

/**
 * A connection the viewer can see (workspace ones in the active workspace,
 * their own personal ones) and whether they may change it; null otherwise.
 */
export const viewConnection = async (
  ctx: QueryCtx | MutationCtx,
  connectionId: Id<"integrationConnections">
) => {
  const current = await resolveActive(ctx);
  const connection = await ctx.db.get("integrationConnections", connectionId);
  if (
    !(current?.access && connection) ||
    connection.organizationId !== current.access.organization.id
  ) {
    return null;
  }
  if (connection.scope === "personal") {
    return connection.ownerUserId === current.userId
      ? { connection, canEdit: true }
      : null;
  }
  return {
    connection,
    canEdit: hasCapability(current.permissions, "integration:manage"),
  };
};

const deleteToolCache = async (
  ctx: MutationCtx,
  connectionId: Id<"integrationConnections">
) => {
  const row = await ctx.db
    .query("integrationToolCache")
    .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
    .first();
  if (row) {
    await ctx.db.delete("integrationToolCache", row._id);
  }
  await deleteToolSchemas(ctx, connectionId);
};

/** Loads a connection the viewer may change, or throws. */
const requireEditable = async (
  ctx: MutationCtx,
  connectionId: Id<"integrationConnections">
): Promise<Doc<"integrationConnections">> => {
  const current = await requireActive(ctx);
  const connection = await ctx.db.get("integrationConnections", connectionId);
  if (
    !connection ||
    connection.organizationId !== current.access.organization.id
  ) {
    throw new ConvexError("Integration not found.");
  }
  if (connection.scope === "personal") {
    if (connection.ownerUserId !== current.userId) {
      throw new ConvexError("Integration not found.");
    }
    return connection;
  }
  await requirePermission(ctx, MANAGE);
  return connection;
};

// ---- Public -------------------------------------------------------------------

/** Workspace connections plus the viewer's personal ones (safe fields only). */
export const list = query({
  args: {},
  returns: v.array(connectionValidator),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return [];
    }
    const organizationId = current.access.organization.id;
    const canManage = hasCapability(current.permissions, "integration:manage");
    const [shared, personal, members] = await Promise.all([
      ctx.db
        .query("integrationConnections")
        .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
          q.eq("organizationId", organizationId).eq("scope", "workspace")
        )
        .take(MAX_CONNECTIONS),
      ctx.db
        .query("integrationConnections")
        .withIndex("by_organizationId_and_ownerUserId_and_integrationId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("ownerUserId", current.userId)
        )
        .take(MAX_CONNECTIONS),
      ctx.runQuery(components.betterAuth.workspace.listMembers, {
        organizationId,
      }),
    ]);
    const names = new Map(
      members.map((member) => [member.userId, member.name])
    );
    return [...shared, ...personal].map((row) => ({
      id: row._id,
      integrationId: row.integrationId,
      scope: row.scope,
      account: row.account,
      authKind: row.authKind,
      disabledTools: row.disabledTools,
      health: row.health,
      connectedAt: row.connectedAt,
      lastUsedAt: row.lastUsedAt,
      toolCount: row.toolCount,
      readOnlyCount: row.readOnlyCount,
      toolsError: row.toolsError,
      connectedBy: names.get(row.connectedBy) ?? "A former member",
      canEdit: row.scope === "personal" || canManage,
    }));
  },
});

/** Progress of one of the viewer's OAuth sign-ins (null if unknown). */
export const authRequest = query({
  args: { requestId: v.id("integrationAuthRequests") },
  returns: v.union(
    v.null(),
    v.object({
      status: v.union(
        v.literal("pending"),
        v.literal("done"),
        v.literal("error")
      ),
      error: v.union(v.string(), v.null()),
      reason: v.union(authFailureReasonValidator, v.null()),
      connectionId: v.union(v.id("integrationConnections"), v.null()),
      expiresAt: v.number(),
    })
  ),
  handler: async (ctx, { requestId }) => {
    const current = await resolveActive(ctx);
    const request = await ctx.db.get("integrationAuthRequests", requestId);
    if (!(current && request) || request.userId !== current.userId) {
      return null;
    }
    return {
      status: request.status,
      error: request.error ?? null,
      reason: request.reason ?? null,
      connectionId: request.connectionId ?? null,
      expiresAt: request.expiresAt,
    };
  },
});

/**
 * Cancels one of the viewer's pending sign-ins (the "Cancel" button). A
 * callback that arrives later is then refused, so nothing gets connected.
 */
export const cancelAuthRequest = mutation({
  args: { requestId: v.id("integrationAuthRequests") },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    const current = await resolveActive(ctx);
    const request = await ctx.db.get("integrationAuthRequests", requestId);
    if (!(current && request) || request.userId !== current.userId) {
      throw new ConvexError("Sign-in not found.");
    }
    if (request.status === "pending") {
      await ctx.db.patch("integrationAuthRequests", requestId, {
        status: "error",
        error: "Sign-in was cancelled. Nothing was connected.",
        reason: "cancelled",
      });
      await dropCustomerSignIn(ctx, request);
    }
    return null;
  },
});

/**
 * Starts an OAuth sign-in: discovery, client registration (cached), PKCE.
 * Open the returned `url` in a popup and watch `authRequest(requestId)`; the
 * callback (integrationOAuth.ts) stores the connection.
 */
export const startAuthorization = action({
  args: {
    integrationId: v.string(),
    scope: integrationScopeValidator,
    disabledTools: v.array(v.string()),
    /** Turn off every write tool once the server's real list is known. */
    readOnly: v.optional(v.boolean()),
  },
  returns: v.object({
    requestId: v.id("integrationAuthRequests"),
    url: v.string(),
  }),
  handler: async (ctx, args) => {
    const provider = getIntegrationProvider(args.integrationId);
    if (!provider) {
      throw new ConvexError("Unknown integration.");
    }
    const viewer = await ctx.runQuery(internal.integrations.viewerAccess, {});
    if (!viewer) {
      throw new ConvexError("No active workspace.");
    }
    if (args.scope === "workspace" && !viewer.canManage) {
      throw new ConvexError(
        "You don't have permission to share integrations with the workspace."
      );
    }
    let started: Awaited<ReturnType<typeof beginAuthorization>>;
    try {
      started = await beginAuthorization(ctx, provider);
    } catch (error) {
      throw startFailed(provider.name, error);
    }
    const requestId: Id<"integrationAuthRequests"> = await ctx.runMutation(
      internal.integrations.createAuthRequest,
      {
        state: started.state,
        codeVerifierEnc: started.codeVerifierEnc,
        organizationId: viewer.organizationId,
        userId: viewer.userId,
        integrationId: provider.id,
        scope: args.scope,
        disabledTools: capTools(args.disabledTools),
        readOnly: args.readOnly,
        accountName: `${viewer.organizationName} on ${provider.name}`,
        issuer: started.issuer,
        resource: started.resource,
        clientId: started.clientId,
        redirectUri: started.redirectUri,
      }
    );
    return { requestId, url: started.url };
  },
});

export const disconnect = mutation({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    await requireEditable(ctx, connectionId);
    await deleteCredentials(ctx, connectionId);
    await deleteToolCache(ctx, connectionId);
    await ctx.db.delete("integrationConnections", connectionId);
    return null;
  },
});

/**
 * Turns one or many tools of a connection on or off in a single write.
 * Shared by `setToolsEnabled` and the Handoff tools; the caller checked access.
 */
export const setConnectionTools = async (
  ctx: MutationCtx,
  connection: Doc<"integrationConnections">,
  tools: readonly string[],
  enabled: boolean
): Promise<void> => {
  const changed = new Set(capTools(tools));
  const others = connection.disabledTools.filter((name) => !changed.has(name));
  await ctx.db.patch("integrationConnections", connection._id, {
    disabledTools: capTools(enabled ? others : [...others, ...changed]),
  });
};

/** Turns one or many tools on or off in a single write. */
export const setToolsEnabled = mutation({
  args: {
    connectionId: v.id("integrationConnections"),
    tools: v.array(v.string()),
    enabled: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { connectionId, tools, enabled }) => {
    const connection = await requireEditable(ctx, connectionId);
    await setConnectionTools(ctx, connection, tools, enabled);
    return null;
  },
});

// ---- Internal -------------------------------------------------------------------

/** A customer inbox sign-in that ended without connecting: its pending row goes. */
const dropCustomerSignIn = async (
  ctx: MutationCtx,
  request: Doc<"integrationAuthRequests">
): Promise<void> => {
  if (request.customerConnectionId) {
    await ctx.scheduler.runAfter(0, internal.customerInbox.dropConnecting, {
      connectionId: request.customerConnectionId,
    });
  }
};

/** A customer inbox sign-in finished (customerInboxSync.finishGmailSignIn). */
export const finishCustomerAuthRequest = internalMutation({
  args: { requestId: v.id("integrationAuthRequests") },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get("integrationAuthRequests", requestId);
    if (request?.status === "pending") {
      await ctx.db.patch("integrationAuthRequests", requestId, {
        status: "done",
      });
    }
    return null;
  },
});

export const viewerAccess = internalQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      userId: v.string(),
      organizationId: v.string(),
      organizationName: v.string(),
      canManage: v.boolean(),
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
      organizationName: current.access.organization.name,
      canManage: hasCapability(current.permissions, "integration:manage"),
    };
  },
});

export const getOAuthClient = internalQuery({
  args: { issuer: v.string(), redirectUri: v.string() },
  returns: v.union(v.null(), schema.doc("integrationOAuthClients")),
  handler: async (ctx, { issuer, redirectUri }) =>
    await ctx.db
      .query("integrationOAuthClients")
      .withIndex("by_issuer_and_redirectUri", (q) =>
        q.eq("issuer", issuer).eq("redirectUri", redirectUri)
      )
      .first(),
});

export const saveOAuthClient = internalMutation({
  args: {
    issuer: v.string(),
    redirectUri: v.string(),
    clientId: v.string(),
    clientSecretEnc: v.optional(v.string()),
    clientSecretExpiresAt: v.optional(v.number()),
    tokenEndpointAuthMethod: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("integrationOAuthClients")
      .withIndex("by_issuer_and_redirectUri", (q) =>
        q.eq("issuer", args.issuer).eq("redirectUri", args.redirectUri)
      )
      .first();
    const fields = { ...args, registeredAt: Date.now() };
    if (existing) {
      await ctx.db.replace("integrationOAuthClients", existing._id, fields);
    } else {
      await ctx.db.insert("integrationOAuthClients", fields);
    }
    return null;
  },
});

export const createAuthRequest = internalMutation({
  args: {
    state: v.string(),
    codeVerifierEnc: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    integrationId: v.string(),
    scope: integrationScopeValidator,
    disabledTools: v.array(v.string()),
    accountName: v.string(),
    readOnly: v.optional(v.boolean()),
    issuer: v.string(),
    resource: v.optional(v.string()),
    clientId: v.string(),
    redirectUri: v.string(),
    /** A customer inbox sign-in (Gmail): the connection it finishes. */
    customerConnectionId: v.optional(v.id("customerConnections")),
  },
  returns: v.id("integrationAuthRequests"),
  handler: async (ctx, args) => {
    const expiresAt = Date.now() + AUTH_REQUEST_TTL_MS;
    const requestId = await ctx.db.insert("integrationAuthRequests", {
      ...args,
      status: "pending",
      expiresAt,
    });
    await ctx.scheduler.runAt(
      expiresAt,
      internal.integrations.expireAuthRequest,
      { requestId }
    );
    return requestId;
  },
});

export const getAuthRequestByState = internalQuery({
  args: { state: v.string() },
  returns: v.union(v.null(), schema.doc("integrationAuthRequests")),
  handler: async (ctx, { state }) =>
    await ctx.db
      .query("integrationAuthRequests")
      .withIndex("by_state", (q) => q.eq("state", state))
      .unique(),
});

export const failAuthRequest = internalMutation({
  args: {
    requestId: v.id("integrationAuthRequests"),
    error: v.string(),
    reason: authFailureReasonValidator,
  },
  returns: v.null(),
  handler: async (ctx, { requestId, error, reason }) => {
    const request = await ctx.db.get("integrationAuthRequests", requestId);
    if (request?.status === "pending") {
      await ctx.db.patch("integrationAuthRequests", requestId, {
        status: "error",
        error,
        reason,
      });
      await dropCustomerSignIn(ctx, request);
    }
    return null;
  },
});

/** At the deadline: time out a pending sign-in, then delete the row later. */
export const expireAuthRequest = internalMutation({
  args: { requestId: v.id("integrationAuthRequests") },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get("integrationAuthRequests", requestId);
    if (!request) {
      return null;
    }
    if (request.status === "pending") {
      await ctx.db.patch("integrationAuthRequests", requestId, {
        status: "error",
        error: "Sign-in took too long. Start again.",
        reason: "expired",
      });
      await dropCustomerSignIn(ctx, request);
    }
    await ctx.scheduler.runAfter(
      AUTH_REQUEST_RETENTION_MS,
      internal.integrations.deleteAuthRequest,
      { requestId }
    );
    return null;
  },
});

export const deleteAuthRequest = internalMutation({
  args: { requestId: v.id("integrationAuthRequests") },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    if (await ctx.db.get("integrationAuthRequests", requestId)) {
      await ctx.db.delete("integrationAuthRequests", requestId);
    }
    return null;
  },
});

/** Callback success: upsert the connection + credentials, finish the request. */
export const completeAuthorization = internalMutation({
  args: {
    requestId: v.id("integrationAuthRequests"),
    accessTokenEnc: v.string(),
    refreshTokenEnc: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    resource: v.string(),
    issuer: v.string(),
    oauthClientId: v.string(),
    keyVersion: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { requestId, ...credentials }) => {
    const request = await ctx.db.get("integrationAuthRequests", requestId);
    if (request?.status !== "pending") {
      return null;
    }
    const now = Date.now();
    const fields = {
      account: { name: request.accountName },
      connectedBy: request.userId,
      authKind: "oauth" as const,
      disabledTools: request.disabledTools,
      health: "healthy" as const,
      connectedAt: now,
      applyReadOnly: request.readOnly === true ? true : undefined,
      toolsError: undefined,
    };
    const existing = await findConnection(ctx, request);
    let connectionId: Id<"integrationConnections">;
    if (existing) {
      connectionId = existing._id;
      await ctx.db.patch("integrationConnections", connectionId, fields);
      await deleteCredentials(ctx, connectionId);
    } else {
      connectionId = await ctx.db.insert("integrationConnections", {
        ...fields,
        organizationId: request.organizationId,
        integrationId: request.integrationId,
        scope: request.scope,
        ownerUserId: request.scope === "personal" ? request.userId : undefined,
      });
    }
    await ctx.db.insert("integrationCredentials", {
      connectionId,
      ...credentials,
    });
    await ctx.db.patch("integrationAuthRequests", requestId, {
      status: "done",
      connectionId,
    });
    // Discover the server's real tools (and confirm the token works).
    await ctx.scheduler.runAfter(
      0,
      internal.integrationTools.verifyConnection,
      { connectionId }
    );
    return null;
  },
});
