import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";
import { getIntegrationProvider } from "./integrationProviders";
import { commandToolFor } from "./mcpCommandTools";

// Per-orchestrator MCP grants: which of the workspace's MCP connections an
// orchestrator may call during its turns, and how far (read-only tools, every
// enabled tool, or a custom allow-list). Pure module (no Convex server
// imports) so tests exercise the rules directly; orchestratorMcp.ts applies
// them each turn and teamModel.ts stores them on `orchestrators.mcpGrants`.
//
// Effective tools = the connection's enabled tools (the workspace's
// `disabledTools` is a hard ceiling) ∩ the grant:
// - read   -> tools the server marks read-only (`readOnlyHint: true`), plus
//             command-runner tools (mcpCommandTools.ts, e.g. PostHog `exec`)
//             limited to their read commands
// - write  -> every enabled tool
// - custom -> the listed tools that are still enabled
// A lead without `mcpGrants` gets `read` on every healthy workspace
// connection; specialists get nothing until granted.
//
// The built-in "handoff" entry (docs/handoff-mcp-design.md, WP3) grants the
// Handoff workspace tools (handoffTools/, reached through handoff_call). It
// has no provider row and is never an MCP connection: `grantsFor` leaves it
// out and `handoffGrantFor` reads it. Defaults when absent: the lead gets
// `write` (reads run, writes go through approval), specialists get `read`.
// `off` exists for this entry only (an MCP is off by having no grant).

export const MAX_MCP_GRANTS = 20;
export const MAX_GRANT_TOOLS = 200;
/** MCP tools exposed per turn (schemas are re-sent on every model step). */
export const MAX_MCP_TOOLS_PER_TURN = 25;
/** Characters of tool description sent to the model. */
export const MCP_DESCRIPTION_MAX = 200;
/** Serialized input schema per tool in a turn; bigger ones go permissive. */
export const MCP_TURN_SCHEMA_MAX = 4000;
/** Serialized schemas + descriptions per turn; tools past it are dropped. */
export const MCP_TURN_BUDGET = 40_000;
/** Provider tool names are capped at this (MCP names are short in practice). */
const TOOL_NAME_MAX = 128;
/** Function names the model APIs accept: ^[a-zA-Z0-9_-]{1,64}$. */
export const MCP_TOOL_NAME_MAX = 64;
const MCP_PREFIX = "mcp__";
const SEPARATOR = "__";
const HASH_LENGTH = 6;

export const mcpGrantModeValidator = v.union(
  v.literal("read"),
  v.literal("write"),
  v.literal("custom"),
  /** The Handoff workspace entry only: no Handoff tools at all. */
  v.literal("off")
);
export const mcpGrantValidator = v.object({
  /** Provider id (integrationProviders.ts), e.g. "github". */
  integrationId: v.string(),
  /** Orchestrators only use workspace-shared connections. */
  connectionScope: v.literal("workspace"),
  mode: mcpGrantModeValidator,
  /** `custom` only: the allowed tool names. */
  tools: v.optional(v.array(v.string())),
});
export type McpGrant = Infer<typeof mcpGrantValidator>;
export type McpGrantMode = Infer<typeof mcpGrantModeValidator>;

const invalid = (message: string) =>
  new ConvexError({ code: "invalid", message });

/** The built-in grant entry for the Handoff workspace tools. */
export const HANDOFF_GRANT_ID = "handoff";

export const isHandoffGrant = (grant: Pick<McpGrant, "integrationId">) =>
  grant.integrationId === HANDOFF_GRANT_ID;

/** Validates and normalizes `orchestrators.mcpGrants` (unique providers, capped lists). */
export const checkMcpGrants = (grants: readonly McpGrant[]): McpGrant[] => {
  if (grants.length > MAX_MCP_GRANTS) {
    throw new ConvexError({
      code: "limit",
      message: `At most ${MAX_MCP_GRANTS} MCP grants.`,
    });
  }
  const seen = new Set<string>();
  return grants.map((grant) => {
    const integrationId = grant.integrationId.trim();
    const handoff = integrationId === HANDOFF_GRANT_ID;
    if (!(handoff || getIntegrationProvider(integrationId))) {
      throw invalid(`Unknown MCP "${integrationId}".`);
    }
    if (grant.mode === "off" && !handoff) {
      throw invalid("Turn an MCP off by removing its grant.");
    }
    if (seen.has(integrationId)) {
      throw invalid("Each MCP can be granted once.");
    }
    seen.add(integrationId);
    if (grant.mode !== "custom") {
      return { integrationId, connectionScope: "workspace", mode: grant.mode };
    }
    const tools = [
      ...new Set((grant.tools ?? []).map((name) => name.trim())),
    ].filter((name) => name.length > 0);
    if (tools.length > MAX_GRANT_TOOLS) {
      throw new ConvexError({
        code: "limit",
        message: `At most ${MAX_GRANT_TOOLS} tools per MCP.`,
      });
    }
    if (tools.some((name) => name.length > TOOL_NAME_MAX)) {
      throw invalid("A tool name is too long.");
    }
    return {
      integrationId,
      connectionScope: "workspace",
      mode: "custom",
      tools,
    };
  });
};

