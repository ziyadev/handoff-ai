import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { displayPrefix, generateToken, hashToken } from "./apiTokenModel";
import { workerMcpUrl } from "./apiTokens";
import { WORKER_READ_TOOL_NAMES } from "./handoffTools/index";
import { WORKER_TOOL_NAMES } from "./handoffTools/worker";
import { getIntegrationProvider } from "./integrationProviders";
import { accessTokenFor, isAuthExpiredError } from "./integrationTokens";
import { appendSessionItems } from "./threadCore";

// Workspace MCP connections for worker harness runs: a role's
// `integrationIds` resolve to the workspace's connections; each healthy one
// becomes a remote MCP server for the CLI in the session's container, with a
// fresh bearer token and the tools the role may call (connection
// `disabledTools` off; read-only roles get only tools the server marks
// read-only). The runtime writes the CLI's MCP config per turn
// (packages/runtime/src/mcp.ts). Connections that can't be used are skipped
// and noted in the session transcript (on the session's first run only),
// never failing the run.
//
// Every run also gets the Handoff MCP server ("handoff", /mcp) with a fresh
// session token (apiTokens.ts) for the worker tools: report_result,
// post_progress, ask_orchestrator (docs/handoff-mcp-design.md section 5).

/** Runtime cap (packages/runtime/src/mcp.ts MAX_MCP_SERVERS), minus the handoff server. */
const MAX_SERVERS = 9;
export const HANDOFF_SERVER_NAME = "handoff";
/** Recent transcript items checked before repeating a warning. */
const WARNING_LOOKBACK = 100;
/** Tool names the CLIs keep verbatim in `mcp__<server>__<tool>` rules. */
const CLI_TOOL_NAME = /^[A-Za-z0-9_-]{1,128}$/u;
const WARNING_PREFIX = "MCP: ";

/** One remote MCP server as `/run/start` and `/run/message` carry it. */
export interface WorkerMcpServer {
  /** Tools the role may call (absent = all the server lists). */
  allowedTools?: string[];
  /** Known tools the role must not call. */
  deniedTools?: string[];
  headers: { Authorization: string };
  name: string;
  url: string;
}

interface CachedTool {
  name: string;
  readOnly?: boolean;
}

type RolePermission = Doc<"agentRoles">["permission"];

export type ToolAccess =
  | { ok: true; allowedTools?: string[]; deniedTools?: string[] }
  | { ok: false; reason: string };

/**
 * Which tools a role may call on a connection. `tools` is the cached
 * tools/list (null = never fetched). Read-only roles only get tools the
 * server annotates `readOnlyHint`, so they need the list. Tool names a CLI
 * can't express in a deny rule make the server unusable (fail closed).
 */
export const toolAccess = (input: {
  disabledTools: readonly string[];
  permission: RolePermission;
  tools: readonly CachedTool[] | null;
}): ToolAccess => {
  const disabled = new Set(input.disabledTools);
  if (input.tools === null) {
    if (input.permission === "read-only") {
      return {
        ok: false,
        reason:
          "its tool list hasn't been read yet, so its read-only tools aren't known",
      };
    }
    const denied = [...disabled];
    if (denied.some((name) => !CLI_TOOL_NAME.test(name))) {
      return {
        ok: false,
        reason: "some of its turned-off tools can't be blocked",
      };
    }
    return denied.length > 0 ? { ok: true, deniedTools: denied } : { ok: true };
  }
  const allowed: string[] = [];
  const denied: string[] = [];
  for (const tool of input.tools) {
    const usable =
      !disabled.has(tool.name) &&
      (input.permission !== "read-only" || tool.readOnly === true);
    (usable ? allowed : denied).push(tool.name);
  }
  if (denied.some((name) => !CLI_TOOL_NAME.test(name))) {
    return {
      ok: false,
      reason: "some of its turned-off tools can't be blocked",
    };
  }
  // Allowed names a CLI can't express are dropped (never widens access).
  const allowedTools = allowed.filter((name) => CLI_TOOL_NAME.test(name));
  if (allowedTools.length === 0) {
    return {
      ok: false,
      reason:
        input.permission === "read-only"
          ? "none of its enabled tools are read-only"
          : "all of its tools are turned off",
    };
  }
  return {
    ok: true,
    allowedTools,
    ...(denied.length > 0 ? { deniedTools: denied } : {}),
  };
};

