/**
 * The built-in "Browser" capability (docs/browser.md), the pure part (tests
 * import it).
 *
 * The desktop runtime runs one Playwright MCP server (`@playwright/mcp`,
 * bundled) on loopback, attached over CDP to a Chrome / Edge window it starts
 * with Handoff's own profile (`<dataDir>/browser/profile`), so a login the
 * user makes once stays. Runs of a role that may use the browser get it as
 * one more remote MCP server (`browser`), through the existing per-harness
 * MCP config (mcp.ts): every CLI that takes a streamable-HTTP server gets it
 * the same way. The runtime serves it at `/browser/mcp` behind a bearer token
 * (HMAC of the service secret) and starts the window on the first tool call.
 */
import type { McpServer } from "./mcp.ts";
import type { RunHarnessId } from "./types.ts";

/** The CLI's server name: tools are `mcp__browser__browser_navigate`, ... */
export const BROWSER_SERVER_NAME = "browser";

/** Where the runtime serves the browser MCP endpoint. */
export const BROWSER_MCP_PATH = "/browser/mcp";

/**
 * Which browser agents drive:
 * - `handoff`: the Handoff browser (own profile, visible window). Default.
 * - `my-chrome`: the user's running Chrome with remote debugging allowed
 *   (`chrome://inspect/#remote-debugging`, Chrome 144+; Chrome asks to allow
 *   each connection). Every harness.
 * - `claude-chrome`: Claude agents use Claude in Chrome (`claude --chrome`,
 *   the official extension, claude.ai login); every other harness keeps the
 *   Handoff browser.
 */
export const BROWSER_MODES = ["handoff", "my-chrome", "claude-chrome"] as const;
export type BrowserMode = (typeof BROWSER_MODES)[number];

export const isBrowserMode = (value: unknown): value is BrowserMode =>
  typeof value === "string" &&
  (BROWSER_MODES as readonly string[]).includes(value);

/**
 * Playwright MCP tools that only look (plan mode / read-only roles get only
 * these). Clicking, typing, forms, uploads, dialogs and running code can
 * change things on a site, so they are left out.
 */
export const BROWSER_READ_TOOLS: readonly string[] = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_snapshot",
  "browser_take_screenshot",
  "browser_tabs",
  "browser_wait_for",
  "browser_find",
  "browser_hover",
  "browser_resize",
  "browser_console_messages",
  "browser_network_requests",
];

/**
 * Tools no agent gets: arbitrary Playwright code and JavaScript run outside
 * the page tools, which nothing in the activity line could describe.
 */
export const BROWSER_DENIED_TOOLS: readonly string[] = [
  "browser_run_code_unsafe",
];

/**
 * Every tool `@playwright/mcp` 0.0.88 lists by default: a read-only turn
 * denies the ones outside `BROWSER_READ_TOOLS` by name (Claude Code and
 * Cursor have deny rules only, no allow list under bypassed permissions).
 */
export const BROWSER_ALL_TOOLS: readonly string[] = [
  ...BROWSER_READ_TOOLS,
  "browser_close",
  "browser_handle_dialog",
  "browser_emulate_media",
  "browser_evaluate",
  "browser_file_upload",
  "browser_drop",
  "browser_fill_form",
  "browser_press_key",
  "browser_type",
  "browser_network_request",
  "browser_run_code_unsafe",
  "browser_click",
  "browser_drag",
  "browser_select_option",
];

/** The bearer secret's HMAC label (`browserToken`). */
export const BROWSER_TOKEN_LABEL = "handoff-browser";

/**
 * What a turn adds for the browser: a remote MCP server for its CLI, or
 * (Claude in Chrome) CLI flags instead.
 */
export interface BrowserTurn {
  args: string[];
  server?: McpServer;
}

/**
 * The browser for one turn. `url` is the runtime's `/browser/mcp`; `plan`:
 * the turn may only look (plan mode or a read-only role).
 */
export const browserTurn = (input: {
  harnessId: RunHarnessId;
  mode: BrowserMode;
  plan: boolean;
  token: string;
  url: string;
}): BrowserTurn => {
  if (input.mode === "claude-chrome" && input.harnessId === "claude-code") {
    // The official integration: Claude Code's own `claude-in-chrome` MCP
    // server, talking to the extension through its native messaging host.
    return { args: ["--chrome"] };
  }
  return {
    args: [],
    server: {
      name: BROWSER_SERVER_NAME,
      url: input.url,
      headers: { Authorization: `Bearer ${input.token}` },
      ...(input.plan
        ? {
            allowedTools: [...BROWSER_READ_TOOLS],
            deniedTools: BROWSER_ALL_TOOLS.filter(
              (tool) => !BROWSER_READ_TOOLS.includes(tool)
            ),
          }
        : { deniedTools: [...BROWSER_DENIED_TOOLS] }),
    },
  };
};

/**
 * The bare Playwright tool name of a transcript tool call, whatever the
 * harness calls it (`mcp__browser__browser_click`, `browser.browser_click`,
 * `browser/browser_click`, `browser_click`), or undefined for other tools.
 * Claude in Chrome's tools (`mcp__claude-in-chrome__navigate`) count too.
 */
const PLAYWRIGHT_TOOL = /(?:^|__|[./:])(?<name>browser_[a-z]+(?:_[a-z]+)*)$/u;
const CLAUDE_CHROME_TOOL = /claude-in-chrome__(?<name>[a-z_]+)$/u;

export const browserToolOf = (tool: string): string | undefined => {
  const playwright = PLAYWRIGHT_TOOL.exec(tool)?.groups?.name;
  if (playwright) {
    return playwright;
  }
  const chrome = CLAUDE_CHROME_TOOL.exec(tool)?.groups?.name;
  return chrome ? `browser_${chrome}` : undefined;
};

const WWW = /^www\./u;

/** `instagram.com` from `https://www.instagram.com/shop/`; undefined otherwise. */
export const siteOf = (url: string): string | undefined => {
  try {
    const parsed = new URL(url.includes("://") ? url : `https://${url}`);
    if (parsed.protocol === "file:") {
      return "a local file";
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return;
    }
    const host = parsed.hostname.replace(WWW, "");
    return parsed.port ? `${host}:${parsed.port}` : host;
  } catch {
    return undefined;
  }
};

const URL_IN_TEXT = /(?:https?:\/\/|www\.)[^\s"'<>)\]]+/u;

/**
 * The site a browser tool call opened, from its input as the transcript keeps
 * it (`describeToolInput`: the URL itself, or the input as JSON).
 */
export const openedSite = (
  tool: string,
  command: string
): string | undefined => {
  const name = browserToolOf(tool);
  if (name !== "browser_navigate") {
    return;
  }
  const trimmed = command.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { url?: unknown };
      return typeof parsed.url === "string" ? siteOf(parsed.url) : undefined;
    } catch {
      return undefined;
    }
  }
  const match = URL_IN_TEXT.exec(trimmed)?.[0] ?? trimmed;
  return siteOf(match);
};
