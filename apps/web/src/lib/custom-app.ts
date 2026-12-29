import { PAGE_CSP } from "#/lib/artifacts.ts";

/**
 * Custom apps (appModel kind "custom"): the agent's own HTML/CSS/JS, run in
 * a sandboxed iframe (`sandbox="allow-scripts"`, no same-origin) under the
 * page policy (no network at all). What it gets from Handoff:
 * - the theme's tokens as CSS variables (light or dark, the app's accent),
 *   kept in step when the theme changes;
 * - a tiny component kit (`.hx-*` classes) on those tokens, so it can look
 *   like Handoff without copying its CSS;
 * - `window.handoff`, a postMessage bridge to the app's records, sources
 *   (the computer included) and named agent actions, the same mechanism
 *   spec apps use (custom-app-frame.tsx answers it).
 */

/** The theme tokens a custom app gets, read off the app's root element. */
export const TOKEN_NAMES = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--muted",
  "--muted-foreground",
  "--border",
  "--border-strong",
  "--input",
  "--ring",
  "--brand",
  "--brand-strong",
  "--brand-foreground",
  "--brand-soft",
  "--brand-line",
  "--surface-2",
  "--surface-3",
  "--fg-2",
  "--fg-3",
  "--green",
  "--amber",
  "--red",
  "--blue",
  "--violet",
  "--teal",
  "--rose",
  "--orange",
  "--gray",
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
  "--destructive",
] as const;

export type ThemeVars = Record<string, string>;

/** The tokens as they are on an element (its theme and accent). */
export const themeVarsOf = (element: Element): ThemeVars => {
  const style = getComputedStyle(element);
  const vars: ThemeVars = {};
  for (const name of TOKEN_NAMES) {
    const value = style.getPropertyValue(name).trim();
    if (value) {
      vars[name] = value;
    }
  }
  vars["--font-sans"] =
    getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  return vars;
};

const CSS_VALUE = /^[^<>{};]*$/u;

export const rootRule = (vars: ThemeVars): string =>
  `:root{${Object.entries(vars)
    .filter(([name, value]) => name.startsWith("--") && CSS_VALUE.test(value))
    .map(([name, value]) => `${name}:${value}`)
    .join(";")}}`;

/** Handoff's look for custom apps: base styles and the `.hx-*` kit. */
export const KIT_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{color-scheme:light dark}
body{margin:0;background:var(--background);color:var(--foreground);font:14px/1.5 var(--font-sans,system-ui,sans-serif);-webkit-font-smoothing:antialiased}
h1,h2,h3,h4,p{margin:0}
button,input,select,textarea{font:inherit;color:inherit}
.hx-app{display:flex;flex-direction:column;gap:16px;padding:20px;max-width:1100px;margin:0 auto}
.hx-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.hx-stack{display:flex;flex-direction:column;gap:12px}
.hx-grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))}
.hx-h1{font-size:24px;font-weight:600;letter-spacing:-.01em}
.hx-h2{font-size:17px;font-weight:600}
.hx-muted{color:var(--fg-2)}
.hx-faint{color:var(--fg-3);font-size:12px}
.hx-card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px}
.hx-card.hx-tinted{background:color-mix(in oklch,var(--brand) 6%,var(--card));border-color:color-mix(in oklch,var(--brand) 22%,var(--border))}
.hx-stat{font-size:26px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.hx-tile{display:grid;place-items:center;width:36px;height:36px;border-radius:10px;background:var(--brand-soft);color:var(--brand)}
.hx-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:7px;border:1px solid var(--border);background:var(--card);font-weight:500;cursor:pointer;transition:background .12s,transform .12s}
.hx-btn:hover{background:var(--surface-2)}
.hx-btn:active{transform:scale(.97)}
.hx-btn:disabled{opacity:.45;pointer-events:none}
.hx-btn-primary{background:var(--primary);color:var(--primary-foreground);border-color:transparent}
.hx-btn-primary:hover{background:color-mix(in srgb,var(--primary) 88%,var(--background))}
.hx-btn-brand{background:var(--brand-strong);color:var(--brand-foreground);border-color:transparent}
.hx-btn-ghost{background:transparent;border-color:transparent;color:var(--fg-2)}
.hx-btn-lg{height:44px;padding:0 18px;font-size:16px;border-radius:10px}
.hx-input{height:36px;width:100%;padding:0 10px;border-radius:7px;border:1px solid var(--input,var(--border));background:var(--background);outline:none}
.hx-input:focus{border-color:var(--ring);box-shadow:0 0 0 3px var(--brand-soft)}
.hx-label{display:flex;flex-direction:column;gap:6px;font-weight:500}
.hx-badge{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:999px;font-size:12px;font-weight:500;--c:var(--fg-2);background:color-mix(in oklch,var(--c) 12%,transparent);color:color-mix(in oklch,var(--c) 85%,var(--foreground))}
.hx-green{--c:var(--green)}.hx-amber{--c:var(--amber)}.hx-red{--c:var(--red)}.hx-blue{--c:var(--blue)}.hx-accent{--c:var(--brand)}
.hx-table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--border);border-radius:12px;overflow:hidden}
.hx-table th{text-align:left;font-weight:500;color:var(--fg-2);font-size:12px;padding:8px 12px;border-bottom:1px solid var(--border)}
.hx-table td{padding:9px 12px;border-bottom:1px solid var(--border)}
.hx-table tr:last-child td{border-bottom:0}
`;

/**
 * `window.handoff` inside the frame: requests out, answers and events in;
 * with more members (object-literal entries, each ending
 * in a comma) for multi-file apps (lib/custom-app-files.ts).
 */
export const bridgeJsWith = (
  more: string
): string => `(()=>{let seq=0;const pending=new Map();const listeners=new Set();
const call=(method,params)=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});parent.postMessage({handoff:1,id,method,params},"*");});
addEventListener("message",(event)=>{if(event.source!==parent)return;const m=event.data;if(!m||m.handoff!==1)return;
if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);if(m.error){p.reject(new Error(m.error))}else{p.resolve(m.result)}return}
if(m.event==="theme"){const root=document.documentElement;for(const [k,v] of Object.entries(m.vars||{}))root.style.setProperty(k,v);root.dataset.theme=m.mode;return}
if(m.event==="change"){for(const f of listeners){try{f(m.detail)}catch(e){console.error(e)}}}});
window.handoff=Object.freeze({
records:Object.freeze({list:(collection)=>call("records.list",{collection}),add:(collection,values)=>call("records.add",{collection,values}),update:(collection,id,values)=>call("records.update",{collection,id,values}),remove:(collection,ids)=>call("records.remove",{collection,ids:[].concat(ids)})}),
source:(id)=>call("source",{id}),
run:(action,options)=>call("run",Object.assign({action},options||{})),
${more}onChange:(fn)=>{listeners.add(fn);return()=>listeners.delete(fn)}});})();`;

export const BRIDGE_JS = bridgeJsWith("");

export const DOCTYPE = /^\s*<!doctype[^>]*>/iu;

/**
 * The frame's document: the policy first, then the theme, the kit and the
 * bridge, then the agent's page (a whole document or a fragment).
 */
export const customAppSrcDoc = (
  html: string,
  vars: ThemeVars,
  mode: string
): string => {
  const rest = html.replace(DOCTYPE, "");
  return [
    "<!doctype html>",
    `<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<style id="hx-theme">${rootRule(vars)}</style>`,
    `<style id="hx-kit">${KIT_CSS}</style>`,
    `<script>document.documentElement.dataset.theme=${JSON.stringify(mode)};${BRIDGE_JS}</script>`,
    rest,
  ].join("");
};
