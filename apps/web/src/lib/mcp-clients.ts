import type { ClientIconId } from "#/components/brand-icons/brand-icon.tsx";

// Settings > MCP server: how each AI client connects to Handoff's own MCP
// server (streamable HTTP + `Authorization: Bearer <token>`). Formats follow
// each vendor's docs (linked per client); clients whose config file only
// starts local stdio servers go through the `mcp-remote` bridge.

export const MCP_CLIENT_IDS = [
  "claude-code",
  "claude-desktop",
  "cursor",
  "vscode",
  "codex",
  "windsurf",
  "other",
] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

export interface McpClientStep {
  /** A command or config to copy. */
  code?: { copyLabel: string; label: string; text: string };
  detail?: string;
  title: string;
}

export interface McpClient {
  docs?: { href: string; label: string };
  icon: ClientIconId;
  id: McpClientId;
  name: string;
  /** Shown under the name in the guide header. */
  summary: string;
  /** Suggested name for a token made for this client. */
  tokenName: string;
}

export const MCP_CLIENTS: readonly McpClient[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    icon: "claude-code",
    summary: "One command in your terminal.",
    tokenName: "Claude Code",
    docs: {
      href: "https://code.claude.com/docs/en/mcp",
      label: "Claude Code MCP docs",
    },
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    icon: "claude",
    summary: "Config file, through the mcp-remote bridge.",
    tokenName: "Claude Desktop",
    docs: {
      href: "https://modelcontextprotocol.io/docs/develop/connect-local-servers",
      label: "Claude Desktop MCP docs",
    },
  },
  {
    id: "cursor",
    name: "Cursor",
    icon: "cursor",
    summary: "A JSON entry in Cursor's MCP config.",
    tokenName: "Cursor",
    docs: {
      href: "https://cursor.com/docs/context/mcp",
      label: "Cursor MCP docs",
    },
  },
  {
    id: "vscode",
    name: "VS Code",
    icon: "vscode",
    summary: "For GitHub Copilot agent mode.",
    tokenName: "VS Code",
    docs: {
      href: "https://code.visualstudio.com/docs/agents/reference/mcp-configuration",
      label: "VS Code MCP docs",
    },
  },
  {
    id: "codex",
    name: "Codex",
    icon: "codex",
    summary: "One command; the token stays in an environment variable.",
    tokenName: "Codex",
    docs: {
      href: "https://developers.openai.com/codex/mcp",
      label: "Codex MCP docs",
    },
  },
  {
    id: "windsurf",
    name: "Windsurf",
    icon: "windsurf",
    summary: "A JSON entry in Cascade's MCP config.",
    tokenName: "Windsurf",
    docs: {
      href: "https://docs.windsurf.com/windsurf/cascade/mcp",
      label: "Windsurf MCP docs",
    },
  },
  {
    id: "other",
    name: "Other",
    icon: "mcp",
    summary: "Any client that speaks the Model Context Protocol.",
    tokenName: "MCP client",
  },
];

export const isMcpClientId = (value: string): value is McpClientId =>
  (MCP_CLIENT_IDS as readonly string[]).includes(value);

export const mcpClientById = (id: McpClientId): McpClient =>
  MCP_CLIENTS.find((client) => client.id === id) ?? MCP_CLIENTS[0];

const SERVER_NAME = "handoff";
const TOKEN_ENV = "HANDOFF_TOKEN";
const JSON_INDENT = 2;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);

const json = (value: unknown) => JSON.stringify(value, null, JSON_INDENT);

const hostOf = (url: string): { hostname: string; protocol: string } | null => {
  try {
    const { hostname, protocol } = new URL(url);
    return { hostname, protocol };
  } catch {
    return null;
  }
};

/** Whether the endpoint only answers on this machine (local development). */
export const isLoopbackUrl = (url: string): boolean =>
  LOOPBACK_HOSTS.has(hostOf(url)?.hostname ?? "");

/** mcp-remote refuses plain http unless the host is loopback or it's told to. */
const needsAllowHttp = (url: string): boolean =>
  hostOf(url)?.protocol === "http:" && !isLoopbackUrl(url);

const bridgeArgs = (url: string, header: string): string[] => [
  "-y",
  "mcp-remote",
  url,
  "--header",
  header,
  ...(needsAllowHttp(url) ? ["--allow-http"] : []),
];

const claudeCode = (url: string, token: string): McpClientStep[] => [
  {
    title: "Add Handoff from your terminal",
    detail:
      "Add --scope user to have it in every project, not only the current one.",
    code: {
      label: "Terminal",
      copyLabel: "Copy command",
      text: `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`,
    },
  },
  {
    title: "Check the connection",
    detail:
      "Or type /mcp inside Claude Code: handoff should show as connected.",
    code: {
      label: "Terminal",
      copyLabel: "Copy command",
      text: "claude mcp list",
    },
  },
];

