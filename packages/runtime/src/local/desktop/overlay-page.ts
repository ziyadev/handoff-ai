/**
 * The "Agent is using <app>" bar (docs/desktop.md): a small always-on-top
 * window the desktop shell shows while an agent works in an app, with Stop.
 * Served by the runtime (`/desktop/overlay`, loopback and its nonce only);
 * it polls the state and Stop posts back with the same nonce. Colours and
 * type follow DESIGN.md (inlined: the page has no web app bundle).
 */

/** The global shortcut the shell registers for Stop (src-tauri desktop.rs). */
export const STOP_SHORTCUT_LABEL = "Ctrl+Alt+Esc";

export const overlayHtml = (nonce: string): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Agent at work</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:light dark;--card:#ffffff;--fg:#1c1b19;--fg2:#57544e;--border:#e9e7e2;--brand:#e53e1e;--amber:#915c00;--red:#b6143f;--primary:#1c1b19;--primary-fg:#f5f3ef}
@media (prefers-color-scheme:dark){:root{--card:#1d1d1c;--fg:#eceae5;--fg2:#b5b2ab;--border:#2d2c2a;--brand:#f0512b;--amber:#e6ac3d;--red:#f3798b;--primary:#f4f1ed;--primary-fg:#1c1b19}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
body{font:500 13px/1.3 "Geist Variable","Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);-webkit-font-smoothing:antialiased;display:flex;align-items:center;justify-content:center;padding:6px}
.bar{display:flex;align-items:center;gap:10px;width:100%;height:100%;padding:0 8px 0 14px;background:var(--card);border:1px solid var(--border);border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.16)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--brand);flex:none;animation:pulse 1.4s ease-in-out infinite}
.paused .dot{background:var(--amber);animation:none}
.stopped .dot{background:var(--red);animation:none}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.dot{animation:none}}
#words{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#hint{color:var(--fg2);font-weight:400}
button{font:inherit;font-weight:600;border:0;border-radius:8px;padding:6px 12px;background:var(--primary);color:var(--primary-fg);cursor:pointer}
button:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.stopped button{display:none}
</style></head>
<body><div class="bar" id="bar" role="status" aria-live="polite">
<span class="dot" aria-hidden="true"></span>
<span id="words">An agent is using an app</span>
<button id="stop" type="button" title="Stop (${STOP_SHORTCUT_LABEL})">Stop <span id="hint">${STOP_SHORTCUT_LABEL}</span></button>
</div>
<script>
const nonce = ${JSON.stringify(nonce)};
const bar = document.getElementById("bar");
const words = document.getElementById("words");
const show = (state) => {
  bar.className = "bar" + (state.stopped ? " stopped" : state.paused ? " paused" : "");
  if (state.stopped) {
    words.textContent = "Stopped. Agents won't use apps until you turn it back on in Settings.";
  } else if (state.paused) {
    words.textContent = "Paused while you use the computer" + (state.using ? " · " + state.using : "");
  } else {
    words.textContent = state.using ? "Agent is using " + state.using : "An agent is using an app";
  }
};
const poll = async () => {
  try {
    const answer = await fetch("/desktop/overlay/state?n=" + encodeURIComponent(nonce), { cache: "no-store" });
    if (answer.ok) { show(await answer.json()); }
  } catch {}
};
document.getElementById("stop").addEventListener("click", async () => {
  try {
    const answer = await fetch("/desktop/overlay/stop", { method: "POST", headers: { "x-handoff-overlay": nonce } });
    if (answer.ok) { show(await answer.json()); }
  } catch {}
});
poll();
setInterval(poll, 500);
</script></body></html>`;