export interface GrantableTool {
  description?: string;
  /** MCP annotations.destructiveHint. */
  destructive?: boolean;
  name: string;
  /** MCP annotations.readOnlyHint (absent = unknown, treated as a write). */
  readOnly?: boolean;
  title?: string;
}

export interface GrantConnection {
  disabledTools: readonly string[];
  integrationId: string;
  tools: readonly GrantableTool[];
}

/** Tools without `readOnlyHint: true` count as writes (the conservative reading). */
export const isWriteTool = (tool: Pick<GrantableTool, "readOnly">): boolean =>
  tool.readOnly !== true;

/**
 * The MCP grants that apply: stored ones, else read-all for the lead, none
 * for specialists. The Handoff workspace entry is never among them.
 */
export const grantsFor = (
  orchestrator: { isLead: boolean; mcpGrants?: readonly McpGrant[] },
  connections: readonly Pick<GrantConnection, "integrationId">[]
): McpGrant[] => {
  if (orchestrator.mcpGrants) {
    return orchestrator.mcpGrants.filter((grant) => !isHandoffGrant(grant));
  }
  if (!orchestrator.isLead) {
    return [];
  }
  return connections.map((connection) => ({
    integrationId: connection.integrationId,
    connectionScope: "workspace" as const,
    mode: "read" as const,
  }));
};

// ---- Handoff workspace grant ---------------------------------------------------------

/** Handoff tool areas every grant but `off` allows (handoffToolAllowed). */
const MEMORY_AREAS: ReadonlySet<string> = new Set(["memory", "skill"]);

export interface HandoffGrant {
  mode: McpGrantMode;
  /** `custom`: the allowed Handoff tool names. */
  tools: string[];
}

/** The Handoff workspace grant in effect (stored, else the lead/specialist default). */
export const handoffGrantFor = (orchestrator: {
  isLead: boolean;
  mcpGrants?: readonly McpGrant[];
}): HandoffGrant => {
  const stored = orchestrator.mcpGrants?.find(isHandoffGrant);
  if (stored) {
    return { mode: stored.mode, tools: [...(stored.tools ?? [])] };
  }
  return { mode: orchestrator.isLead ? "write" : "read", tools: [] };
};

/** Whether the grant lets the orchestrator call a Handoff tool of this kind. */
export const handoffToolAllowed = (
  grant: HandoffGrant,
  tool: { area?: string; kind: string; name: string }
): boolean => {
  // Its own memory and skills (handoffTools/memory.ts) are the
  // orchestrator's notes, not workspace changes: any grant but off.
  if (tool.area !== undefined && MEMORY_AREAS.has(tool.area)) {
    return grant.mode !== "off";
  }
  switch (grant.mode) {
    case "off":
      return false;
    case "read":
      return tool.kind === "read";
    case "write":
      return true;
    default:
      return grant.tools.includes(tool.name);
  }
};

/** One grant applied to its connection (the workspace ceiling first). */
export const grantedTools = (
  grant: McpGrant,
  connection: GrantConnection
): GrantableTool[] => {
  const disabled = new Set(connection.disabledTools);
  const enabled = connection.tools.filter((tool) => !disabled.has(tool.name));
  switch (grant.mode) {
    case "read":
      return enabled.filter(
        (tool) =>
          !isWriteTool(tool) ||
          commandToolFor(connection.integrationId, tool.name) !== undefined
      );
    case "write":
      return enabled;
    case "off":
      return [];
    default: {
      const allowed = new Set(grant.tools ?? []);
      return enabled.filter((tool) => allowed.has(tool.name));
    }
  }
};

const UNSAFE_NAME_CHARS = /[^A-Za-z0-9_-]+/gu;
const EDGE_UNDERSCORES = /^_+|_+$/gu;

const sanitize = (value: string) =>
  value.replace(UNSAFE_NAME_CHARS, "_").replace(EDGE_UNDERSCORES, "");

const HASH_MODULUS = 2_147_483_647;
const HASH_BASE = 31;

