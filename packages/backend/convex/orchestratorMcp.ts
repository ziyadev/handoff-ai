import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  JsonSchemaValidator,
  jsonSchemaValidator,
} from "@modelcontextprotocol/sdk/validation/types.js";
import type { ToolSet } from "ai";
import { tool as aiTool, jsonSchema } from "ai";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { recordOutcome } from "./actingTool";
import { serviceEntry } from "./activityModel";
import { workspaceAskFirst } from "./askFirstLists";
import { serverUrlOf } from "./integrationEndpoints";
import { getIntegrationProvider } from "./integrationProviders";
import { accessTokenFor, canRefresh } from "./integrationTokens";
import { commandToolFor } from "./mcpCommandTools";
import type {
  EffectiveMcpTool,
  GrantConnection,
  McpGrant,
  McpGrantMode,
} from "./mcpGrants";
import {
  approvalNamesTool,
  effectiveMcpTools,
  grantsFor,
  handoffGrantFor,
  handoffToolAllowed,
  MCP_DESCRIPTION_MAX,
  MCP_TURN_BUDGET,
  MCP_TURN_SCHEMA_MAX,
  mcpGrantModeValidator,
} from "./mcpGrants";
import {
  compactStoredSchema,
  PERMISSIVE_SCHEMA,
  parseStoredSchema,
} from "./mcpToolSchemas";
import { matchApproval } from "./orchestratorContext";
import type { TurnState } from "./orchestratorTools";
import { toolErrorMessage } from "./orchestratorTools";
import { teamReader } from "./teamAccess";
import { activeOrchestrators, activeRoles } from "./teamModel";
import { findAgent, threadPermissionOf } from "./threadCore";
import { isSpecialistOf } from "./threadModel";
import {
  ASK_FIRST_NONE,
  askFirstCheck,
  askFirstRefusal,
  mcpWriteAlwaysAsks,
  permissionGate,
  planModeRefusal,
} from "./threadPermissions";

// The orchestrator's MCP tools (per-orchestrator grants, mcpGrants.ts): each
// turn, the tools the acting orchestrator may call on the workspace's MCP
// connections become AI SDK tools named `mcp__<integration>__<tool>`. A call
// runs `tools/call` on the provider's streamable-HTTP server with the
// connection's OAuth token, in the default Convex runtime (the MCP SDK client
// only needs fetch; integrationTools.ts lists tools the same way).
//
// - Reads run right away and stay out of the timeline (the live label shows
//   "Using <Provider> · <tool>").
// - Writes (no readOnlyHint) run when the thread's permission mode allows
//   them: Never ask mode; Work, ask before big steps when the call says
//   (`ask_first: "none"`) it falls under none of the person's Ask me first
//   lines and it isn't destructive (threadPermissions.askFirstCheck). Else
//   they need an approved, unused approval with purpose {kind: "mcp_write",
//   tool}; Plan only mode refuses them. Each write posts a compact `status`
//   event ("used GitHub · create_issue").
// - Results are text only, clipped, with the bearer token scrubbed.

const CLIENT_INFO = { name: "Handoff", version: "0.1.0" };
export const MCP_CALL_TIMEOUT_MS = 30_000;
export const MCP_RESULT_MAX = 6000;
const MCP_ERROR_MAX = 300;
const MAX_CONNECTIONS = 100;
const MAX_APPROVALS = 20;
const MAX_USAGE_ROLES = 200;
/** The field a write tool's schema gains (withAskFirst). */
const ASK_FIRST_FIELD = "ask_first";

// ---- Pure helpers ---------------------------------------------------------------------

const BEARER = /Bearer\s+[\w.~+/=-]+/giu;

/** Removes the token (and any bearer header echo) from provider output. */
export const scrubSecrets = (text: string, secrets: readonly string[]) => {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 8) {
      out = out.split(secret).join("[redacted]");
    }
  }
  return out.replace(BEARER, "Bearer [redacted]");
};

export const clipText = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

interface CallContent {
  data?: unknown;
  resource?: { text?: unknown; uri?: unknown };
  text?: unknown;
  type?: unknown;
  uri?: unknown;
}

