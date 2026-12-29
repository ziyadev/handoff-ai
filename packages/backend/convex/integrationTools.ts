import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  JsonSchemaValidator,
  jsonSchemaValidator,
} from "@modelcontextprotocol/sdk/validation/types.js";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import { serverUrlOf } from "./integrationEndpoints";
import { getIntegrationProvider } from "./integrationProviders";
import { viewConnection } from "./integrations";
import {
  accessTokenFor,
  authExpiredError,
  canRefresh,
  isAuthExpiredError,
} from "./integrationTokens";
import type { ToolSchemaInput } from "./mcpToolSchemas";
import { saveToolSchemas } from "./mcpToolSchemas";

// Tool discovery: connect to the connection's MCP server with its bearer token
// (streamable HTTP), page through tools/list, and cache the result in
// integrationToolCache. Runs after every OAuth sign-in and on demand.

const MAX_TOOLS = 1000;
const MAX_PAGES = 20;
const MAX_DESCRIPTION = 2000;
const CLIENT_INFO = { name: "Handoff", version: "0.1.0" };

const toolValidator = v.object({
  name: v.string(),
  title: v.optional(v.string()),
  description: v.optional(v.string()),
  readOnly: v.optional(v.boolean()),
});

interface CachedTool {
  description?: string;
  name: string;
  readOnly?: boolean;
  title?: string;
}

/**
 * Tool schemas aren't used here, and the SDK's default validator compiles
 * them with code generation; skip validation entirely.
 */
const noValidation: jsonSchemaValidator = {
  getValidator<T>(): JsonSchemaValidator<T> {
    return (input) => ({
      valid: true,
      data: input as T,
      errorMessage: undefined,
    });
  },
};

const isUnauthorized = (error: unknown) =>
  error instanceof StreamableHTTPError && error.code === 401;

interface ServerTools {
  /** Input schemas + annotations (orchestrator MCP bridge, mcpToolSchemas.ts). */
  schemas: ToolSchemaInput[];
  tools: CachedTool[];
}