const claudeDesktop = (url: string, token: string): McpClientStep[] => [
  {
    title: "Open the config file",
    detail:
      "In Claude Desktop: Settings, Developer, Edit Config. Its config file only starts local servers, so this entry runs the mcp-remote bridge (needs Node.js).",
  },
  {
    title: "Add Handoff under mcpServers",
    detail:
      "The header value sits in env so the space after Bearer survives on every platform.",
    code: {
      label: "claude_desktop_config.json",
      copyLabel: "Copy config",
      text: json({
        mcpServers: {
          [SERVER_NAME]: {
            command: "npx",
            // biome-ignore lint/suspicious/noTemplateCurlyInString: mcp-remote expands ${AUTH_HEADER} itself
            args: bridgeArgs(url, "Authorization:${AUTH_HEADER}"),
            env: { AUTH_HEADER: `Bearer ${token}` },
          },
        },
      }),
    },
  },
  {
    title: "Restart Claude Desktop",
    detail: "Handoff's tools then appear in the tools menu of a new chat.",
  },
];

const cursor = (url: string, token: string): McpClientStep[] => [
  {
    title: "Add Handoff to your global MCP config",
    detail:
      "Use the file in your home folder, not a project's .cursor/mcp.json: that one is usually committed.",
    code: {
      label: "~/.cursor/mcp.json",
      copyLabel: "Copy config",
      text: json({
        mcpServers: {
          [SERVER_NAME]: {
            url,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      }),
    },
  },
  {
    title: "Turn it on",
    detail:
      "Open Cursor Settings, MCP: handoff should be listed with its tools.",
  },
];

const vscode = (url: string, token: string): McpClientStep[] => [
  {
    title: "Open your user MCP configuration",
    detail:
      "Run “MCP: Open User Configuration” from the Command Palette. Prefer it over a workspace .vscode/mcp.json, which is usually committed.",
  },
  {
    title: "Add Handoff under servers",
    code: {
      label: "mcp.json",
      copyLabel: "Copy config",
      text: json({
        servers: {
          [SERVER_NAME]: {
            type: "http",
            url,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      }),
    },
  },
  {
    title: "Start the server",
    detail:
      "Choose Start above the entry, then pick Handoff's tools in Copilot Chat's agent mode.",
  },
];

const codex = (url: string, token: string): McpClientStep[] => [
  {
    title: "Put your token in an environment variable",
    detail:
      "Add the line to your shell profile so Codex finds it in new terminals.",
    code: {
      label: "Terminal",
      copyLabel: "Copy command",
      text: `export ${TOKEN_ENV}="${token}"`,
    },
  },
  {
    title: "Add Handoff",
    detail:
      "This writes [mcp_servers.handoff] to ~/.codex/config.toml; the token itself stays out of the file.",
    code: {
      label: "Terminal",
      copyLabel: "Copy command",
      text: `codex mcp add ${SERVER_NAME} --url ${url} --bearer-token-env-var ${TOKEN_ENV}`,
    },
  },
];

const windsurf = (url: string, token: string): McpClientStep[] => [
  {
    title: "Open Cascade's MCP config",
    detail:
      "In Windsurf: Settings, Cascade, MCP servers, then open the raw config (mcp_config.json).",
  },
  {
    title: "Add Handoff under mcpServers",
    code: {
      label: "mcp_config.json",
      copyLabel: "Copy config",
      text: json({
        mcpServers: {
          [SERVER_NAME]: {
            serverUrl: url,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      }),
    },
  },
  {
    title: "Refresh the server list",
    detail: "Handoff's tools then show up in Cascade.",
  },
];

const other = (url: string, token: string): McpClientStep[] => [
  {
    title: "Add a remote server over streamable HTTP",
    detail: "Use this URL as the server address. There is no OAuth step.",
    code: { label: "Server URL", copyLabel: "Copy URL", text: url },
  },
  {
    title: "Send your token as a header on every request",
    code: {
      label: "HTTP header",
      copyLabel: "Copy header",
      text: `Authorization: Bearer ${token}`,
    },
  },
  {
    title: "Client only starts local (stdio) servers?",
    detail:
      "Bridge to Handoff with mcp-remote: use this as the server's command (needs Node.js).",
    code: {
      label: "Command",
      copyLabel: "Copy command",
      text: `npx ${bridgeArgs(url, `"Authorization: Bearer ${token}"`).join(" ")}`,
    },
  },
];

const STEPS: Record<
  McpClientId,
  (url: string, token: string) => McpClientStep[]
> = {
  "claude-code": claudeCode,
  "claude-desktop": claudeDesktop,
  cursor,
  vscode,
  codex,
  windsurf,
  other,
};

/** The setup steps for a client, with the endpoint and token filled in. */
export const mcpClientSteps = (
  id: McpClientId,
  url: string,
  token: string
): McpClientStep[] => STEPS[id](url, token);