/** A tools/call result as plain text (text parts; JSON when there are none). */
export const resultText = (raw: object): string => {
  const result = raw as { content?: unknown; structuredContent?: unknown };
  const parts: string[] = [];
  const content = Array.isArray(result.content)
    ? (result.content as CallContent[])
    : [];
  for (const item of content) {
    if (item.type === "text" && typeof item.text === "string") {
      parts.push(item.text);
    } else if (item.type === "resource" && item.resource) {
      const { text, uri } = item.resource;
      parts.push(typeof text === "string" ? text : `[resource ${String(uri)}]`);
    } else if (item.type === "resource_link") {
      parts.push(`[resource ${String(item.uri)}]`);
    } else if (typeof item.type === "string") {
      parts.push(`[${item.type} omitted]`);
    }
  }
  if (parts.length === 0 && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent));
  }
  return parts.join("\n").trim();
};

export interface McpToolSpec {
  bridgedName: string;
  /** A command runner: each call's command is classified (mcpCommandTools.ts). */
  commands?: boolean;
  connectionId: Id<"integrationConnections">;
  description: string;
  destructive?: boolean;
  /** JSON string (mcpToolSchemas.ts). */
  inputSchema: string;
  integrationId: string;
  name: string;
  providerName: string;
  write: boolean;
}

export interface McpProviderSummary {
  integrationId: string;
  providerName: string;
  read: number;
  write: number;
}

/** The model-facing description: short, with where it runs and whether it writes. */
export const mcpDescription = (
  tool: Pick<EffectiveMcpTool, "description" | "title" | "write">,
  providerName: string
): string => {
  const base = clipText(
    (tool.description ?? tool.title ?? "").replace(/\s+/gu, " ").trim(),
    MCP_DESCRIPTION_MAX
  );
  const suffix = tool.write
    ? `(${providerName} MCP; changes ${providerName})`
    : `(${providerName} MCP)`;
  return base ? `${base} ${suffix}` : suffix;
};

/** A command runner's description, with what this grant lets it do. */
export const commandToolDescription = (
  description: string,
  write: boolean,
  providerName: string
): string =>
  `${description} (${providerName} MCP; ${write ? `may change ${providerName}` : "read-only grant: lookups only"})`;

/** Connected services the orchestrator has no grant for. */
export interface UngrantedMcps {
  /** It may file the grant change itself (orchestrators_set_grants). */
  canAsk: boolean;
  /** "Linear (linear)". */
  names: string[];
}

/** One line per provider for the turn's instructions. */
export const mcpInstructions = (
  summary: readonly McpProviderSummary[],
  dropped: number,
  isLead: boolean,
  ungranted: UngrantedMcps = { canAsk: false, names: [] }
): string => {
  const lines: string[] = [];
  if (summary.length > 0) {
    lines.push(
      "MCP tools (the workspace's connected services; call them directly as mcp__<service>__<tool>):"
    );
    for (const row of summary) {
      const count = row.read + row.write;
      let access = "read only";
      if (row.write > 0) {
        access =
          row.read > 0 ? `${row.read} read, ${row.write} write` : "write";
      }
      lines.push(
        `- ${row.providerName}: ${count} tool${count === 1 ? "" : "s"} (${access})`
      );
    }
    if (dropped > 0) {
      lines.push(
        `(${dropped} more granted tools left out this turn to keep context small.)`
      );
    }
    lines.push(
      "Use them to look things up and answer questions yourself (counts, errors, issues) instead of delegating to a worker. Never paste raw tool output into chat; answer in one short message."
    );
  }
  if (ungranted.names.length > 0) {
    lines.push(
      `Connected but not granted to you: ${ungranted.names.join(", ")}. ${
        ungranted.canAsk
          ? "When the work needs one, ask for it: handoff_call orchestrators_set_grants with your current grants (orchestrators_get) plus that one; a person approves it."
          : "When the work needs one, say which and ask a person to grant it."
      }`
    );
  }
  if (isLead) {
    lines.push(
      "Merging: merge_pull_request(agent, method?) merges a worker's ready (non-draft) PR with green CI. In Never ask mode call it directly: no approval, no confirmation, no waiting; never ask people to leave Never ask mode to merge. Otherwise its refusal says how to ask; never say you can't merge."
    );
  }
  return lines.length > 0 ? `\n\n---\n${lines.join("\n")}` : "";
};

