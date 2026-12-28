// The built-in "Browser" capability (docs/browser.md), Convex's side. Pure
// module: the web app imports it too.
//
// A role with `browser: true` gets the web browser on the desktop app: the
// runtime adds the Handoff browser's MCP server (Playwright MCP, its own
// Chrome profile) to each of its turns (packages/runtime/src/browser-spec.ts).
// Its prompt says how to use it and when to stop and ask; the thread gets one
// "used the browser · opened <site>" line per site a session opens.

/** The harness prompt lines of a run that has the browser. */
export const browserPromptLine = (askFirstApplies: boolean): string =>
  [
    "Web browser: you have a real web browser on the user's computer (the browser_* tools: browser_navigate, browser_snapshot, browser_click, browser_type, browser_take_screenshot, ...). The user can watch it, and it keeps the logins they made in it, so sites they signed in to are open to you. Read pages with browser_snapshot; use browser_take_screenshot when seeing the page matters. Work in a tab of your own (browser_tabs, action new): other agents may use the same window. If a site asks you to log in or solve a CAPTCHA, don't type a password; stop and ask the user to do it in the Handoff browser (Settings > Connections > Web browser > Open Handoff browser), then continue.",
    askFirstApplies
      ? "Before anything in the browser that sends, posts, publishes, buys, pays, books or deletes (submitting such a form, pressing Send, Post, Publish, Buy or Delete), stop and ask first exactly as for your Ask first list, saying what you would submit and where. Filling in a form to show the user is fine; submitting it is not."
      : "Only send, post, publish, buy, pay or delete in the browser when the task clearly asks for it.",
    "To show the user what you saw, take a screenshot and link the file path it returns in your reply.",
  ].join(" ");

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

/** How the thread line starts (the web shows it with a browser icon). */
export const BROWSER_EVENT_PREFIX = "used the browser";

/** The thread line, after the agent's name. */
export const browserEventText = (site: string): string =>
  `${BROWSER_EVENT_PREFIX} · opened ${site}`;

/** Sites a session announced, at most (older ones may be announced again). */
export const MAX_ANNOUNCED_SITES = 20;
