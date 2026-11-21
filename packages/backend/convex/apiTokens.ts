import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  env,
  internalAction,
  internalMutation,
  mutation,
  query,
} from "./_generated/server";
import {
  DAY_MS,
  DEFAULT_TOKEN_EXPIRY_DAYS,
  displayPrefix,
  generateToken,
  hashToken,
  LAST_USED_RESOLUTION_MS,
  MAX_USER_TOKENS,
  resolveWorkerMcpUrl,
  SESSION_TOKEN_TTL_MS,
  TOKEN_EXPIRY_DAYS,
  TOKEN_NAME_MAX,
  tokenAccessValidator,
} from "./apiTokenModel";
import { HANDOFF_TOOLS, mcpAccessOf } from "./handoffTools/index";
import { hasCapability } from "./permissions";
import { rateLimiter } from "./ratelimits";
import { isTerminalSession } from "./threadModel";
import { clearPendingReports } from "./workerReports";
import { requireActive, resolveActive } from "./workspaces";

// API tokens (docs/handoff-mcp-design.md, "Auth"): members create their own
// tokens for the Handoff MCP server in Settings > API tokens (shown once,
// stored as a SHA-256), and every worker turn gets a session token for the
// worker tools (workerMcp.ts). The /mcp endpoint (mcpServer.ts)
// authenticates with `authenticate`.

const TRAILING_SLASHES = /\/+$/u;
const MAX_LISTED = 100;
const MAX_SESSION_TOKENS = 20;

/** The Handoff MCP endpoint (public https base when configured). */
export const mcpEndpointUrl = (): string =>
  `${(env.MCP_PUBLIC_URL || env.SIGNALS_PUBLIC_URL || env.CONVEX_SITE_URL).replace(TRAILING_SLASHES, "")}/mcp`;

/** Where worker containers reach /mcp (null = no Handoff server for workers). */
export const workerMcpUrl = (): string | null =>
  resolveWorkerMcpUrl({
    publicEndpoint: mcpEndpointUrl(),
    internalUrl: env.HANDOFF_MCP_INTERNAL_URL,
    siteUrl: env.CONVEX_SITE_URL,
  });

const tokenError = (message: string) =>
  new ConvexError({ code: "invalid", message });

// ---- Settings > API tokens -------------------------------------------------------

const tokenViewValidator = v.object({
  _id: v.id("apiTokens"),
  name: v.string(),
  prefix: v.string(),
  access: tokenAccessValidator,
  createdAt: v.number(),
  expiresAt: v.union(v.number(), v.null()),
  lastUsedAt: v.union(v.number(), v.null()),
  revokedAt: v.union(v.number(), v.null()),
});

const viewOf = (row: Doc<"apiTokens">) => ({
  _id: row._id,
  name: row.name,
  prefix: row.prefix,
  access: row.scopes.includes("write") ? ("write" as const) : ("read" as const),
  createdAt: row.createdAt,
  expiresAt: row.expiresAt ?? null,
  lastUsedAt: row.lastUsedAt ?? null,
  revokedAt: row.revokedAt ?? null,
});

const memberTokens = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  userId: string
) =>
  await ctx.db
    .query("apiTokens")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId)
    )
    .order("desc")
    .take(MAX_LISTED);

/** The signed-in member's own API tokens in the active workspace (newest first). */
export const list = query({
  args: {},
  returns: v.array(tokenViewValidator),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return [];
    }
    const rows = await memberTokens(
      ctx,
      current.access.organization.id,
      current.userId
    );
    return rows.filter((row) => row.kind === "user").map(viewOf);
  },
});

/** Where MCP clients connect (shown with the token). */
export const endpoint = query({
  args: {},
  returns: v.object({ url: v.string() }),
  handler: async (ctx) => {
    await requireActive(ctx);
    return { url: mcpEndpointUrl() };
  },
});

const toolViewValidator = v.object({
  name: v.string(),
  title: v.string(),
  description: v.string(),
  area: v.string(),
  /** `read`: any token. `write`: a read-and-write token. `app`: Handoff UI only. */
  access: v.union(v.literal("read"), v.literal("write"), v.literal("app")),
  destructive: v.boolean(),
  /** Whether the member's role holds the tool's capability. */
  allowed: v.boolean(),
});