/** Fits the specs to the per-turn byte budget (schemas then descriptions). */
export const fitTurnBudget = (
  specs: readonly McpToolSpec[]
): { dropped: number; specs: McpToolSpec[] } => {
  const kept: McpToolSpec[] = [];
  let used = 0;
  let dropped = 0;
  for (const spec of specs) {
    const inputSchema =
      spec.inputSchema.length > MCP_TURN_SCHEMA_MAX
        ? PERMISSIVE_SCHEMA
        : spec.inputSchema;
    const size = inputSchema.length + spec.description.length;
    if (used + size > MCP_TURN_BUDGET) {
      dropped += 1;
      continue;
    }
    used += size;
    kept.push({ ...spec, inputSchema });
  }
  return { specs: kept, dropped };
};

// ---- Reads ----------------------------------------------------------------------------

/** The orchestrator taking the turn: a specialist agent's, else the lead. */
const actingOrchestrator = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  agentKey: string | undefined
): Promise<Doc<"orchestrators"> | null> => {
  if (agentKey) {
    const agent = await findAgent(ctx, thread._id, agentKey);
    if (agent && isSpecialistOf(agent, thread)) {
      return await ctx.db.get("orchestrators", agent.orchestratorId);
    }
    return null;
  }
  return await ctx.db.get("orchestrators", thread.leadOrchestratorId);
};

type Connection = Doc<"integrationConnections">;

const workspaceConnections = async (
  ctx: QueryCtx,
  organizationId: string
): Promise<Connection[]> =>
  (
    await ctx.db
      .query("integrationConnections")
      .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
        q.eq("organizationId", organizationId).eq("scope", "workspace")
      )
      .take(MAX_CONNECTIONS)
  ).filter((row) => getIntegrationProvider(row.integrationId) !== null);

/** Healthy workspace connections with their cached tools (+ destructive hints). */
const grantConnections = async (
  ctx: QueryCtx,
  connections: readonly Connection[]
): Promise<
  (GrantConnection & { connectionId: Id<"integrationConnections"> })[]
> =>
  await Promise.all(
    connections
      .filter((row) => row.health === "healthy")
      .map(async (row) => {
        const cache = await ctx.db
          .query("integrationToolCache")
          .withIndex("by_connectionId", (q) => q.eq("connectionId", row._id))
          .first();
        return {
          connectionId: row._id,
          integrationId: row.integrationId,
          disabledTools: row.disabledTools,
          tools: cache?.tools ?? [],
        };
      })
  );

const turnToolValidator = v.object({
  bridgedName: v.string(),
  commands: v.optional(v.boolean()),
  connectionId: v.id("integrationConnections"),
  description: v.string(),
  destructive: v.optional(v.boolean()),
  integrationId: v.string(),
  inputSchema: v.string(),
  name: v.string(),
  providerName: v.string(),
  write: v.boolean(),
});

const turnToolsValidator = v.object({
  isLead: v.boolean(),
  tools: v.array(turnToolValidator),
  summary: v.array(
    v.object({
      integrationId: v.string(),
      providerName: v.string(),
      read: v.number(),
      write: v.number(),
    })
  ),
  dropped: v.number(),
  ungranted: v.object({ canAsk: v.boolean(), names: v.array(v.string()) }),
});
export type TurnTools = typeof turnToolsValidator.type;

