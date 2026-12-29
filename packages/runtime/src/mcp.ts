/**
 * Workspace MCP servers for harness turns (pure; tests import it).
 *
 * Convex sends `mcpServers` on `/run/start` (and fresh ones on
 * `/run/message`, since OAuth access tokens expire): remote streamable-HTTP
 * servers with a bearer header and the tools the role may use. Before every
 * turn the session writes the CLI's MCP config inside the container (mode
 * 600, outside the git work tree) and passes the CLI's flag; after the turn
 * the files are deleted again.
 *
 * - Claude Code 2.1.329: `--mcp-config=<file> --strict-mcp-config`, file
 *   `{"mcpServers":{name:{type:"http",url,headers}}}`; blocked tools via
 *   `--disallowedTools=mcp__<name>__<tool>,…` (deny rules hold under
 *   `--dangerously-skip-permissions`; there is no allow-only mode then).
 * - Copilot CLI 1.0.114: `--additional-mcp-config=@<file>`, file
 *   `{"mcpServers":{name:{type:"http",url,headers,tools:[…]}}}` (`tools` is
 *   an allow list, `["*"]` = all) plus `--deny-tool=<name>(<tool>)`.
 * - Cursor CLI: `~/.cursor/mcp.json` `{"mcpServers":{name:{url,headers}}}`
 *   and `--approve-mcps`; blocked tools as `Mcp(<name>:<tool>)` deny rules
 *   merged into `~/.cursor/cli-config.json`.
 * - Codex CLI 0.171.0 (desktop app only): `-c mcp_servers.<name>.url=…`,
 *   headers through `env_http_headers` (values in env vars, never on the
 *   command line), `enabled_tools` / `disabled_tools`. No file.
 * - Antigravity CLI (desktop app only): `~/.gemini/config/mcp_config.json`
 *   (its global config, in the run's own home) `{"mcpServers":{name:
 *   {serverUrl,headers,enabledTools,disabledTools}}}`; plan mode allows the
 *   listed tools with `--settings {"permissions":{"allow":["mcp(name/tool)"]}}`.
 * - Gemini CLI 0.74.1 (desktop app only): a system settings file
 *   (`GEMINI_CLI_SYSTEM_SETTINGS_PATH`, it overrides every other settings
 *   file) `{"mcpServers":{name:{httpUrl,headers,trust,includeTools,
 *   excludeTools}}}`, and `--allowed-mcp-server-names` so a repository's
 *   own `.gemini/settings.json` servers never load.
 */
import type { Parsed } from "./repo-prep-spec.ts";
import { AGENT_HOME, WORKDIR } from "./repo-prep-spec.ts";
import type { RunHarnessId } from "./types.ts";

export interface McpServer {
  /** Tools the role may call (absent = every tool the server lists). */
  allowedTools?: string[];
  /** Tools the role must not call (known tools outside `allowedTools`). */
  deniedTools?: string[];
  headers: Record<string, string>;
  /** Short id, also the CLI's server name (`mcp__<name>__<tool>`). */
  name: string;
  /**
   * How long one tool call may take, where the CLI has a per-server limit
   * (Codex `tool_timeout_sec`, Gemini `timeout`): the browser's sign-in
   * request waits for the person.
   */
  toolTimeoutMs?: number;
  url: string;
}

export const MAX_MCP_SERVERS = 10;
const MAX_HEADERS = 8;
const MAX_HEADER_VALUE_LENGTH = 4096;
const MAX_URL_LENGTH = 512;
const MAX_TOOLS = 1000;
const MAX_TOOL_NAME_LENGTH = 128;

const SERVER_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/u;
const HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{0,63}$/u;
/** Tool names the CLIs keep as-is in `mcp__<server>__<tool>` names. */
const TOOL_NAME = /^[A-Za-z0-9_-]+$/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const BEARER = /^bearer\s+/iu;

/** Config files live here, outside the git work tree (`WORKDIR`). */
export const MCP_DIR = `${AGENT_HOME}/.handoff-mcp`;
export const CLAUDE_MCP_FILE = `${MCP_DIR}/claude.json`;
export const COPILOT_MCP_FILE = `${MCP_DIR}/copilot.json`;
export const CURSOR_MCP_FILE = `${AGENT_HOME}/.cursor/mcp.json`;
export const CURSOR_CLI_CONFIG = `${AGENT_HOME}/.cursor/cli-config.json`;
export const ANTIGRAVITY_MCP_FILE = `${AGENT_HOME}/.gemini/config/mcp_config.json`;
export const GEMINI_SETTINGS_FILE = `${MCP_DIR}/gemini-settings.json`;