/** tools/list on the server, all pages. */
const listServerTools = async (
  serverUrl: string,
  accessToken: string
): Promise<ServerTools> => {
  const client = new Client(CLIENT_INFO, { jsonSchemaValidator: noValidation });
  const transport = new StreamableHTTPClientTransport(new URL(serverUrl), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  try {
    await client.connect(transport);
    const tools: CachedTool[] = [];
    const schemas: ToolSchemaInput[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      // Pages depend on the previous cursor, so they run one after another.
      // biome-ignore lint/performance/noAwaitInLoops: sequential pagination
      const result = await client.listTools(cursor ? { cursor } : undefined);
      for (const tool of result.tools) {
        tools.push({
          name: tool.name,
          title: tool.title ?? tool.annotations?.title,
          description: tool.description?.slice(0, MAX_DESCRIPTION),
          readOnly: tool.annotations?.readOnlyHint,
        });
        schemas.push({
          name: tool.name,
          inputSchema: tool.inputSchema,
          annotations: tool.annotations,
        });
      }
      cursor = result.nextCursor;
      if (!cursor || tools.length >= MAX_TOOLS) {
        break;
      }
    }
    return {
      tools: tools.slice(0, MAX_TOOLS),
      schemas: schemas.slice(0, MAX_TOOLS),
    };
  } finally {
    await client.close();
  }
};

/** Fetch + cache; marks the connection expired on a 401 after a fresh token. */
const discoverTools = async (
  ctx: ActionCtx,
  connectionId: Id<"integrationConnections">
) => {
  const target = await ctx.runQuery(internal.integrationTools.verifyTarget, {
    connectionId,
  });
  const provider = target ? getIntegrationProvider(target.integrationId) : null;
  if (!provider) {
    throw new ConvexError("Integration not found.");
  }
  let listed: ServerTools;
  try {
    listed = await listServerTools(
      serverUrlOf(provider),
      await accessTokenFor(ctx, connectionId)
    );
  } catch (error) {
    if (!isUnauthorized(error)) {
      throw error;
    }
    // The token may have been revoked or expired early: refresh once, retry.
    if (!(await canRefresh(ctx, connectionId))) {
      await ctx.runMutation(internal.integrationTokens.markAuthExpired, {
        connectionId,
      });
      throw authExpiredError(provider.name);
    }
    try {
      listed = await listServerTools(
        serverUrlOf(provider),
        await accessTokenFor(ctx, connectionId, { forceRefresh: true })
      );
    } catch (retryError) {
      if (isUnauthorized(retryError)) {
        await ctx.runMutation(internal.integrationTokens.markAuthExpired, {
          connectionId,
        });
        throw authExpiredError(provider.name);
      }
      throw retryError;
    }
  }
  const { tools, schemas } = listed;
  await ctx.runMutation(internal.integrationTools.saveToolCache, {
    connectionId,
    tools,
  });
  await saveToolSchemas(ctx, connectionId, schemas);
  return tools.length;
};

const failureMessage = (error: unknown) => {
  if (error instanceof ConvexError && typeof error.data === "string") {
    return error.data;
  }
  return error instanceof Error && error.message
    ? error.message
    : "Couldn't read the server's tools.";
};

/**
 * discoverTools, recording a failure on the connection so the UI can show it
 * (expired grants are recorded as health instead).
 */
const discover = async (
  ctx: ActionCtx,
  connectionId: Id<"integrationConnections">
) => {
  try {
    return await discoverTools(ctx, connectionId);
  } catch (error) {
    if (!isAuthExpiredError(error)) {
      await ctx.runMutation(internal.integrationTools.recordToolsError, {
        connectionId,
        error: failureMessage(error).slice(0, MAX_DESCRIPTION),
      });
    }
    throw error;
  }
};

// ---- Public -------------------------------------------------------------------

/** The server's real tools for a connection the viewer can see (null = not fetched yet). */
export const tools = query({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.union(
    v.null(),
    v.object({ fetchedAt: v.number(), tools: v.array(toolValidator) })
  ),
  handler: async (ctx, { connectionId }) => {
    if (!(await viewConnection(ctx, connectionId))) {
      return null;
    }
    const row = await ctx.db
      .query("integrationToolCache")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
      .first();
    return row ? { fetchedAt: row.fetchedAt, tools: row.tools } : null;
  },
});

/** Re-reads the server's tool list now (connections the viewer may change). */
export const refreshTools = action({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.object({ toolCount: v.number() }),
  handler: async (ctx, { connectionId }) => {
    const allowed = await ctx.runQuery(internal.integrationTools.canEdit, {
      connectionId,
    });
    if (!allowed) {
      throw new ConvexError("Integration not found.");
    }
    try {
      return { toolCount: await discover(ctx, connectionId) };
    } catch (error) {
      if (error instanceof ConvexError) {
        throw error;
      }
      throw toolsFailed(error);
    }
  },
});

const toolsFailed = (error: unknown) => {
  const reason = error instanceof Error ? error.message : String(error);
  const failure = new ConvexError(
    `Couldn't read the server's tools: ${reason}`
  );
  failure.cause = error;
  return failure;
};

// ---- Internal -------------------------------------------------------------------

/** After sign-in: confirm the token works and cache the real tool list. */
export const verifyConnection = internalAction({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    try {
      await discover(ctx, connectionId);
    } catch (error) {
      // Expired grants are already recorded on the connection.
      if (!isAuthExpiredError(error)) {
        throw error;
      }
    }
    return null;
  },
});

export const verifyTarget = internalQuery({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.union(v.null(), v.object({ integrationId: v.string() })),
  handler: async (ctx, { connectionId }) => {
    const connection = await ctx.db.get("integrationConnections", connectionId);
    return connection ? { integrationId: connection.integrationId } : null;
  },
});

export const canEdit = internalQuery({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.boolean(),
  handler: async (ctx, { connectionId }) =>
    (await viewConnection(ctx, connectionId))?.canEdit ?? false,
});

export const recordToolsError = internalMutation({
  args: { connectionId: v.id("integrationConnections"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { connectionId, error }) => {
    if (await ctx.db.get("integrationConnections", connectionId)) {
      await ctx.db.patch("integrationConnections", connectionId, {
        toolsError: error,
      });
    }
    return null;
  },
});

export const saveToolCache = internalMutation({
  args: {
    connectionId: v.id("integrationConnections"),
    tools: v.array(toolValidator),
  },
  returns: v.null(),
  handler: async (ctx, { connectionId, tools: list }) => {
    const connection = await ctx.db.get("integrationConnections", connectionId);
    if (!connection) {
      return null;
    }
    const existing = await ctx.db
      .query("integrationToolCache")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
      .first();
    const fields = { connectionId, tools: list, fetchedAt: Date.now() };
    if (existing) {
      await ctx.db.replace("integrationToolCache", existing._id, fields);
    } else {
      await ctx.db.insert("integrationToolCache", fields);
    }
    await ctx.db.patch("integrationConnections", connectionId, {
      health: "healthy",
      toolsError: undefined,
      toolCount: list.length,
      readOnlyCount: list.filter((tool) => tool.readOnly === true).length,
      // "Start read-only": anything not marked read-only counts as a write.
      ...(connection.applyReadOnly
        ? {
            disabledTools: list
              .filter((tool) => tool.readOnly !== true)
              .map((tool) => tool.name),
            applyReadOnly: undefined,
          }
        : {}),
    });
    return null;
  },
});