/** The harness prompt line naming the MCP servers a run can use. */
export const mcpPromptLine = (names: readonly string[]): string =>
  names.length === 0
    ? ""
    : `You can use these tools via MCP: ${names.join(", ")}. Only the tools listed for each server are available; if one you need is missing, say so in your note instead of working around it.`;

// ---- Targets ---------------------------------------------------------------------

const cachedToolValidator = v.object({
  name: v.string(),
  readOnly: v.optional(v.boolean()),
});

const targetValidator = v.object({
  integrationId: v.string(),
  connection: v.union(
    v.null(),
    v.object({
      id: v.id("integrationConnections"),
      health: v.union(v.literal("healthy"), v.literal("auth-expired")),
      disabledTools: v.array(v.string()),
      tools: v.union(v.null(), v.array(cachedToolValidator)),
    })
  ),
});
export type McpTarget = typeof targetValidator.type;

/** The session role's integrations and their workspace connections. */
export const sessionMcpTargets = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.null(),
    v.object({
      /** The session's first run is starting (transcript notes are posted then). */
      firstRun: v.boolean(),
      permission: v.union(
        v.literal("read-only"),
        v.literal("edit-code"),
        v.literal("open-prs")
      ),
      targets: v.array(targetValidator),
    })
  ),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const role = session
      ? await ctx.db.get("agentRoles", session.roleId)
      : null;
    if (!(session && role)) {
      return null;
    }
    const ids = [...new Set(role.integrationIds)].slice(0, MAX_SERVERS);
    const targets = await Promise.all(
      ids.map(async (integrationId): Promise<McpTarget> => {
        const connection = await ctx.db
          .query("integrationConnections")
          .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
            q
              .eq("organizationId", session.organizationId)
              .eq("scope", "workspace")
              .eq("integrationId", integrationId)
          )
          .first();
        if (!connection) {
          return { integrationId, connection: null };
        }
        const cache = await ctx.db
          .query("integrationToolCache")
          .withIndex("by_connectionId", (q) =>
            q.eq("connectionId", connection._id)
          )
          .first();
        return {
          integrationId,
          connection: {
            id: connection._id,
            health: connection.health,
            disabledTools: connection.disabledTools,
            tools: cache
              ? cache.tools.map((tool) => ({
                  name: tool.name,
                  ...(tool.readOnly === undefined
                    ? {}
                    : { readOnly: tool.readOnly }),
                }))
              : null,
          },
        };
      })
    );
    return {
      firstRun: session.state === "starting",
      permission: role.permission,
      targets,
    };
  },
});

// ---- Servers ---------------------------------------------------------------------

export interface WorkerMcp {
  /** Display names of the servers passed (for the prompt line). */
  names: string[];
  servers: WorkerMcpServer[];
  /** Why connections were skipped (transcript notes, no secrets). */
  warnings: string[];
}

/**
 * Builds the server list: one per usable connection, each with a token from
 * `mint` (refreshed when about to expire). Skips missing, expired and
 * unusable connections with a warning.
 */
export const buildWorkerMcp = async (
  permission: RolePermission,
  targets: readonly McpTarget[],
  mint: (connectionId: Id<"integrationConnections">) => Promise<string>
): Promise<WorkerMcp> => {
  const results = await Promise.all(
    targets.map(
      async (
        target
      ): Promise<{ server: WorkerMcpServer; name: string } | string> => {
        const provider = getIntegrationProvider(target.integrationId);
        if (!provider) {
          return `${target.integrationId} isn't a known MCP server, so it was skipped.`;
        }
        const label = provider.name;
        const { connection } = target;
        if (!connection) {
          return `${label} isn't connected in this workspace, so this run can't use it.`;
        }
        if (connection.health !== "healthy") {
          return `${label} was skipped: its authorization expired. Reconnect it in MCPs.`;
        }
        const access = toolAccess({
          permission,
          disabledTools: connection.disabledTools,
          tools: connection.tools,
        });
        if (!access.ok) {
          return `${label} was skipped: ${access.reason}.`;
        }
        let token: string;
        try {
          token = await mint(connection.id);
        } catch (error) {
          return isAuthExpiredError(error)
            ? `${label} was skipped: its authorization expired. Reconnect it in MCPs.`
            : `${label} was skipped: its access token couldn't be refreshed.`;
        }
        return {
          name: label,
          server: {
            name: provider.id,
            url: provider.serverUrl,
            headers: { Authorization: `Bearer ${token}` },
            ...(access.allowedTools
              ? { allowedTools: access.allowedTools }
              : {}),
            ...(access.deniedTools ? { deniedTools: access.deniedTools } : {}),
          },
        };
      }
    )
  );
  const out: WorkerMcp = { names: [], servers: [], warnings: [] };
  for (const result of results) {
    if (typeof result === "string") {
      out.warnings.push(result);
    } else {
      out.names.push(result.name);
      out.servers.push(result.server);
    }
  }
  return out;
};