const fail = <T>(message: string): Parsed<T> => ({ ok: false, message });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Convex's own Handoff MCP server. Only it may use plain http: in local dev
 * it is the docker host (`http://host.docker.internal:3211/mcp`), never a
 * workspace server.
 */
export const HANDOFF_SERVER_NAME = "handoff";

const isServerUrl = (value: unknown, allowHttp: boolean): value is string => {
  if (
    typeof value !== "string" ||
    value.length > MAX_URL_LENGTH ||
    CONTROL_CHARS.test(value)
  ) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || (allowHttp && url.protocol === "http:")) &&
      url.username === "" &&
      url.password === "" &&
      url.hostname.length > 0
    );
  } catch {
    return false;
  }
};

const parseToolList = (
  value: unknown,
  label: string
): Parsed<string[] | undefined> => {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  if (!Array.isArray(value) || value.length > MAX_TOOLS) {
    return fail(`${label} must be a list of at most ${MAX_TOOLS} tool names.`);
  }
  for (const tool of value) {
    if (
      typeof tool !== "string" ||
      tool.length > MAX_TOOL_NAME_LENGTH ||
      !TOOL_NAME.test(tool)
    ) {
      return fail(`${label} has an invalid tool name.`);
    }
  }
  return { ok: true, value: [...new Set(value as string[])] };
};

/** Header values are secrets: errors never echo them. */
const parseHeaders = (
  value: unknown,
  server: string
): Parsed<Record<string, string>> => {
  if (!isRecord(value)) {
    return fail(`mcpServers ${server}: headers must be an object.`);
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_HEADERS) {
    return fail(`mcpServers ${server}: too many headers.`);
  }
  const headers: Record<string, string> = {};
  for (const [name, raw] of entries) {
    if (!HEADER_NAME.test(name)) {
      return fail(`mcpServers ${server}: invalid header name.`);
    }
    if (
      typeof raw !== "string" ||
      raw.length === 0 ||
      raw.length > MAX_HEADER_VALUE_LENGTH ||
      CONTROL_CHARS.test(raw)
    ) {
      return fail(`mcpServers ${server}: invalid value for header ${name}.`);
    }
    headers[name] = raw;
  }
  return { ok: true, value: headers };
};

const parseServer = (value: unknown, index: number): Parsed<McpServer> => {
  if (!isRecord(value)) {
    return fail(`mcpServers[${index}] must be an object.`);
  }
  const { name, url } = value;
  if (typeof name !== "string" || !SERVER_NAME.test(name)) {
    return fail(`mcpServers[${index}]: invalid name.`);
  }
  if (!isServerUrl(url, name === HANDOFF_SERVER_NAME)) {
    return fail(`mcpServers ${name}: url must be an https URL.`);
  }
  const headers = parseHeaders(value.headers, name);
  if (!headers.ok) {
    return headers;
  }
  const allowed = parseToolList(
    value.allowedTools,
    `mcpServers ${name}: allowedTools`
  );
  if (!allowed.ok) {
    return allowed;
  }
  const denied = parseToolList(
    value.deniedTools,
    `mcpServers ${name}: deniedTools`
  );
  if (!denied.ok) {
    return denied;
  }
  if (allowed.value?.length === 0) {
    return fail(`mcpServers ${name}: allowedTools is empty.`);
  }
  return {
    ok: true,
    value: {
      name,
      url,
      headers: headers.value,
      ...(allowed.value ? { allowedTools: allowed.value } : {}),
      ...(denied.value && denied.value.length > 0
        ? { deniedTools: denied.value }
        : {}),
    },
  };
};

/** Validates `mcpServers` (absent = none). Names must be unique. */
export const parseMcpServers = (value: unknown): Parsed<McpServer[]> => {
  if (value === undefined || value === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value) || value.length > MAX_MCP_SERVERS) {
    return fail(`mcpServers must be a list of at most ${MAX_MCP_SERVERS}.`);
  }
  const servers: McpServer[] = [];
  const names = new Set<string>();
  for (const [index, raw] of value.entries()) {
    const server = parseServer(raw, index);
    if (!server.ok) {
      return server;
    }
    if (names.has(server.value.name)) {
      return fail(`mcpServers: duplicate name ${server.value.name}.`);
    }
    names.add(server.value.name);
    servers.push(server.value);
  }
  return { ok: true, value: servers };
};

