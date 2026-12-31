// The built-in "Browser" capability (docs/browser.md), Convex's side. Pure
// module: the web app imports it too.
//
// Every agent gets the web browser on the desktop app: the runtime adds the
// browser's MCP server (Playwright MCP) to each of its turns
// (packages/runtime/src/browser-spec.ts) and picks the browser itself. What
// an agent may do there is guarded like everything else it does: its "Ask
// me first" list (threadModel.askFirstRule). The thread gets one "used the
// browser · opened <site>" line per site a session opens.

/** The one harness prompt line for the browser. */
export const BROWSER_PROMPT_LINE =
  "Web browser: the browser_* tools drive the Browser, the person's own Chrome, with their logins. At a sign-in, call browser_request_signin; never type or ask for a password. Say each action's effect honestly.";

/**
 * The line a worker's next turn carries when a person said yes to its own
 * step (request_approval). The runtime then lets that turn do the change it
 * declared in the browser (packages/runtime/src/browser-spec.ts, same text).
 * Only `followUpText` adds it, for a person's yes; it is stripped from every
 * other text bound for a worker, so no agent can approve itself.
 */
export const PERSON_APPROVED_MARK = "[Handoff: a person approved this step.]";

/** `text` without the approval line (whoever wrote it). */
export const withoutApprovalMark = (text: string): string =>
  text.replaceAll(PERSON_APPROVED_MARK, "").trim();

const GROUP_TITLE_MAX = 48;
const WHITESPACE = /\s+/gu;

/**
 * The title of a task's tab group in the person's own browser (docs/browser.md
 * "Your own browser"): the task's key and title ("HND-12 Post on X"); a Home
 * chat's is "Handoff · <title>".
 */
export const browserGroupTitle = (thread: {
  key?: string;
  title: string;
}): string => {
  const flat = thread.title.replace(WHITESPACE, " ").trim();
  const title =
    flat.length > GROUP_TITLE_MAX
      ? `${flat.slice(0, GROUP_TITLE_MAX - 1).trimEnd()}…`
      : flat;
  const prefix = thread.key ?? "Handoff ·";
  return title ? `${prefix} ${title}` : (thread.key ?? "Handoff");
};

/** The bare Playwright tool name of a tool call, whatever the CLI calls it. */
const PLAYWRIGHT_TOOL = /(?:^|__|[./:])(?<name>browser_[a-z]+(?:_[a-z]+)*)$/u;
const CLAUDE_CHROME_TOOL = /claude-in-chrome__(?<name>[a-z_]+)$/u;

/** `browser_navigate` for `mcp__browser__browser_navigate`, ... */
export const browserToolOf = (tool: string): string | undefined => {
  const playwright = PLAYWRIGHT_TOOL.exec(tool)?.groups?.name;
  if (playwright) {
    return playwright;
  }
  const chrome = CLAUDE_CHROME_TOOL.exec(tool)?.groups?.name;
  return chrome ? `browser_${chrome}` : undefined;
};

const WWW = /^www\./u;
const URL_IN_TEXT = /(?:https?:\/\/|www\.)[^\s"'<>)\]]+/u;
const MAX_SITE_LENGTH = 80;

/** `instagram.com` for `https://www.instagram.com/shop/`. */
export const siteOf = (raw: string): string | undefined => {
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (url.protocol === "file:") {
      return "a local file";
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return undefined;
    }
    const host = url.hostname.replace(WWW, "");
    const site = url.port ? `${host}:${url.port}` : host;
    return site.length > 0 && site.length <= MAX_SITE_LENGTH ? site : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The site a transcript tool call opened in the browser (`command` is the
 * URL, or the tool input as JSON); undefined for any other call.
 */
export const openedSite = (
  tool: string,
  command: string
): string | undefined => {
  const name = browserToolOf(tool);
  if (name !== "browser_navigate") {
    return undefined;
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
  return siteOf(URL_IN_TEXT.exec(trimmed)?.[0] ?? trimmed);
};

/** Playwright MCP's own line for the page a call left the tab on. */
const PAGE_URL_LINE = /^- Page URL: (?<url>\S+)/mu;

/**
 * The site a browser call's answer says the tab is on (Playwright MCP's
 * "- Page URL:" line); undefined when it has none, as a refused call's
 * answer (the Browser not connected, a gate's no) never has.
 */
export const pageSite = (output: string): string | undefined => {
  const url = PAGE_URL_LINE.exec(output)?.groups?.url;
  return url ? siteOf(url) : undefined;
};

/** How the thread line starts (the web shows it with a browser icon). */
export const BROWSER_EVENT_PREFIX = "used the browser";

/** The thread line, after the agent's name. */
export const browserEventText = (site: string): string =>
  `${BROWSER_EVENT_PREFIX} · opened ${site}`;

/** Sites a session announced, at most (older ones may be announced again). */
export const MAX_ANNOUNCED_SITES = 20;
