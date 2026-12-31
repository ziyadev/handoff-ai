/**
 * The built-in "Browser" capability (docs/browser.md), the pure part (tests
 * import it).
 *
 * There is one browser: the person's own Chrome (or another Chromium) with
 * Handoff's extension, set up in Settings > Connections > Browser. The
 * desktop runtime drives it through the extension (local/browser.ts), one
 * Playwright MCP server (`@playwright/mcp`, bundled) per thread's tab
 * group. Every agent's runs on the desktop get it as one more remote MCP
 * server (`browser`), through the existing per-harness MCP config (mcp.ts).
 * The runtime serves it at `/browser/mcp` behind a bearer token (HMAC of
 * the service secret). While the Browser isn't connected, every tool call
 * is refused with `BROWSER_NOT_CONNECTED_TEXT`: nothing opens elsewhere.
 */
import type { McpServer } from "./mcp.ts";

/** The CLI's server name: tools are `mcp__browser__browser_navigate`, ... */
export const BROWSER_SERVER_NAME = "browser";

/** Where the runtime serves the browser MCP endpoint. */
export const BROWSER_MCP_PATH = "/browser/mcp";

/**
 * Handoff's own browser tool (not Playwright's, the proxy answers it): the
 * agent hit a sign-in, so the person signs in in the agent's tab while the
 * call waits (browser-guard.ts `SIGNIN_TOOL`).
 */
export const BROWSER_SIGNIN_TOOL = "browser_request_signin";

/**
 * The header that tells the proxy which Handoff session a turn's calls are
 * from (its sign-in card, its answer). Set in the CLI's MCP config.
 */
export const BROWSER_SESSION_HEADER = "X-Handoff-Session";

/**
 * Sent by a client that can't read this computer's files (Handoff's own
 * agents in Convex): the proxy puts the page snapshots Playwright saved to
 * files into the answer itself.
 */
export const BROWSER_INLINE_HEADER = "X-Handoff-Inline-Files";

/**
 * The task a turn's browser calls are for, when the person's own browser is
 * connected (docs/browser.md "Your own browser"): its tabs open in one tab
 * group, the key, titled after the task (URI-encoded: titles aren't ASCII).
 */
export const BROWSER_GROUP_KEY_HEADER = "X-Handoff-Group-Key";
export const BROWSER_GROUP_TITLE_HEADER = "X-Handoff-Group-Title";

/** The headers for a task's tab group (`group`: its key and title). */
export const browserGroupHeaders = (
  group: { key: string; title: string } | undefined
): Record<string, string> =>
  group
    ? {
        [BROWSER_GROUP_KEY_HEADER]: encodeURIComponent(group.key),
        [BROWSER_GROUP_TITLE_HEADER]: encodeURIComponent(group.title),
      }
    : {};

/**
 * The `_meta` key of a tool error made while the Browser isn't connected
 * (code reads it; the agent reads the text).
 */
export const BROWSER_NOT_CONNECTED = "handoff/browserNotConnected";
/** What an agent is told when it calls a browser tool with no Browser. */
export const BROWSER_NOT_CONNECTED_TEXT =
  "The Browser isn't connected, so nothing was opened. Tell the person to connect it: the card in the chat opens Settings › Connections › Browser (Handoff's extension in their Chrome). Don't try another way to reach the site. Once it's connected, try again.";

/** How long a sign-in request waits for the person before it gives up. */
export const BROWSER_SIGNIN_WAIT_MS = 10 * 60_000;
/** Room past the wait for the answer to reach the CLI. */
const SIGNIN_SLACK_MS = 60_000;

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
  // The person signs in; the agent only waits.
  BROWSER_SIGNIN_TOOL,
];

/**
 * Tools no agent gets: arbitrary Playwright code and JavaScript run outside
 * the page tools, which nothing in the activity line could describe.
 */
export const BROWSER_DENIED_TOOLS: readonly string[] = [
  "browser_run_code_unsafe",
];