/** The bridged spec of one effective tool (description + schema as sent). */
const toSpec = (
  item: EffectiveMcpTool,
  connectionId: Id<"integrationConnections">,
  providerName: string,
  storedSchema: string | undefined,
  extra: { destructive?: boolean }
): McpToolSpec => {
  const command = item.commands
    ? commandToolFor(item.integrationId, item.name)
    : undefined;
  if (command) {
    return {
      bridgedName: item.bridgedName,
      commands: true,
      connectionId,
      description: commandToolDescription(
        command.description,
        item.write,
        providerName
      ),
      ...extra,
      integrationId: item.integrationId,
      inputSchema: command.inputSchema,
      name: item.name,
      providerName,
      write: item.write,
    };
  }
  return {
    bridgedName: item.bridgedName,
    connectionId,
    description: mcpDescription(item, providerName),
    ...extra,
    integrationId: item.integrationId,
    // [token cost] sent on every step: documentation-only keys dropped.
    inputSchema: storedSchema
      ? compactStoredSchema(storedSchema)
      : PERMISSIVE_SCHEMA,
    name: item.name,
    providerName,
    write: item.write,
  };
};

/** Healthy connections with no grant, and whether it may ask for one itself. */
const ungrantedMcps = (
  self: Doc<"orchestrators">,
  grants: readonly McpGrant[],
  connections: readonly Pick<GrantConnection, "integrationId">[]
): UngrantedMcps => {
  const granted = new Set(grants.map((grant) => grant.integrationId));
  return {
    canAsk: handoffToolAllowed(handoffGrantFor(self), {
      kind: "write",
      name: "orchestrators_set_grants",
    }),
    names: connections
      .filter((row) => !granted.has(row.integrationId))
      .map(
        ({ integrationId }) =>
          `${getIntegrationProvider(integrationId)?.name ?? integrationId} (${integrationId})`
      ),
  };
};

/** The acting orchestrator's MCP tools for this turn (capped, with schemas). */
export const turnTools = internalQuery({
  args: { threadId: v.id("threads"), agentKey: v.optional(v.string()) },
  returns: turnToolsValidator,
  handler: async (ctx, { threadId, agentKey }): Promise<TurnTools> => {
    const empty = {
      isLead: !agentKey,
      tools: [],
      summary: [],
      dropped: 0,
      ungranted: { canAsk: false, names: [] },
    };
    const thread = await ctx.db.get("threads", threadId);
    const self = thread
      ? await actingOrchestrator(ctx, thread, agentKey)
      : null;
    if (!(thread && self)) {
      return empty;
    }
    const connections = await grantConnections(
      ctx,
      await workspaceConnections(ctx, thread.organizationId)
    );
    const grants = grantsFor(self, connections);
    const effective = effectiveMcpTools(grants, connections);
    const byIntegration = new Map(
      connections.map((row) => [row.integrationId, row.connectionId])
    );
    const specs: McpToolSpec[] = [];
    for (const item of effective.tools) {
      const connectionId = byIntegration.get(item.integrationId);
      const provider = getIntegrationProvider(item.integrationId);
      if (!(connectionId && provider)) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: capped (25) point reads.
      const schema = await ctx.db
        .query("integrationToolSchemas")
        .withIndex("by_connectionId_and_name", (q) =>
          q.eq("connectionId", connectionId).eq("name", item.name)
        )
        .first();
      specs.push(
        toSpec(item, connectionId, provider.name, schema?.inputSchema, {
          destructive: schema?.destructive,
        })
      );
    }
    const fitted = fitTurnBudget(specs);
    const summary = new Map<string, McpProviderSummary>();
    for (const spec of fitted.specs) {
      const row = summary.get(spec.integrationId) ?? {
        integrationId: spec.integrationId,
        providerName: spec.providerName,
        read: 0,
        write: 0,
      };
      if (spec.write) {
        row.write += 1;
      } else {
        row.read += 1;
      }
      summary.set(spec.integrationId, row);
    }
    return {
      isLead: self.isLead,
      tools: fitted.specs,
      summary: [...summary.values()],
      dropped: effective.dropped + fitted.dropped,
      ungranted: ungrantedMcps(self, grants, connections),
    };
  },
});

export interface McpWriteGate {
  approvalId: Id<"threadActivities"> | null;
  /** Why it has to ask (the tool's refusal), when the Ask me first gate asks. */
  askReason?: string;
  /** The permission mode (or the Ask me first gate) runs it without approval. */
  autonomous: boolean;
  pending: boolean;
  /** Plan only mode: writes are refused. */
  planMode?: boolean;
}