/** Notes skipped connections in the transcript (each once per session). */
export const noteMcpWarnings = internalMutation({
  args: { sessionId: v.id("sessions"), warnings: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { sessionId, warnings }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session || warnings.length === 0) {
      return null;
    }
    const recent = await ctx.db
      .query("sessionItems")
      .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", sessionId))
      .order("desc")
      .take(WARNING_LOOKBACK);
    const seen = new Set(
      recent.flatMap((item) => (item.type === "thought" ? [item.text] : []))
    );
    const fresh = [...new Set(warnings)]
      .map((warning) => `${WARNING_PREFIX}${warning}`)
      .filter((text) => !seen.has(text));
    await appendSessionItems(
      ctx,
      session,
      fresh.map((text) => ({ type: "thought" as const, text }))
    );
    return null;
  },
});

/**
 * The Handoff MCP server for one turn, with a new session token (the
 * previous turn's is deleted). Null when workers can't reach /mcp (no public
 * https URL, no HANDOFF_MCP_INTERNAL_URL, not local dev): the worker then
 * ends its turn with a plain note and the summary fallback posts the card.
 */
export const handoffServerForSession = async (
  ctx: ActionCtx,
  sessionId: Id<"sessions">
): Promise<WorkerMcpServer | null> => {
  const url = workerMcpUrl();
  if (!url) {
    return null;
  }
  // Generated in the action (real randomness); only the hash is stored.
  const token = generateToken("session");
  const stored = await ctx.runMutation(internal.apiTokens.storeSessionToken, {
    sessionId,
    hash: await hashToken(token),
    prefix: displayPrefix(token),
  });
  if (!stored) {
    return null;
  }
  return {
    name: HANDOFF_SERVER_NAME,
    url,
    headers: { Authorization: `Bearer ${token}` },
    allowedTools: [...WORKER_TOOL_NAMES, ...WORKER_READ_TOOL_NAMES],
  };
};

/**
 * The MCP servers for a session's next turn (fresh tokens): the handoff
 * server first, then the role's workspace connections. Skipped connections
 * are noted in the transcript on the session's first run only (follow-up
 * turns would repeat the same notes). Never throws: MCP trouble must not
 * stop a run. `plan`: a Plan-mode turn gets only read-only integration
 * tools, whatever the role may do (the runtime pre-approves exactly the
 * listed tools; the Handoff worker tools stay available).
 */
export const workerMcpForSession = async (
  ctx: ActionCtx,
  sessionId: Id<"sessions">,
  options: { plan?: boolean } = {}
): Promise<WorkerMcp> => {
  const out: WorkerMcp = { names: [], servers: [], warnings: [] };
  try {
    const handoff = await handoffServerForSession(ctx, sessionId);
    if (handoff) {
      out.servers.push(handoff);
    }
  } catch (error) {
    console.warn(
      "handoffServerForSession failed",
      sessionId,
      error instanceof Error ? error.name : "error"
    );
  }
  try {
    const loaded = await ctx.runQuery(internal.workerMcp.sessionMcpTargets, {
      sessionId,
    });
    if (!loaded || loaded.targets.length === 0) {
      return out;
    }
    const mcp = await buildWorkerMcp(
      options.plan ? "read-only" : loaded.permission,
      loaded.targets,
      (id) => accessTokenFor(ctx, id)
    );
    if (loaded.firstRun && mcp.warnings.length > 0) {
      await ctx.runMutation(internal.workerMcp.noteMcpWarnings, {
        sessionId,
        warnings: mcp.warnings,
      });
    }
    return {
      names: mcp.names,
      servers: [...out.servers, ...mcp.servers],
      warnings: mcp.warnings,
    };
  } catch (error) {
    console.warn(
      "workerMcpForSession failed",
      sessionId,
      error instanceof Error ? error.name : "error"
    );
    return out;
  }
};