/**
 * Every header value, plus the bare token of `Bearer <token>` headers, for
 * the run's redaction list (transcript items, errors, logs).
 */
export const mcpSecrets = (servers: readonly McpServer[]): string[] =>
  servers.flatMap((server) =>
    Object.values(server.headers).flatMap((value) => {
      const bare = value.replace(BEARER, "");
      return bare === value ? [value] : [value, bare];
    })
  );

/** A file the setup script writes (mode 600, parent dir mode 700). */
export interface McpFile {
  content: string;
  path: string;
}

export interface McpTurnSetup {
  /** Extra CLI arguments (before any positional prompt). */
  args: string[];
  /** Cursor only: `Mcp(server:tool)` deny rules for its cli-config. */
  cursorDeny?: string[];
  /**
   * Codex: header values the CLI reads from the environment
   * (`env_http_headers`), so no secret is on its command line. Gemini CLI:
   * where its settings file is.
   */
  env?: Record<string, string>;
  files: McpFile[];
}

const httpEntry = (server: McpServer) => ({
  type: "http",
  url: server.url,
  headers: server.headers,
});

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Plan mode pre-approves exactly the tools Convex listed per server (the
 * Handoff worker tools; read-only integration tools): anything else would
 * prompt, and `--permission-prompts none` denies it.
 */
export const planModeAllowedTools = (servers: readonly McpServer[]): string[] =>
  servers.flatMap((server) =>
    (server.allowedTools ?? []).map((tool) => `mcp__${server.name}__${tool}`)
  );

const claudeSetup = (
  servers: readonly McpServer[],
  plan: boolean
): McpTurnSetup => {
  const denied = servers.flatMap((server) =>
    (server.deniedTools ?? []).map((tool) => `mcp__${server.name}__${tool}`)
  );
  const allowed = plan ? planModeAllowedTools(servers) : [];
  return {
    files: [
      {
        path: CLAUDE_MCP_FILE,
        content: json({
          mcpServers: Object.fromEntries(
            servers.map((server) => [server.name, httpEntry(server)])
          ),
        }),
      },
    ],
    args: [
      `--mcp-config=${CLAUDE_MCP_FILE}`,
      // Only our servers: never ones a repository's .mcp.json declares.
      "--strict-mcp-config",
      ...(denied.length > 0 ? [`--disallowedTools=${denied.join(",")}`] : []),
      ...(allowed.length > 0 ? [`--allowedTools=${allowed.join(",")}`] : []),
    ],
  };
};

const copilotSetup = (
  servers: readonly McpServer[],
  plan: boolean
): McpTurnSetup => ({
  files: [
    {
      path: COPILOT_MCP_FILE,
      content: json({
        mcpServers: Object.fromEntries(
          servers.map((server) => [
            server.name,
            {
              ...httpEntry(server),
              // Plan mode: only listed tools, never a server's whole list.
              tools: server.allowedTools ?? (plan ? [] : ["*"]),
            },
          ])
        ),
      }),
    },
  ],
  args: [
    `--additional-mcp-config=@${COPILOT_MCP_FILE}`,
    ...servers.flatMap((server) =>
      (server.deniedTools ?? []).map(
        (tool) => `--deny-tool=${server.name}(${tool})`
      )
    ),
  ],
});

const cursorSetup = (servers: readonly McpServer[]): McpTurnSetup => ({
  files: [
    {
      path: CURSOR_MCP_FILE,
      content: json({
        mcpServers: Object.fromEntries(
          servers.map((server) => [
            server.name,
            { url: server.url, headers: server.headers },
          ])
        ),
      }),
    },
  ],
  args: ["--approve-mcps"],
  cursorDeny: servers.flatMap((server) =>
    (server.deniedTools ?? []).map((tool) => `Mcp(${server.name}:${tool})`)
  ),
});

/** A TOML basic string (JSON's escapes are valid TOML ones). */
const toml = (value: string): string => JSON.stringify(value);

const tomlList = (values: readonly string[]): string =>
  `[${values.map(toml).join(", ")}]`;