/** Whether a write tool may run now: the permission mode, or an unused `mcp_write` approval. */
export const writeGate = internalQuery({
  args: {
    threadId: v.id("threads"),
    agentKey: v.optional(v.string()),
    bridgedName: v.string(),
    integrationId: v.string(),
    name: v.string(),
    /** The call's `ask_first`: an Ask me first line, or "none". */
    askFirst: v.optional(v.string()),
    /** The server marks the tool destructive (always asks). */
    destructive: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<McpWriteGate> => {
    const thread = await ctx.db.get("threads", args.threadId);
    const self = thread
      ? await actingOrchestrator(ctx, thread, args.agentKey)
      : null;
    if (!(thread && self)) {
      return { autonomous: false, approvalId: null, pending: false };
    }
    const approvals = (
      await ctx.db
        .query("threadActivities")
        .withIndex("by_threadId_and_type_and_at", (q) =>
          q.eq("threadId", thread._id).eq("type", "approval")
        )
        .order("desc")
        .take(MAX_APPROVALS)
    ).filter(
      (row): row is Extract<Doc<"threadActivities">, { type: "approval" }> =>
        row.type === "approval"
    );
    const match = matchApproval(approvals, (row) =>
      isMcpWriteApproval(row.purpose, args)
    );
    const policy = permissionGate(
      await threadPermissionOf(ctx, thread),
      "mcp_write"
    );
    if (policy !== "ask_first") {
      return {
        autonomous: policy === "allow",
        planMode: policy === "refuse",
        approvalId: match.approvalId,
        pending: match.pending,
      };
    }
    const lines = await workspaceAskFirst(ctx, thread.organizationId);
    const alwaysAsks =
      args.destructive === true || mcpWriteAlwaysAsks(args.name);
    const check = askFirstCheck({ declared: args.askFirst, lines, alwaysAsks });
    return {
      autonomous: !check.ask,
      planMode: false,
      ...(check.ask
        ? {
            askReason: askFirstRefusal(
              `${args.bridgedName} (it changes the service)`,
              lines,
              alwaysAsks
            ),
          }
        : {}),
      approvalId: match.approvalId,
      pending: match.pending,
    };
  },
});

/** An approval purpose that unlocks this MCP write tool. */
export const isMcpWriteApproval = (
  purpose: unknown,
  target: { bridgedName: string; integrationId: string; name: string }
): boolean => {
  if (typeof purpose !== "object" || purpose === null) {
    return false;
  }
  const { kind, tool: approved } = purpose as {
    kind?: unknown;
    tool?: unknown;
  };
  return (
    kind === "mcp_write" &&
    typeof approved === "string" &&
    approvalNamesTool(approved, target)
  );
};

export const markUsed = internalMutation({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    if (await ctx.db.get("integrationConnections", connectionId)) {
      await ctx.db.patch("integrationConnections", connectionId, {
        lastUsedAt: Date.now(),
      });
    }
    return null;
  },
});

// ---- "Used by" (MCPs page) -----------------------------------------------------------

const usageValidator = v.array(
  v.object({
    integrationId: v.string(),
    orchestrators: v.array(
      v.object({
        name: v.string(),
        slug: v.string(),
        mode: mcpGrantModeValidator,
      })
    ),
    roles: v.array(v.object({ name: v.string(), slug: v.string() })),
  })
);

/**
 * Per integration: the orchestrators that may call it (default grants
 * included) and the worker roles that list it. Any member can read it.
 */
export const usage = query({
  args: {},
  returns: usageValidator,
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const connections = (
      await workspaceConnections(ctx, actor.organizationId)
    ).filter((row) => row.health === "healthy");
    const [orchestrators, roles] = await Promise.all([
      activeOrchestrators(ctx, actor.organizationId),
      activeRoles(ctx, actor.organizationId),
    ]);
    const rows = new Map<
      string,
      {
        orchestrators: { mode: McpGrantMode; name: string; slug: string }[];
        roles: { name: string; slug: string }[];
      }
    >();
    const rowFor = (integrationId: string) => {
      let row = rows.get(integrationId);
      if (!row) {
        row = { orchestrators: [], roles: [] };
        rows.set(integrationId, row);
      }
      return row;
    };
    for (const orchestrator of orchestrators) {
      for (const grant of grantsFor(orchestrator, connections)) {
        rowFor(grant.integrationId).orchestrators.push({
          name: orchestrator.name,
          slug: orchestrator.slug,
          mode: grant.mode,
        });
      }
    }
    for (const role of roles.slice(0, MAX_USAGE_ROLES)) {
      for (const integrationId of role.integrationIds) {
        rowFor(integrationId).roles.push({ name: role.name, slug: role.slug });
      }
    }
    return [...rows.entries()].map(([integrationId, row]) => ({
      integrationId,
      ...row,
    }));
  },
});