/**
 * The Handoff MCP server's tools for member tokens, in registry order, with
 * how far a token reaches each and whether the signed-in member's role
 * allows it (Settings > MCP server). Names and descriptions only: the same
 * text tools/list gives a client.
 */
export const tools = query({
  args: {},
  returns: v.array(toolViewValidator),
  handler: async (ctx) => {
    const { permissions } = await requireActive(ctx);
    const views: Infer<typeof toolViewValidator>[] = [];
    for (const tool of HANDOFF_TOOLS) {
      const access = mcpAccessOf(tool);
      if (access) {
        views.push({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          area: tool.area,
          access,
          destructive: tool.annotations.destructiveHint,
          allowed:
            tool.capability === "member" ||
            hasCapability(permissions, tool.capability),
        });
      }
    }
    return views;
  },
});

const tokenInsertArgs = {
  name: v.string(),
  access: tokenAccessValidator,
  expiresInDays: v.number(),
  hash: v.string(),
  prefix: v.string(),
};
const tokenInsertValidator = v.object(tokenInsertArgs);

/** Checks and stores a member's new token (rate limited, capped per member). */
const insertMemberToken = async (
  ctx: MutationCtx,
  member: { organizationId: string; userId: string },
  args: Infer<typeof tokenInsertValidator>
): Promise<Id<"apiTokens">> => {
  const { organizationId, userId } = member;
  const name = args.name.trim();
  if (name.length === 0 || name.length > TOKEN_NAME_MAX) {
    throw tokenError(
      `Give the token a name of 1 to ${TOKEN_NAME_MAX} characters.`
    );
  }
  if (!(TOKEN_EXPIRY_DAYS as readonly number[]).includes(args.expiresInDays)) {
    throw tokenError("Pick an expiry of 7, 30, 90 or 365 days.");
  }
  const status = await rateLimiter.limit(ctx, "apiTokenCreate", {
    key: `${organizationId}:${userId}`,
  });
  if (!status.ok) {
    const minutes = Math.max(1, Math.ceil(status.retryAfter / 60_000));
    throw new ConvexError({
      code: "rate_limited",
      message: `Too many new tokens. Try again in ${minutes} min.`,
    });
  }
  const existing = await memberTokens(ctx, organizationId, userId);
  if (existing.filter((row) => row.kind === "user").length >= MAX_USER_TOKENS) {
    throw tokenError(
      `You have ${MAX_USER_TOKENS} tokens in this workspace. Revoke some first.`
    );
  }
  const now = Date.now();
  return await ctx.db.insert("apiTokens", {
    organizationId,
    userId,
    name,
    prefix: args.prefix,
    hash: args.hash,
    scopes: args.access === "write" ? ["read", "write"] : ["read"],
    kind: "user",
    createdAt: now,
    expiresAt: now + args.expiresInDays * DAY_MS,
  });
};

/** Stores a new token's hash for the signed-in member (`create`). */
export const insertUserToken = internalMutation({
  args: tokenInsertArgs,
  returns: v.id("apiTokens"),
  handler: async (ctx, args) => {
    const current = await requireActive(ctx);
    return await insertMemberToken(
      ctx,
      {
        organizationId: current.access.organization.id,
        userId: current.userId,
      },
      args
    );
  },
});

/** Stores a token for a given member (`issueForMember`, ops and tests). */
export const insertTokenFor = internalMutation({
  args: { ...tokenInsertArgs, organizationId: v.string(), userId: v.string() },
  returns: v.id("apiTokens"),
  handler: async (ctx, { organizationId, userId, ...args }) =>
    await insertMemberToken(ctx, { organizationId, userId }, args),
});

/**
 * Ops/dev helper (`npx convex run apiTokens:issueForMember`): a token for a
 * member without a browser session. The member's capabilities still apply
 * on every call.
 */