const codexSetup = (
  servers: readonly McpServer[],
  plan: boolean
): McpTurnSetup => {
  const env: Record<string, string> = {};
  const args: string[] = [];
  for (const [index, server] of servers.entries()) {
    const key = `mcp_servers.${server.name}`;
    const headers = Object.entries(server.headers).map(
      ([name, value], headerIndex) => {
        const variable = `HANDOFF_MCP_${index}_${headerIndex}`;
        env[variable] = value;
        return `${toml(name)} = ${toml(variable)}`;
      }
    );
    const enabled = server.allowedTools ?? (plan ? [] : undefined);
    args.push(
      "-c",
      `${key}.url=${toml(server.url)}`,
      ...(headers.length > 0
        ? ["-c", `${key}.env_http_headers={ ${headers.join(", ")} }`]
        : []),
      ...(enabled ? ["-c", `${key}.enabled_tools=${tomlList(enabled)}`] : []),
      ...(server.toolTimeoutMs
        ? [
            "-c",
            `${key}.tool_timeout_sec=${Math.ceil(server.toolTimeoutMs / 1000)}`,
          ]
        : []),
      ...(server.deniedTools?.length
        ? ["-c", `${key}.disabled_tools=${tomlList(server.deniedTools)}`]
        : [])
    );
  }
  return { files: [], args, env };
};

const antigravitySetup = (
  servers: readonly McpServer[],
  plan: boolean
): McpTurnSetup => {
  const allowed = plan
    ? servers.flatMap((server) =>
        (server.allowedTools ?? []).map((tool) => `mcp(${server.name}/${tool})`)
      )
    : [];
  return {
    files: [
      {
        path: ANTIGRAVITY_MCP_FILE,
        content: json({
          mcpServers: Object.fromEntries(
            servers.map((server) => {
              const enabled = server.allowedTools ?? (plan ? [] : undefined);
              return [
                server.name,
                {
                  serverUrl: server.url,
                  headers: server.headers,
                  ...(enabled ? { enabledTools: enabled } : {}),
                  ...(server.deniedTools?.length
                    ? { disabledTools: server.deniedTools }
                    : {}),
                },
              ];
            })
          ),
        }),
      },
    ],
    args:
      allowed.length > 0
        ? ["--settings", JSON.stringify({ permissions: { allow: allowed } })]
        : [],
  };
};

const geminiSetup = (
  servers: readonly McpServer[],
  plan: boolean
): McpTurnSetup => ({
  files: [
    {
      path: GEMINI_SETTINGS_FILE,
      content: json({
        mcpServers: Object.fromEntries(
          servers.map((server) => {
            const included = server.allowedTools ?? (plan ? [] : undefined);
            return [
              server.name,
              {
                httpUrl: server.url,
                headers: server.headers,
                // Handoff picked these tools for the role: no prompt.
                trust: true,
                ...(server.toolTimeoutMs
                  ? { timeout: server.toolTimeoutMs }
                  : {}),
                ...(included ? { includeTools: included } : {}),
                ...(server.deniedTools?.length
                  ? { excludeTools: server.deniedTools }
                  : {}),
              },
            ];
          })
        ),
      }),
    },
  ],
  args: [
    "--allowed-mcp-server-names",
    servers.map((server) => server.name).join(","),
  ],
  env: { GEMINI_CLI_SYSTEM_SETTINGS_PATH: GEMINI_SETTINGS_FILE },
});

/**
 * Config files and CLI flags for one turn (none without servers). `plan`:
 * the turn runs in plan mode (see `planModeAllowedTools`).
 */
export const mcpTurnSetup = (
  harnessId: RunHarnessId,
  servers: readonly McpServer[],
  plan = false
): McpTurnSetup | null => {
  if (servers.length === 0) {
    return null;
  }
  if (harnessId === "claude-code") {
    return claudeSetup(servers, plan);
  }
  if (harnessId === "github-copilot") {
    return copilotSetup(servers, plan);
  }
  if (harnessId === "codex") {
    return codexSetup(servers, plan);
  }
  if (harnessId === "antigravity") {
    return antigravitySetup(servers, plan);
  }
  if (harnessId === "gemini-cli") {
    return geminiSetup(servers, plan);
  }
  return cursorSetup(servers);
};