// ---- Calls (actions) -------------------------------------------------------------------

/** Tool output isn't validated against outputSchema (no codegen in V8). */
const noValidation: jsonSchemaValidator = {
  getValidator<T>(): JsonSchemaValidator<T> {
    return (input) => ({
      valid: true,
      data: input as T,
      errorMessage: undefined,
    });
  },
};

export class McpTimeoutError extends Error {}

const withTimeout = async <T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => void
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new McpTimeoutError(`timed out after ${ms / 1000}s`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

const isUnauthorized = (error: unknown) =>
  error instanceof StreamableHTTPError && error.code === 401;

export interface CallOutcome {
  isError: boolean;
  /** The result's structuredContent, when the tool sent one. */
  structured?: unknown;
  text: string;
}

/** One tools/call on the provider's server (connect, call, close). */
const callServerTool = async (
  serverUrl: string,
  accessToken: string,
  name: string,
  args: Record<string, unknown>
): Promise<CallOutcome> => {
  const client = new Client(CLIENT_INFO, { jsonSchemaValidator: noValidation });
  const transport = new StreamableHTTPClientTransport(new URL(serverUrl), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const run = async () => {
    await client.connect(transport, { timeout: MCP_CALL_TIMEOUT_MS });
    const result = await client.callTool({ name, arguments: args }, undefined, {
      timeout: MCP_CALL_TIMEOUT_MS,
    });
    return {
      isError: result.isError === true,
      text: resultText(result),
      ...(result.structuredContent === undefined
        ? {}
        : { structured: result.structuredContent }),
    };
  };
  try {
    return await withTimeout(run(), MCP_CALL_TIMEOUT_MS, () => {
      client.close().catch(() => undefined);
    });
  } finally {
    await client.close().catch(() => undefined);
  }
};

/** tools/call with the connection's token; refreshes once on a 401. */
export const callWithToken = async (
  ctx: ActionCtx,
  spec: Pick<
    McpToolSpec,
    "connectionId" | "integrationId" | "name" | "providerName"
  >,
  args: Record<string, unknown>
): Promise<CallOutcome & { token: string }> => {
  const provider = getIntegrationProvider(spec.integrationId);
  if (!provider) {
    throw new Error(`${spec.providerName} isn't available.`);
  }
  const token = await accessTokenFor(ctx, spec.connectionId);
  try {
    return {
      ...(await callServerTool(serverUrlOf(provider), token, spec.name, args)),
      token,
    };
  } catch (error) {
    if (
      !(isUnauthorized(error) && (await canRefresh(ctx, spec.connectionId)))
    ) {
      if (isUnauthorized(error)) {
        await ctx.runMutation(internal.integrationTokens.markAuthExpired, {
          connectionId: spec.connectionId,
        });
        throw new Error(
          `${provider.name} authorization expired; someone needs to reconnect it on the MCPs page.`,
          { cause: error }
        );
      }
      throw error;
    }
    const fresh = await accessTokenFor(ctx, spec.connectionId, {
      forceRefresh: true,
    });
    return {
      ...(await callServerTool(serverUrlOf(provider), fresh, spec.name, args)),
      token: fresh,
    };
  }
};

export interface McpBridgeOptions {
  agentKey?: string;
  /** Live progress ("Using Sentry · search_issues"); best effort. */
  report: (label: string) => void;
  threadId: Id<"threads">;
  /** How long the turn may still run (orchestratorLive createTurnClock). */
  timeLeft?: () => number;
  turn: TurnState;
}

export type McpToolResult =
  | { ok: true; result: string; truncated?: boolean }
  | { error: string; ok: false };

const toolArgs = (input: unknown): Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};

/** The Handoff-only `ask_first` field, taken off before the service sees the call. */
export const splitAskFirst = (
  input: Record<string, unknown>
): { args: Record<string, unknown>; askFirst?: string } => {
  const { [ASK_FIRST_FIELD]: declared, ...args } = input;
  return typeof declared === "string" && declared.trim()
    ? { args, askFirst: declared.trim() }
    : { args };
};

/**
 * A write tool's schema with `ask_first` added: the call's answer to the
 * person's Ask me first list (threadPermissions.askFirstCheck).
 */
export const withAskFirst = (
  schema: Record<string, unknown>
): Record<string, unknown> => {
  const { properties } = schema;
  if (typeof properties !== "object" || properties === null) {
    return schema;
  }
  return {
    ...schema,
    properties: {
      ...(properties as Record<string, unknown>),
      [ASK_FIRST_FIELD]: {
        type: "string",
        description: `The person's Ask me first line this falls under, or "${ASK_FIRST_NONE}". Left out, it asks.`,
      },
    },
  };
};

/** A command runner's call whose command only reads (mcpCommandTools.ts). */
const isReadCommandCall = (
  spec: McpToolSpec,
  args: Record<string, unknown>
): boolean =>
  spec.commands === true &&
  commandToolFor(spec.integrationId, spec.name)?.isRead(args) === true;

/** A command a read-only grant may not run. */
export const readOnlyCommandRefusal = (spec: McpToolSpec): string =>
  `That ${spec.providerName} command would change ${spec.providerName}, and your access to it is read only. Use a lookup (search, info, schema, or call a list/get/query tool), or ask a person to grant Read & write on your config page.`;

const writeRefusal = (spec: McpToolSpec, gate: McpWriteGate): string => {
  if (gate.pending) {
    return "An approval for this write is still pending. Call wait until someone answers.";
  }
  const purpose = `Use purpose {kind: "mcp_write", tool: "${spec.bridgedName}"}; approvals for other things don't count.`;
  return gate.askReason
    ? `${gate.askReason} ${purpose}`
    : `${spec.bridgedName} changes ${spec.providerName}: ask with request_approval first, then wait. ${purpose}`;
};

/**
 * The write gate for one call: null to go ahead (with the approval to
 * consume, if any), or the refusal text.
 */
const passWriteGate = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  spec: McpToolSpec,
  askFirst: string | undefined
): Promise<{ approvalId: Id<"threadActivities"> | null } | string> => {
  const gate: McpWriteGate = await ctx.runQuery(
    internal.orchestratorMcp.writeGate,
    {
      threadId: options.threadId,
      agentKey: options.agentKey,
      bridgedName: spec.bridgedName,
      integrationId: spec.integrationId,
      name: spec.name,
      ...(askFirst ? { askFirst } : {}),
      ...(spec.destructive ? { destructive: true } : {}),
    }
  );
  if (gate.planMode) {
    return planModeRefusal(
      `${spec.bridgedName} (it changes ${spec.providerName})`
    );
  }
  if (!(gate.autonomous || gate.approvalId)) {
    return writeRefusal(spec, gate);
  }
  return { approvalId: gate.autonomous ? null : gate.approvalId };
};

