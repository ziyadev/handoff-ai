import { PAGE_CSP } from "#/lib/artifacts.ts";

/**
 * Custom apps (appModel kind "custom"): the agent's own HTML/CSS/JS, run in
 * a sandboxed iframe (`sandbox="allow-scripts allow-forms"`, no same-origin; form-action 'none' sends nothing) under the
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

/**
 * Handoff's look for custom apps and custom components: plain elements
 * already drawn like Handoff (zero specificity, so the agent's own CSS still
 * wins), and the `.hx-*` kit for layout and the rest. Logical properties, so
 * right-to-left pages lay out mirrored.
 */
export const KIT_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{color-scheme:light dark}
:where(body){margin:0;padding:16px;background:var(--background);color:var(--foreground);font:14px/1.5 var(--font-sans,system-ui,sans-serif);-webkit-font-smoothing:antialiased}
::selection{background:var(--brand-soft)}
h1,h2,h3,h4,p{margin:0}
:where(h1){font-size:24px;font-weight:600;letter-spacing:-.01em}
:where(h2){font-size:17px;font-weight:600}
:where(h3){font-size:15px;font-weight:600}
:where(small){color:var(--fg-3);font-size:12px}
:where(a){color:var(--brand);text-underline-offset:3px}
:where(hr){border:0;border-top:1px solid var(--border);margin:12px 0}
:where(code,kbd){font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em;background:var(--surface-2);border-radius:4px;padding:1px 4px}
:where(button,input,select,textarea){font:inherit;color:inherit}
:where(button,input[type=button],input[type=reset]){display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:7px;border:1px solid var(--border-strong,var(--border));background:var(--background);color:var(--foreground);font-weight:500;cursor:pointer;transition:background .12s,transform .12s}
:where(button:hover,input[type=button]:hover,input[type=reset]:hover){background:var(--surface-2)}
:where(button:active){transform:scale(.97)}
:where(button[type=submit],input[type=submit]){display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:7px;border:1px solid transparent;background:var(--primary);color:var(--primary-foreground);font-weight:500;cursor:pointer}
:where(button[type=submit]:hover,input[type=submit]:hover){background:color-mix(in srgb,var(--primary) 88%,var(--background))}
:where(button:disabled,input:disabled,select:disabled,textarea:disabled){opacity:.45;pointer-events:none}
:where(input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=file],[type=button],[type=submit],[type=reset]),select,textarea){height:36px;width:100%;padding:0 10px;border-radius:7px;border:1px solid var(--input,var(--border));background:var(--background);outline:none;transition:border-color .12s,box-shadow .12s}
:where(textarea){height:auto;min-height:72px;padding:8px 10px;resize:vertical}
:where(input,select,textarea)::placeholder{color:var(--fg-3)}
:where(input,select,textarea):focus{border-color:var(--ring);box-shadow:0 0 0 3px var(--brand-soft)}
:where(input,select,textarea)[aria-invalid=true],:where(input,select,textarea):user-invalid{border-color:var(--red);box-shadow:0 0 0 3px color-mix(in srgb,var(--red) 10%,transparent)}
:where(input[type=checkbox],input[type=radio]){accent-color:var(--primary);width:16px;height:16px;margin:0}
:where(label){font-weight:500}
:where(fieldset){border:1px solid var(--border);border-radius:12px;padding:12px 16px;margin:0}
:where(legend){padding:0 4px;font-weight:600}
:where(table){width:100%;border-collapse:separate;border-spacing:0;background:var(--card);border:1px solid var(--border);border-radius:12px;overflow:hidden}
:where(th){text-align:start;font-weight:500;color:var(--fg-2);font-size:12px;padding:8px 12px;border-bottom:1px solid var(--border)}
:where(td){padding:9px 12px;border-bottom:1px solid var(--border)}
:where(tr:last-child td){border-bottom:0}
.hx-app{display:flex;flex-direction:column;gap:16px;padding:20px;max-width:1100px;margin:0 auto}
.hx-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.hx-stack{display:flex;flex-direction:column;gap:12px}
.hx-grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))}
.hx-h1{font-size:24px;font-weight:600;letter-spacing:-.01em}
.hx-h2{font-size:17px;font-weight:600}
.hx-muted{color:var(--fg-2)}
.hx-faint{color:var(--fg-3);font-size:12px}
.hx-error{color:var(--red);font-size:12px}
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
.hx-btn-danger{background:var(--red);color:#fff;border-color:transparent}
.hx-btn-lg{height:44px;padding:0 18px;font-size:16px;border-radius:10px}
.hx-input{height:36px;width:100%;padding:0 10px;border-radius:7px;border:1px solid var(--input,var(--border));background:var(--background);outline:none}
.hx-input:focus{border-color:var(--ring);box-shadow:0 0 0 3px var(--brand-soft)}
.hx-label{display:flex;flex-direction:column;gap:6px;font-weight:500}
.hx-segmented{display:inline-flex;gap:2px;padding:2px;border-radius:7px;background:var(--surface-3)}
.hx-segmented>button{height:26px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:var(--fg-2);font-size:12px}
.hx-segmented>button[aria-pressed=true]{background:var(--background);color:var(--foreground);box-shadow:0 1px 2px rgb(0 0 0/.08)}
.hx-badge{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:999px;font-size:12px;font-weight:500;--c:var(--fg-2);background:color-mix(in oklch,var(--c) 12%,transparent);color:color-mix(in oklch,var(--c) 85%,var(--foreground))}
.hx-green{--c:var(--green)}.hx-amber{--c:var(--amber)}.hx-red{--c:var(--red)}.hx-blue{--c:var(--blue)}.hx-accent{--c:var(--brand)}
.hx-table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--border);border-radius:12px;overflow:hidden}
.hx-table th{text-align:start;font-weight:500;color:var(--fg-2);font-size:12px;padding:8px 12px;border-bottom:1px solid var(--border)}
.hx-table td{padding:9px 12px;border-bottom:1px solid var(--border)}
.hx-table tr:last-child td{border-bottom:0}
`;

/** The language and direction a frame starts in (an app's current ones). */
export interface FrameLocale {
  dir?: "ltr" | "rtl";
  lang?: string;
}

/** Sets the frame's lang and dir before the page draws. */
export const localeJs = (locale: FrameLocale | undefined): string => {
  const root = "document.documentElement";
  return [
    locale?.lang ? `${root}.lang=${JSON.stringify(locale.lang)};` : "",
    locale?.dir ? `${root}.dir=${JSON.stringify(locale.dir)};` : "",
  ].join("");
};

/** `window.handoff.lang`: the app's language now (members end in a comma). */
export const langMember = (locale: FrameLocale | undefined): string =>
  `lang:${JSON.stringify(locale?.lang ?? "en")},`;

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
let lastHeight=0;const size=()=>{const b=document.body;if(!b)return;const s=getComputedStyle(b);const h=Math.ceil(b.getBoundingClientRect().height+parseFloat(s.marginTop)+parseFloat(s.marginBottom));if(h!==lastHeight){lastHeight=h;parent.postMessage({handoff:1,event:"size",height:h},"*")}};
addEventListener("load",()=>{size();new ResizeObserver(size).observe(document.body)});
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
  mode: string,
  locale?: FrameLocale
): string => {
  const rest = html.replace(DOCTYPE, "");
  return [
    "<!doctype html>",
    `<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<style id="hx-theme">${rootRule(vars)}</style>`,
    `<style id="hx-kit">${KIT_CSS}</style>`,
    `<script>document.documentElement.dataset.theme=${JSON.stringify(mode)};${localeJs(locale)}${bridgeJsWith(langMember(locale))}</script>`,
    rest,
  ].join("");
};
