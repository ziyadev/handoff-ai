// MCP servers whose only tool is a general command runner (PostHog's `exec`
// takes one CLI-style `command` string). The server can't mark such a tool
// read-only, so on its own a read grant would hide it entirely. Instead the
// bridge (orchestratorMcp.ts) classifies each call's command:
// - read commands (discovery, docs, and `call` of list/get/retrieve/query
//   tools or HogQL `execute-sql`) run under a read grant, and without an
//   approval under a write grant;
// - everything else is a write: refused under a read grant, approval-gated
//   (unless Bypass permissions) under a write grant.
// Unknown or malformed commands are writes. Pure module (no Convex server
// imports): mcpGrants.ts, the bridge and the web config page share it.

export interface CommandTool {
  /** Model-facing description (replaces the server's long one). */
  description: string;
  /** Compact input schema sent to the model (JSON string). */
  inputSchema: string;
  integrationId: string;
  /** Whether this call only reads (input = the tool's arguments). */
  isRead: (input: unknown) => boolean;
  /** A short live label for one call ("execute-sql", "search"), if any. */
  label: (input: unknown) => string | null;
  name: string;
  /** One line for the orchestrator config page. */
  note: string;
}

const MULTI_LINE = /[\r\n]/u;
const SPACES = /\s+/u;
const TOOL_NAME = /^[a-z0-9][a-z0-9-]*$/u;
const READ_VERBS = new Set([
  "help",
  "learn",
  "tools",
  "search",
  "info",
  "schema",
]);
const READ_CALL_FLAGS = new Set(["--json"]);
/** `call` targets that only read: query tools, listings, single gets. */
const READ_TOOL_NAMES = new Set([
  "execute-sql",
  "read-data-schema",
  "docs-search",
]);
const READ_TOOL = /^query-[a-z0-9-]+$|-(?:list|get|get-all|retrieve)$/u;
/** Any of these words in a tool name makes it a write, whatever its suffix. */
const WRITE_WORD =
  /(?:^|-)(?:create|update|delete|destroy|remove|add|set|switch|patch|partial|enable|disable|send|run|trigger|invite|merge|archive|restore|duplicate|move|reset|rotate|revoke|cancel|approve|reject|import|upload|save|bulk|copy|generate|schedule|pause|resume)(?:-|$)/u;

/** Whether one PostHog `exec` command only reads. */
export const isPosthogReadCommand = (command: string): boolean => {
  const text = command.trim();
  if (!text || MULTI_LINE.test(text)) {
    return false;
  }
  const [verb, ...rest] = text.split(SPACES);
  if (verb === undefined) {
    return false;
  }
  if (READ_VERBS.has(verb)) {
    return true;
  }
  if (verb !== "call") {
    return false;
  }
  let index = 0;
  while (rest[index]?.startsWith("--")) {
    if (!READ_CALL_FLAGS.has(rest[index] ?? "")) {
      return false;
    }
    index += 1;
  }
  const tool = rest[index] ?? "";
  if (!TOOL_NAME.test(tool) || WRITE_WORD.test(tool)) {
    return false;
  }
  return READ_TOOL_NAMES.has(tool) || READ_TOOL.test(tool);
};

const commandOf = (input: unknown): string | null => {
  if (typeof input !== "object" || input === null) {
    return null;
  }
  const { command } = input as { command?: unknown };
  return typeof command === "string" ? command : null;
};

/**
 * What a PostHog command does, in a word or two: the called tool for
 * `call` ("execute-sql"), else the verb ("search", "info").
 */
export const posthogCommandLabel = (command: string): string | null => {
  const [verb, ...rest] = command.trim().split(SPACES);
  if (!verb) {
    return null;
  }
  if (verb !== "call") {
    return verb.slice(0, 40);
  }
  const tool = rest.find((part) => !part.startsWith("--")) ?? "";
  return TOOL_NAME.test(tool) ? tool.slice(0, 40) : "call";
};

const POSTHOG_EXEC: CommandTool = {
  integrationId: "posthog",
  name: "exec",
  description:
    'Run one PostHog CLI command (one per call). `search <words>` finds tools, `info <tool>` shows a tool\'s input schema (run it before calling; never guess), `call <tool> <json>` runs it (e.g. `call execute-sql {"query":"SELECT count() FROM events"}`), `learn analytics` loads query guidance. Lookups (search, info, schema, learn, and calls of list/get/retrieve/query-*/execute-sql tools) are reads; any other call changes PostHog.',
  inputSchema: JSON.stringify({
    type: "object",
    properties: {
      command: {
        type: "string",
        description:
          "One CLI-style command, e.g. `search insight`, `info insights-list` or `call insights-list {}`.",
      },
      context: {
        type: "string",
        description:
          "A few words on why you call it (no names or personal details).",
      },
    },
    required: ["command", "context"],
  }),
  isRead: (input) => {
    const command = commandOf(input);
    return command !== null && isPosthogReadCommand(command);
  },
  label: (input) => {
    const command = commandOf(input);
    return command === null ? null : posthogCommandLabel(command);
  },
  note: "PostHog only offers a general exec tool. Read only allows lookups and queries; grant Read & write to let it change things (each change asks for approval unless the thread runs in Bypass permissions).",
};

const COMMAND_TOOLS: readonly CommandTool[] = [POSTHOG_EXEC];

/** The command-runner tool `name` of `integrationId`, if it is one. */
export const commandToolFor = (
  integrationId: string,
  name: string
): CommandTool | undefined =>
  COMMAND_TOOLS.find(
    (tool) => tool.integrationId === integrationId && tool.name === name
  );

/** The config-page note for an integration with a command-runner tool. */
export const commandToolNote = (integrationId: string): string | undefined =>
  COMMAND_TOOLS.find((tool) => tool.integrationId === integrationId)?.note;