/** After a write ran: consume its approval and post the compact event. */
const recordWrite = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  spec: McpToolSpec,
  approvalId: Id<"threadActivities"> | null
) => {
  if (approvalId) {
    await ctx.runMutation(internal.threadOps.consumeApproval, {
      activityId: approvalId,
    });
  }
  await ctx.runMutation(internal.threadOps.addEvent, {
    threadId: options.threadId,
    kind: "status",
    text: `used ${spec.providerName} · ${spec.name}`,
    actorKey: options.agentKey,
  });
  // On the Activity timeline, saying plainly it can't be taken back.
  await recordOutcome(
    ctx,
    {
      threadId: options.threadId,
      ...(options.agentKey ? { agentKey: options.agentKey } : {}),
    },
    spec.bridgedName,
    {
      changed: true,
      result: null,
      activity: serviceEntry(spec.providerName, spec.name),
    }
  );
};

const UNDERSCORES = /_+/gu;

/**
 * The live line for one MCP call: "Using PostHog · execute-sql" (a command
 * runner shows its command), "Using Sentry · search issues".
 */
export const mcpLiveLabel = (
  spec: Pick<
    McpToolSpec,
    "commands" | "integrationId" | "name" | "providerName"
  >,
  input: unknown
): string => {
  const command = spec.commands
    ? commandToolFor(spec.integrationId, spec.name)?.label(input)
    : null;
  const what = command ?? spec.name.replace(UNDERSCORES, " ").trim();
  return `Using ${spec.providerName} · ${what || spec.name}`;
};