/**
 * Every tool `@playwright/mcp` 0.0.88 lists by default, and Handoff's
 * sign-in request: a read-only turn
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

/** Tools that don't act on a page: closing the window, emulating media. */
const BROWSER_PASSIVE_TOOLS: readonly string[] = [
  "browser_close",
  "browser_emulate_media",
];

/**
 * Tools that act on a page (click, type, keys, forms, script, a request of
 * its own): each call declares its `effect` (browser-guard.ts).
 */
export const BROWSER_ACTING_TOOLS: readonly string[] = BROWSER_ALL_TOOLS.filter(
  (tool) =>
    !(
      BROWSER_READ_TOOLS.includes(tool) ||
      BROWSER_DENIED_TOOLS.includes(tool) ||
      BROWSER_PASSIVE_TOOLS.includes(tool)
    )
);

/** The bearer secret's HMAC label (`browserToken`). */
export const BROWSER_TOKEN_LABEL = "handoff-browser";

/**
 * What a turn may do in the browser, enforced by the runtime's proxy (not
 * only by each CLI's tool lists, which differ per harness):
 * - `look`: a plan turn or a read-only role, only `BROWSER_READ_TOOLS`;
 * - `act`: everything but `BROWSER_DENIED_TOOLS`; a call declared as a
 *   change under an Ask me first line is refused until a person says yes,
 *   and a call declared as a look may not make the page send anything that
 *   changes state (browser-guard.ts);
 * - `approved`: a turn a person's yes started (`PERSON_APPROVED_MARK`):
 *   the declared change goes through.
 */
export type BrowserAccess = "look" | "act" | "approved";

export const BROWSER_ACCESS: readonly BrowserAccess[] = [
  "look",
  "act",
  "approved",
];

/**
 * The line Convex appends to a worker's message when a person said yes to
 * its request_approval (backend `stepAnswerText`, same text). Convex strips
 * it from every other message, so an agent can't grant it to itself.
 */
export const PERSON_APPROVED_MARK = "[Handoff: a person approved this step.]";

/** What a turn adds for the browser: a remote MCP server for its CLI. */
export interface BrowserTurn {
  args: string[];
  server?: McpServer;
  /** The turn's bearer token (redacted from transcripts). */
  token: string;
}

/** The access of one turn: plan / read-only, else whether a person said yes. */
export const browserAccessOf = (input: {
  lookOnly: boolean;
  prompt: string;
}): BrowserAccess => {
  if (input.lookOnly) {
    return "look";
  }
  return input.prompt.includes(PERSON_APPROVED_MARK) ? "approved" : "act";
};

/**
 * The browser for one turn. `url` is the runtime's `/browser/mcp`; `token`
 * the bearer for `access` (the proxy enforces it).
 */
export const browserTurn = (input: {
  access: BrowserAccess;
  /** The task's tab group in the person's own browser. */
  group?: { key: string; title: string };
  /** The Handoff session the turn is in (its sign-in card). */
  sessionId?: string;
  token: string;
  url: string;
}): BrowserTurn => ({
  args: [],
  token: input.token,
  server: {
    name: BROWSER_SERVER_NAME,
    url: input.url,
    toolTimeoutMs: BROWSER_SIGNIN_WAIT_MS + SIGNIN_SLACK_MS,
    headers: {
      Authorization: `Bearer ${input.token}`,
      ...(input.sessionId ? { [BROWSER_SESSION_HEADER]: input.sessionId } : {}),
      ...browserGroupHeaders(input.group),
    },
    ...(input.access === "look"
      ? {
          allowedTools: [...BROWSER_READ_TOOLS],
          deniedTools: BROWSER_ALL_TOOLS.filter(
            (tool) => !BROWSER_READ_TOOLS.includes(tool)
          ),
        }
      : { deniedTools: [...BROWSER_DENIED_TOOLS] }),
  },
});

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
