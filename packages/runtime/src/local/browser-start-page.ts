/**
 * The Handoff browser's own pages, served by the runtime (docs/browser.md):
 *
 * - `/browser/start`: what "Open browser" shows instead of about:blank. In
 *   plain words: agents use this window, sign in to sites once, watch them
 *   work. It shows whether the window is connected, what an agent is doing
 *   right now (the tab title changes too), and "Try it", which drives the
 *   window through the same tools agents use.
 * - `/browser/start/try`: the little page "Try it" opens, types into and
 *   clicks.
 *
 * Colours, type and radii follow DESIGN.md (Handoff theme, light and dark);
 * the pages are standalone (no web app bundle), so the tokens are inlined.
 */

/** "Open browser" opens this runtime page. */
export const START_PATH = "/browser/start";
/** The page "Try it" drives. */
export const TRY_PATH = "/browser/start/try";

/** Plain words for what an agent's tool call did (start page, banner). */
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

const TOKENS = `
:root{color-scheme:light dark;--bg:#fbfaf8;--card:#ffffff;--fg:#1c1b19;--fg2:#57544e;--fg3:#6b6760;
--border:#e9e7e2;--divider:#f0eeea;--surface2:#f6f5f2;--primary:#1c1b19;--primary-fg:#f5f3ef;
--brand:#e53e1e;--green:#1b7548;--amber:#915c00;--red:#b6143f;}
@media (prefers-color-scheme:dark){:root{--bg:#1a1a19;--card:#1d1d1c;--fg:#eceae5;--fg2:#b5b2ab;
--fg3:#9a968f;--border:#2d2c2a;--divider:#252523;--surface2:#252524;--primary:#f4f1ed;--primary-fg:#1c1b19;
--brand:#f0512b;--green:#56c086;--amber:#e6ac3d;--red:#f3798b;}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:400 15px/1.45 "Geist Variable","Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
main{max-width:640px;margin:0 auto;padding:56px 26px}
.eyebrow{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--fg3);display:flex;align-items:center;gap:8px}
.ball{width:10px;height:10px;border-radius:999px;background:var(--brand)}
h1{font-size:26px;font-weight:600;letter-spacing:-.022em;line-height:1.2;margin:12px 0 20px}
.card{background:var(--card);border:1px solid var(--border);border-radius:10px;overflow:hidden}
.row{display:flex;align-items:flex-start;gap:12px;padding:12px 16px;border-top:1px solid var(--divider)}
.row:first-child{border-top:0}
.num{flex:none;width:22px;height:22px;border-radius:999px;background:var(--surface2);border:1px solid var(--border);
color:var(--fg2);font-size:12px;font-weight:600;display:flex;align-items:center;justify-content:center;margin-top:1px}
.row p{margin:0}
.muted{color:var(--fg3);font-size:13.5px}
.status{display:flex;align-items:center;gap:10px;padding:12px 16px;min-height:52px}
.dot{width:8px;height:8px;border-radius:999px;background:var(--fg3);flex:none}
.on .dot{background:var(--green)} .off .dot{background:var(--amber)}
.working .dot{background:var(--brand);animation:pulse 1.2s ease-in-out infinite}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.working .dot{animation:none}}
.status b{font-weight:500}
.grow{flex:1;min-width:0}
button{font:500 13.5px/1 inherit;font-family:inherit;height:29px;padding:0 12px;border-radius:6px;cursor:pointer;
border:1px solid var(--border);background:var(--card);color:var(--fg)}
button:hover{background:var(--surface2)}
button:disabled{opacity:.55;cursor:default}
button:focus-visible,a:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.sites{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.sites a{font-size:13px;font-weight:500;color:var(--fg2);text-decoration:none;border:1px solid var(--border);
background:var(--card);border-radius:5px;padding:4px 10px}
.sites a:hover{background:var(--surface2);color:var(--fg)}
h2{font-size:16px;font-weight:600;letter-spacing:-.01em;margin:28px 0 10px}
`;

