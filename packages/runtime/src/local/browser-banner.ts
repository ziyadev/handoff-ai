/**
 * What the agent's tab in the Browser shows while it works there
 * (docs/browser.md): a small pill at the bottom of the page, injected
 * through the extension's debugger and hidden from the accessibility tree
 * so it never shows in the agent's snapshots.
 */

/** Plain words for what an agent's tool call did (the banner). */
export const activityWords = (
  tool: string,
  detail: string | undefined
): string => {
  const quoted = detail ? ` “${detail}”` : "";
  switch (tool) {
    case "browser_navigate":
      return detail ? `opened ${detail}` : "opened a page";
    case "browser_click":
      return `clicked${quoted}`;
    case "browser_type":
    case "browser_fill_form":
      return `typed in${quoted}`;
    case "browser_snapshot":
    case "browser_find":
      return "read the page";
    case "browser_take_screenshot":
      return "took a screenshot";
    case "browser_tabs":
      return "switched tabs";
    case "browser_navigate_back":
      return "went back";
    default:
      return "used the page";
  }
};

/** A pill at the bottom of the page (`fades`: gone 20 s later). */
const bannerScript = (text: string, fades: boolean): string => `(() => {
  const id = "__handoff_agent_banner";
  let host = document.getElementById(id);
  if (!host) {
    host = document.createElement("div");
    host.id = id;
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647;pointer-events:none";
    const pill = document.createElement("div");
    pill.style.cssText = "font:500 13px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif;color:#f5f3ef;background:#1c1b19;border-radius:999px;padding:8px 14px;box-shadow:0 4px 16px rgba(0,0,0,.25);display:flex;gap:8px;align-items:center;white-space:nowrap";
    const dot = document.createElement("span");
    dot.style.cssText = "width:8px;height:8px;border-radius:999px;background:#f0512b";
    const label = document.createElement("span");
    label.className = "t";
    pill.append(dot, label);
    host.attachShadow({ mode: "open" }).append(pill);
    document.documentElement.append(host);
  }
  host.shadowRoot.querySelector(".t").textContent = ${JSON.stringify(text)};
  clearTimeout(window.__handoffAgentTimer);
  ${fades ? "window.__handoffAgentTimer = setTimeout(() => host.remove(), 20000);" : ""}
})()`;

/**
 * The small banner on the tab an agent is driving (injected over CDP after
 * each of its actions; gone 20 s after the last one). Hidden from the page's
 * accessibility tree so it never shows in the agent's own snapshots, and it
 * lets every click through.
 */
export const agentBannerScript = (words: string): string =>
  bannerScript(`Handoff agent at work · ${words}`, true);

/**
 * The banner while an agent waits for the person to sign in on its tab: it
 * stays until the request ends (shown again after each page load).
 */
export const signinBannerScript = (site: string): string =>
  bannerScript(
    `Sign in to ${site} here · your agent is waiting and never sees your password`,
    false
  );

/** Takes the banner away (before the agent's own screenshot). */
export const HIDE_BANNER_SCRIPT =
  'document.getElementById("__handoff_agent_banner")?.remove()';