/** Runs one bridged MCP call (gate, call, record); never throws. */
export const runMcpTool = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  spec: McpToolSpec,
  input: unknown
): Promise<McpToolResult> => {
  options.turn.toolCalls.push(spec.bridgedName);
  options.report(mcpLiveLabel(spec, input));
  const { args, askFirst } = splitAskFirst(toolArgs(input));
  const readCall = isReadCommandCall(spec, args);
  if (spec.commands && !(readCall || spec.write)) {
    return { ok: false, error: readOnlyCommandRefusal(spec) };
  }
  // A command runner's read commands skip the write gate.
  const gated = spec.write && !readCall;
  try {
    const gate = gated
      ? await passWriteGate(ctx, options, spec, askFirst)
      : null;
    if (typeof gate === "string") {
      return { ok: false, error: gate };
    }
    const outcome = await callWithToken(ctx, spec, args);
    const text = scrubSecrets(outcome.text, [outcome.token]);
    await ctx.runMutation(internal.orchestratorMcp.markUsed, {
      connectionId: spec.connectionId,
    });
    if (outcome.isError) {
      return {
        ok: false,
        error: clipText(
          `${spec.providerName}: ${text || "the tool failed."}`,
          MCP_ERROR_MAX
        ),
      };
    }
    if (gate) {
      await recordWrite(ctx, options, spec, gate.approvalId);
    }
    const truncated = text.length > MCP_RESULT_MAX;
    return {
      ok: true,
      result: clipText(text || "(no output)", MCP_RESULT_MAX),
      ...(truncated ? { truncated: true } : {}),
    };
  } catch (error) {
    const message =
      error instanceof McpTimeoutError
        ? `${spec.providerName} didn't answer in ${MCP_CALL_TIMEOUT_MS / 1000}s.`
        : toolErrorMessage(error);
    console.warn(`orchestrator MCP ${spec.bridgedName} failed: ${message}`);
    return {
      ok: false,
      error: clipText(scrubSecrets(message, []), MCP_ERROR_MAX),
    };
  }
};

/**
 * The turn's MCP tools as AI SDK tools, plus the instructions block that
 * lists them (and the merge rule for the lead). Never throws: a failure to
 * load leaves the turn with no MCP tools.
 */
export const buildMcpTools = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  /** Already loading (`loadTurnTools`). */
  loading: Promise<TurnTools>
): Promise<{ instructions: string; tools: ToolSet }> => {
  let loaded: TurnTools;
  try {
    loaded = await loading;
  } catch (error) {
    console.warn(
      `orchestrator MCP tools not loaded: ${error instanceof Error ? error.message : String(error)}`
    );
    return {
      tools: {},
      instructions: mcpInstructions([], 0, !options.agentKey),
    };
  }
  const tools: ToolSet = {};
  for (const spec of loaded.tools) {
    const schema = parseStoredSchema(spec.inputSchema);
    tools[spec.bridgedName] = aiTool({
      description: spec.description,
      inputSchema: jsonSchema(spec.write ? withAskFirst(schema) : schema),
      execute: async (input: unknown) =>
        await runMcpTool(ctx, options, spec, input),
    });
  }
  return {
    tools,
    instructions: mcpInstructions(
      loaded.summary,
      loaded.dropped,
      loaded.isLead,
      loaded.ungranted
    ),
  };
};