/**
 * Node script (stdin: `{ files, cursorDeny? }`): writes each file with mode
 * 600 (dirs 700) and, for Cursor, replaces the `Mcp(...)` deny rules in its
 * cli-config, keeping every other setting. File paths on stdin are relative
 * to the agent's home (stdin isn't rewritten like argv on the desktop app's
 * host container, so a `/home/agent/...` there would name the wrong place,
 * e.g. `D:\home\agent` on Windows). Paths outside the home or inside the
 * work tree are refused (compared with `path.relative`, so Windows
 * separators and drive-letter case don't matter).
 */
const WRITE_SCRIPT = `
const fs = require("node:fs");
const path = require("node:path");
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const home = path.resolve(${JSON.stringify(`${AGENT_HOME}/`)});
const work = path.resolve(${JSON.stringify(`${WORKDIR}/`)});
const inside = (dir, file) => {
  const rel = path.relative(dir, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
};
const write = (file, content) => {
  const resolved = path.resolve(home, file);
  const inWork = path.relative(work, resolved) === "" || inside(work, resolved);
  if (!inside(home, resolved) || inWork) {
    throw new Error("refusing to write " + resolved);
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  fs.writeFileSync(resolved, content, { mode: 0o600 });
  fs.chmodSync(resolved, 0o600);
};
for (const file of input.files) write(file.path, file.content);
if (Array.isArray(input.cursorDeny)) {
  const target = ${JSON.stringify(CURSOR_CLI_CONFIG)};
  let config = {};
  try { config = JSON.parse(fs.readFileSync(target, "utf8")); } catch {}
  if (typeof config !== "object" || config === null || Array.isArray(config)) config = {};
  if (config.version === undefined) config.version = 1;
  const permissions = typeof config.permissions === "object" && config.permissions !== null ? config.permissions : {};
  const keep = (Array.isArray(permissions.deny) ? permissions.deny : [])
    .filter((rule) => typeof rule !== "string" || !rule.startsWith("Mcp("));
  config.permissions = {
    ...permissions,
    allow: Array.isArray(permissions.allow) ? permissions.allow : [],
    deny: [...keep, ...input.cursorDeny],
  };
  write(target, JSON.stringify(config, null, 2) + "\\n");
}
`;

/** Writes the turn's MCP config (content on stdin, never in argv). */
export const mcpWriteCommand = (): string[] => ["node", "-e", WRITE_SCRIPT];

/** A path under the agent's home, relative to it (`.handoff-mcp/claude.json`). */
const homeRelative = (file: string): string =>
  file.startsWith(`${AGENT_HOME}/`) ? file.slice(AGENT_HOME.length + 1) : file;

/** The stdin for `mcpWriteCommand`. */
export const mcpWriteInput = (setup: McpTurnSetup): string =>
  JSON.stringify({
    files: setup.files.map((file) => ({
      ...file,
      path: homeRelative(file.path),
    })),
    ...(setup.cursorDeny ? { cursorDeny: setup.cursorDeny } : {}),
  });

/**
 * What `agy` reads from `~/.gemini` to find its sign-in, relative to it: the
 * session marker that picks the keyring slot (`antigravity-unified-session`;
 * without it `agy` reads the legacy slot, empty for a newer sign-in, and
 * acts signed out), the token files and their marker used where there is no
 * keyring (WSL, SSH, containers, `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`), its
 * installation id and settings (`modelProvider`), and the ADC switch.
 */
export const ANTIGRAVITY_LOGIN_FILES = [
  "antigravity-unified-session",
  "antigravity-cli/antigravity-oauth-token",
  "antigravity-cli/antigravity-oauth-token-unified",
  "antigravity-cli/antigravity-oauth-token-unified-session",
  "antigravity-cli/installation_id",
  "antigravity-cli/settings.json",
  "config/config.json",
  "google_accounts.json",
] as const;

/** Login files a turn may have been given (HostRunCredential `files`). */
export const LOGIN_FILES = [
  `${AGENT_HOME}/.gemini/oauth_creds.json`,
  ...ANTIGRAVITY_LOGIN_FILES.map((file) => `${AGENT_HOME}/.gemini/${file}`),
];

/** Deletes every MCP config (and login) file a turn may have written. */
export const mcpCleanupCommand = (): string[] => [
  "rm",
  "-f",
  CLAUDE_MCP_FILE,
  COPILOT_MCP_FILE,
  CURSOR_MCP_FILE,
  ANTIGRAVITY_MCP_FILE,
  GEMINI_SETTINGS_FILE,
  ...LOGIN_FILES,
];
