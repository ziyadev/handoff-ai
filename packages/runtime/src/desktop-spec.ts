/**
 * Agents use apps on the person's computer (docs/desktop.md), the pure part
 * (tests and Convex import it).
 *
 * The desktop runtime serves one MCP server, `desktop`, at `/desktop/mcp`
 * behind a bearer token per access level, as the browser does
 * (browser-spec.ts). It reads apps through the operating system's
 * accessibility tree (Windows UI Automation, macOS Accessibility, Linux
 * AT-SPI) with a screenshot when the tree isn't enough, and acts through
 * the same tree (press, set a value) or real keys and clicks. A turn gets it
 * only when the person turned it on for that agent (off by default).
 */
import type { BrowserAccess } from "./browser-spec.ts";
import type { McpServer } from "./mcp.ts";

/** The CLI's server name: tools are `mcp__desktop__desktop_click`, ... */
export const DESKTOP_SERVER_NAME = "desktop";

/** Where the runtime serves the desktop MCP endpoint. */
export const DESKTOP_MCP_PATH = "/desktop/mcp";

/** The bearer secret's HMAC label (`desktopToken`). */
export const DESKTOP_TOKEN_LABEL = "handoff-desktop";

/** Tools that only look: a plan turn or a read-only role gets only these. */
export const DESKTOP_READ_TOOLS: readonly string[] = [
  "desktop_apps",
  "desktop_snapshot",
  "desktop_screenshot",
];

/**
 * Tools that act on an app: each call names the app and declares its
 * `effect` (desktop-guard.ts), as the browser's acting tools do.
 */
export const DESKTOP_ACTING_TOOLS: readonly string[] = [
  "desktop_open_app",
  "desktop_click",
  "desktop_type",
  "desktop_press_key",
];

export const DESKTOP_ALL_TOOLS: readonly string[] = [
  ...DESKTOP_READ_TOOLS,
  ...DESKTOP_ACTING_TOOLS,
];

/** Same levels as the browser: look, act, approved (a person said yes). */
export type DesktopAccess = BrowserAccess;

/** What a turn adds for the desktop: a remote MCP server for its CLI. */
export interface DesktopTurn {
  server: McpServer;
  /** The turn's bearer token (redacted from transcripts). */
  token: string;
}

/** The desktop server for one turn; `url` is the runtime's `/desktop/mcp`. */
export const desktopTurn = (input: {
  access: DesktopAccess;
  token: string;
  url: string;
}): DesktopTurn => ({
  token: input.token,
  server: {
    name: DESKTOP_SERVER_NAME,
    url: input.url,
    headers: { Authorization: `Bearer ${input.token}` },
    ...(input.access === "look"
      ? {
          allowedTools: [...DESKTOP_READ_TOOLS],
          deniedTools: [...DESKTOP_ACTING_TOOLS],
        }
      : {}),
  },
});

const DESKTOP_TOOL = /(?:^|__|[./:])(?<name>desktop_[a-z]+(?:_[a-z]+)*)$/u;

/**
 * The bare tool name of a transcript tool call, whatever the harness calls
 * it (`mcp__desktop__desktop_click`, `desktop.desktop_click`), or undefined.
 */
export const desktopToolOf = (tool: string): string | undefined =>
  DESKTOP_TOOL.exec(tool)?.groups?.name;

const MAX_APP_NAME = 60;

/**
 * The app a desktop tool call used, from its input as the transcript keeps
 * it (the input as JSON, `{"app": "Excel", ...}`).
 */
export const usedApp = (tool: string, command: string): string | undefined => {
  if (!desktopToolOf(tool)) {
    return;
  }
  try {
    const parsed = JSON.parse(command.trim()) as {
      app?: unknown;
      name?: unknown;
    };
    const app = typeof parsed.app === "string" ? parsed.app : parsed.name;
    if (typeof app !== "string" || !app.trim()) {
      return;
    }
    return app.trim().slice(0, MAX_APP_NAME);
  } catch {
    return undefined;
  }
};