export const issueForMember = internalAction({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    name: v.string(),
    access: tokenAccessValidator,
    expiresInDays: v.optional(v.number()),
  },
  returns: v.object({ id: v.id("apiTokens"), token: v.string() }),
  handler: async (ctx, args) => {
    const token = generateToken("user");
    const id: Id<"apiTokens"> = await ctx.runMutation(
      internal.apiTokens.insertTokenFor,
      {
        organizationId: args.organizationId,
        userId: args.userId,
        name: args.name,
        access: args.access,
        expiresInDays: args.expiresInDays ?? DEFAULT_TOKEN_EXPIRY_DAYS,
        hash: await hashToken(token),
        prefix: displayPrefix(token),
      }
    );
    return { id, token };
  },
});

/** Ops/dev helper: revokes any token by id. */
export const revokeById = internalMutation({
  args: { id: v.id("apiTokens") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get("apiTokens", id);
    if (row && row.revokedAt === undefined) {
      await ctx.db.patch("apiTokens", id, { revokedAt: Date.now() });
    }
    return null;
  },
});

/**
 * Creates an API token for the signed-in member. The plain token is in this
 * response only; Handoff keeps its SHA-256.
 */
export const create = action({
  args: {
    name: v.string(),
    access: tokenAccessValidator,
    expiresInDays: v.optional(v.number()),
  },
  returns: v.object({
    id: v.id("apiTokens"),
    token: v.string(),
    prefix: v.string(),
  }),
  handler: async (ctx, args) => {
    // Generated here: actions get real randomness (mutations are seeded).
    const token = generateToken("user");
    const prefix = displayPrefix(token);
    const id: Id<"apiTokens"> = await ctx.runMutation(
      internal.apiTokens.insertUserToken,
      {
        name: args.name,
        access: args.access,
        expiresInDays: args.expiresInDays ?? DEFAULT_TOKEN_EXPIRY_DAYS,
        hash: await hashToken(token),
        prefix,
      }
    );
    return { id, token, prefix };
  },
});

/** Revokes one of the signed-in member's tokens (it stops working at once). */
export const revoke = mutation({
  args: { id: v.id("apiTokens") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const current = await requireActive(ctx);
    const row = await ctx.db.get("apiTokens", id);
    if (
      row?.kind !== "user" ||
      row.organizationId !== current.access.organization.id ||
      row.userId !== current.userId
    ) {
      throw new ConvexError({
        code: "not_found",
        message: "That token doesn't exist.",
      });
    }
    if (row.revokedAt === undefined) {
      await ctx.db.patch("apiTokens", id, { revokedAt: Date.now() });
    }
    return null;
  },
});

// ---- /mcp authentication -----------------------------------------------------------

const authResultValidator = v.union(
  v.object({
    ok: v.literal(true),
    kind: v.literal("user"),
    tokenId: v.id("apiTokens"),
    organizationId: v.string(),
    userId: v.string(),
    scopes: v.array(v.string()),
  }),
  v.object({
    ok: v.literal(true),
    kind: v.literal("session"),
    tokenId: v.id("apiTokens"),
    organizationId: v.string(),
    threadId: v.id("threads"),
    sessionId: v.id("sessions"),
    agentKey: v.string(),
  }),
  v.object({
    ok: v.literal(false),
    reason: v.union(v.literal("unauthorized"), v.literal("rate_limited")),
    retryAfterMs: v.optional(v.number()),
  })
);
export type AuthResult = typeof authResultValidator.type;

const limited = (retryAfter: number): AuthResult => ({
  ok: false,
  reason: "rate_limited",
  retryAfterMs: retryAfter,
});

/** Records a failed lookup for the caller's IP prefix. */
const failAuth = async (ctx: MutationCtx, ipKey: string) => {
  await rateLimiter.limit(ctx, "mcpAuthFail", { key: ipKey });
  return { ok: false as const, reason: "unauthorized" as const };
};

/** Whether a token row can be used now (session tokens: its session is live). */
const usableSession = async (ctx: MutationCtx, row: Doc<"apiTokens">) => {
  if (!row.sessionId) {
    return null;
  }
  const session = await ctx.db.get("sessions", row.sessionId);
  if (
    !session ||
    session.organizationId !== row.organizationId ||
    isTerminalSession(session.state)
  ) {
    return null;
  }
  return session;
};