/** "Open browser": the start page (`nonce` guards "Try it"). */
export const startPageHtml = (input: {
  nonce: string;
}): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Handoff browser</title>
<style>${TOKENS}</style></head>
<body><main>
<div class="eyebrow"><span class="ball" aria-hidden="true"></span>Handoff browser</div>
<h1>Agents use this window.</h1>
<div class="card">
  <div class="row"><span class="num" aria-hidden="true">1</span><div>
    <p>Sign in to the sites you want them to use (Instagram, Gmail…); they stay signed in.</p>
    <div class="sites">
      <a href="https://www.instagram.com/accounts/login/" target="_blank" rel="noopener noreferrer">Instagram</a>
      <a href="https://mail.google.com/" target="_blank" rel="noopener noreferrer">Gmail</a>
      <a href="https://www.facebook.com/" target="_blank" rel="noopener noreferrer">Facebook</a>
      <a href="https://www.tiktok.com/login" target="_blank" rel="noopener noreferrer">TikTok</a>
    </div></div></div>
  <div class="row"><span class="num" aria-hidden="true">2</span><div>
    <p>You can watch them work here.</p>
    <p class="muted">They work in their own tabs. Before paying, posting or sending anything, they ask you first.</p>
  </div></div>
</div>
<h2>Right now</h2>
<div class="card">
  <div class="status" id="status" role="status" aria-live="polite">
    <span class="dot" aria-hidden="true"></span>
    <span class="grow"><b id="status-text">Checking…</b><br><span class="muted" id="activity">&nbsp;</span></span>
    <button id="try" type="button">Try it</button>
  </div>
</div>
</main>
<script>
const NONCE = ${JSON.stringify(input.nonce)};
const box = document.getElementById("status");
const statusText = document.getElementById("status-text");
const activity = document.getElementById("activity");
const tryButton = document.getElementById("try");
let trying = false;
const ago = (at) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 5 ? "just now" : s < 60 ? s + " s ago" : Math.round(s / 60) + " min ago";
};
const render = (state) => {
  const working = state.agent && state.agent.working;
  box.className = "status " + (working ? "working" : state.connected ? "on" : "off");
  if (working) {
    statusText.textContent = "An agent is working in this window";
    document.title = "● Agent working · Handoff browser";
  } else {
    statusText.textContent = state.connected
      ? "Connected: agents can use this window"
      : "Not connected: close this window and open it again from Handoff";
    document.title = "Handoff browser";
  }
  activity.textContent = state.agent && state.agent.words
    ? (working ? "It " : "Last: it ") + state.agent.words + " · " + ago(state.agent.at)
    : "No agent has used it yet.";
  if (!trying) tryButton.disabled = !state.connected || working;
};
const poll = async () => {
  try {
    const response = await fetch("/browser/start/state", { cache: "no-store" });
    render(await response.json());
  } catch {
    render({ connected: false });
  }
};
tryButton.addEventListener("click", async () => {
  trying = true;
  tryButton.disabled = true;
  tryButton.textContent = "Watch the new tab…";
  try {
    const response = await fetch("/browser/start/try", { method: "POST", headers: { "x-handoff-start": NONCE } });
    const result = await response.json();
    tryButton.textContent = result.ok ? "It worked · Try again" : "Didn't work · Try again";
    if (!result.ok) activity.textContent = result.message || "Something went wrong.";
  } catch {
    tryButton.textContent = "Didn't work · Try again";
  }
  trying = false;
  tryButton.disabled = false;
  poll();
});
poll();
setInterval(poll, 1500);
</script>
</body></html>`;

/** The page "Try it" opens: a field and a button an agent fills and clicks. */
export const TRY_PAGE_TITLE = "Try it · Handoff browser";
export const TRY_FIELD = "Your message";
export const TRY_BUTTON = "Show it";
export const TRY_TEXT = "Hello from your agent";

export const tryPageHtml = (): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${TRY_PAGE_TITLE}</title>
<style>${TOKENS}
input{font:inherit;height:33px;padding:0 10px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--fg);width:100%}
form{display:flex;gap:8px;padding:16px}
#out{padding:0 16px 16px;margin:0;font-weight:500;color:var(--green);min-height:21px}
</style></head>
<body><main>
<div class="eyebrow"><span class="ball" aria-hidden="true"></span>Handoff browser · Try it</div>
<h1>An agent is typing and clicking here.</h1>
<div class="card">
  <form id="form"><label class="grow"><span class="muted">${TRY_FIELD}</span>
  <input id="message" aria-label="${TRY_FIELD}" autocomplete="off"></label>
  <button type="submit" style="align-self:flex-end;height:33px">${TRY_BUTTON}</button></form>
  <p id="out" role="status"></p>
</div>
<p class="muted">This is what agents do on real sites, in this same window, with your sign-ins.</p>
</main>
<script>
document.getElementById("form").addEventListener("submit", (event) => {
  event.preventDefault();
  const value = document.getElementById("message").value.trim();
  document.getElementById("out").textContent = value ? "It works: “" + value + "”" : "";
});
</script>
</body></html>`;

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