/** Polynomial string hash, base 36: a short stable suffix for clipped names. */
const shortHash = (value: string): string => {
  let hash = 7;
  for (const char of value) {
    hash = (hash * HASH_BASE + (char.codePointAt(0) ?? 0)) % HASH_MODULUS;
  }
  return hash.toString(36).padStart(HASH_LENGTH, "0").slice(-HASH_LENGTH);
};

/**
 * The model-facing name of a provider tool: `mcp__<integration>__<tool>`,
 * only [A-Za-z0-9_-], at most 64 chars (long names are clipped and keep a
 * hash of the original so they stay unique).
 */
export const mcpToolName = (integrationId: string, tool: string): string => {
  const prefix = `${MCP_PREFIX}${sanitize(integrationId) || "mcp"}${SEPARATOR}`;
  const name = sanitize(tool) || "tool";
  const full = `${prefix}${name}`;
  if (full.length <= MCP_TOOL_NAME_MAX) {
    return full;
  }
  const room = MCP_TOOL_NAME_MAX - prefix.length - HASH_LENGTH - 1;
  return `${prefix}${name.slice(0, Math.max(1, room))}_${shortHash(`${integrationId}/${tool}`)}`.slice(
    0,
    MCP_TOOL_NAME_MAX
  );
};

const LOOKUP_TOOL = /^(?:search|query|list|find|execute_sql|run_query)/iu;
const GET_TOOL = /^(?:get|read|fetch|describe)/iu;

/**
 * Which tools win when the per-turn cap bites: searches and listings first
 * (they answer most questions), then single-item reads, then the rest.
 */
export const toolPriority = (name: string): number => {
  if (LOOKUP_TOOL.test(name)) {
    return 0;
  }
  return GET_TOOL.test(name) ? 1 : 2;
};

/** Grant tools in cap order: custom lists keep their order, others by priority. */
const rankTools = (
  grant: McpGrant,
  tools: GrantableTool[]
): GrantableTool[] => {
  if (grant.mode === "custom") {
    const order = new Map((grant.tools ?? []).map((name, i) => [name, i]));
    // `tools` is a fresh array from grantedTools; sort it in place.
    return tools.sort(
      (a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0)
    );
  }
  return tools.sort((a, b) => toolPriority(a.name) - toolPriority(b.name));
};

export interface EffectiveMcpTool extends GrantableTool {
  /** The name the model calls (`mcp__sentry__search_issues`). */
  bridgedName: string;
  /**
   * A command runner (mcpCommandTools.ts): each call is classified. Read
   * commands always run; others need `write` (and its approval gate).
   */
  commands?: boolean;
  integrationId: string;
  /** May change the service (approval-gated unless Bypass permissions). */
  write: boolean;
}

export interface EffectiveMcpTools {
  /** Granted tools left out by the per-turn cap. */
  dropped: number;
  tools: EffectiveMcpTool[];
}

/**
 * Every tool the orchestrator may call this turn, in grant order (then by
 * toolPriority, else the server's order), capped at `cap`. Grants for missing connections are
 * skipped.
 */
export const effectiveMcpTools = (
  grants: readonly McpGrant[],
  connections: readonly GrantConnection[],
  cap: number = MAX_MCP_TOOLS_PER_TURN
): EffectiveMcpTools => {
  const byId = new Map(connections.map((row) => [row.integrationId, row]));
  const tools: EffectiveMcpTool[] = [];
  const names = new Set<string>();
  let dropped = 0;
  for (const grant of grants) {
    const connection = byId.get(grant.integrationId);
    if (!connection) {
      continue;
    }
    for (const tool of rankTools(grant, grantedTools(grant, connection))) {
      const bridgedName = mcpToolName(grant.integrationId, tool.name);
      if (names.has(bridgedName)) {
        continue;
      }
      if (tools.length >= cap) {
        dropped += 1;
        continue;
      }
      names.add(bridgedName);
      const commands =
        commandToolFor(grant.integrationId, tool.name) !== undefined;
      tools.push({
        ...tool,
        integrationId: grant.integrationId,
        bridgedName,
        // A read grant only reaches a write tool through its read commands.
        write: grant.mode !== "read" && isWriteTool(tool),
        ...(commands ? { commands } : {}),
      });
    }
  }
  return { tools, dropped };
};

/** Whether an `mcp_write` approval's `tool` names this call (bridged or raw name). */
export const approvalNamesTool = (
  approved: string,
  tool: { bridgedName: string; integrationId: string; name: string }
): boolean => {
  const wanted = approved.trim();
  return (
    wanted === tool.bridgedName ||
    wanted === tool.name ||
    wanted === `${tool.integrationId}/${tool.name}` ||
    wanted === `${tool.integrationId}.${tool.name}`
  );
};