/**
 * One /mcp request's token: looks it up by hash, refuses revoked, expired
 * and ended-session tokens, applies the per-token request limit and keeps
 * `lastUsedAt` (at minute resolution). Unknown tokens count against the
 * caller's IP prefix, which is locked out for a while when it fails a lot.
 */
export const authenticate = internalMutation({
  args: { hash: v.union(v.string(), v.null()), ipKey: v.string() },
  returns: authResultValidator,
  handler: async (ctx, { hash, ipKey }): Promise<AuthResult> => {
    const blocked = await rateLimiter.check(ctx, "mcpAuthFail", {
      key: ipKey,
    });
    if (!blocked.ok) {
      return limited(blocked.retryAfter);
    }
    if (!hash) {
      return await failAuth(ctx, ipKey);
    }
    const row = await ctx.db
      .query("apiTokens")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    const now = Date.now();
    if (
      !row ||
      row.revokedAt !== undefined ||
      (row.expiresAt !== undefined && row.expiresAt <= now)
    ) {
      return await failAuth(ctx, ipKey);
    }
    const session =
      row.kind === "session" ? await usableSession(ctx, row) : null;
    if (row.kind === "session" && !session) {
      return await failAuth(ctx, ipKey);
    }
    const status = await rateLimiter.limit(ctx, "handoffRead", {
      key: row._id,
    });
    if (!status.ok) {
      return limited(status.retryAfter);
    }
    if (
      row.lastUsedAt === undefined ||
      now - row.lastUsedAt > LAST_USED_RESOLUTION_MS
    ) {
      await ctx.db.patch("apiTokens", row._id, { lastUsedAt: now });
    }
    if (session) {
      return {
        ok: true,
        kind: "session",
        tokenId: row._id,
        organizationId: row.organizationId,
        threadId: session.threadId,
        sessionId: session._id,
        agentKey: session.agentKey,
      };
    }
    return {
      ok: true,
      kind: "user",
      tokenId: row._id,
      organizationId: row.organizationId,
      userId: row.userId,
      scopes: row.scopes,
    };
  },
});

/** The per-token write limit for MCP write tools (`retryAfterMs` when over). */
export const limitWrite = internalMutation({
  args: { tokenId: v.string() },
  returns: v.union(v.null(), v.number()),
  handler: async (ctx, { tokenId }) => {
    const status = await rateLimiter.limit(ctx, "handoffWrite", {
      key: tokenId,
    });
    return status.ok ? null : status.retryAfter;
  },
});

// ---- Worker session tokens ---------------------------------------------------------

/** Deletes every token of a session (its run ended, or a new turn replaces them). */
export const deleteSessionTokens = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">
): Promise<void> => {
  const rows = await ctx.db
    .query("apiTokens")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .take(MAX_SESSION_TOKENS);
  for (const row of rows) {
    // biome-ignore lint/performance/noAwaitInLoops: a handful of rows.
    await ctx.db.delete("apiTokens", row._id);
  }
};

/**
 * Stores a worker turn's session token (minted in the action that starts
 * the turn) in place of the previous turn's, and drops any report left
 * from a turn that never finished. False when the session can't run.
 */
export const storeSessionToken = internalMutation({
  args: { sessionId: v.id("sessions"), hash: v.string(), prefix: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { sessionId, hash, prefix }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session || isTerminalSession(session.state)) {
      return false;
    }
    await deleteSessionTokens(ctx, sessionId);
    await clearPendingReports(ctx, sessionId);
    const now = Date.now();
    await ctx.db.insert("apiTokens", {
      organizationId: session.organizationId,
      userId: session.runAsUserId ?? `agent:${session.agentKey}`,
      name: `@${session.agentKey} session`,
      prefix,
      hash,
      scopes: ["worker"],
      kind: "session",
      sessionId,
      createdAt: now,
      expiresAt: now + SESSION_TOKEN_TTL_MS,
    });
    return true;
  },
});
