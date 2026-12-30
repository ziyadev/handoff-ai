import type { ResolvedPath } from "@handoff/backend/convex/appFiles";
import {
  fileTypeOf,
  isPagePath,
  isScriptPath,
  resolveAppPath,
} from "@handoff/backend/convex/appFiles";
import { PAGE_CSP } from "#/lib/artifacts.ts";
import type { FrameLocale, ThemeVars } from "#/lib/custom-app.ts";
import {
  bridgeJsWith,
  DOCTYPE,
  KIT_CSS,
  langMember,
  localeJs,
  rootRule,
} from "#/lib/custom-app.ts";

/**
 * Multi-file custom apps (appFiles.ts): one page of the app's file map as
 * the sandboxed frame's document. Nothing is fetched: every reference to
 * another file is resolved against the map, relative to the file it is in,
 * and served inline:
 * - `<link rel="stylesheet">` becomes a `<style>` (its `@import`s inlined,
 *   its `url()`s data URLs);
 * - classic `<script src>` is inlined; JS modules go through an import map
 *   of data URLs, with relative specifiers rewritten to `@app/<path>` so
 *   modules can import each other (cycles too);
 * - images, media and icons become data URLs;
 * - a click on a link to another page asks Handoff to navigate
 *   (custom-app-frame.tsx), which draws that page as a new document.
 *
 * The policy is the page policy plus `data:` scripts (the import map's
 * modules, written here from the app's own files). There is still no
 * network at all: everything else goes through the bridge.
 */

export const APP_FILES_CSP = PAGE_CSP.replace(
  "script-src 'unsafe-inline'",
  "script-src 'unsafe-inline' data:"
);

const MODULE_PREFIX = "@app/";
const CSS_IMPORT_DEPTH_MAX = 8;

export type AppFiles = Record<string, string>;

/** A file as a data URL (base64 files as they are, text encoded). */
export const fileDataUrl = (path: string, content: string): string => {
  const type = fileTypeOf(path);
  const mime = type?.mime ?? "text/plain";
  if (type?.binary) {
    return `data:${mime};base64,${content.replace(/\s+/gu, "")}`;
  }
  return `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;
};

/** A reference from `from` to a file the app really has, or null. */
const known = (
  files: AppFiles,
  from: string,
  ref: string
): ResolvedPath | null => {
  const resolved = resolveAppPath(from, ref);
  return resolved && files[resolved.path] !== undefined ? resolved : null;
};

// ---- Attributes ------------------------------------------------------------------------------

const ATTRIBUTE =
  /(?<name>[^\s"'=<>/]+)(?:\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'=<>`]+)))?/gu;

const attributesOf = (raw: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const match of raw.matchAll(ATTRIBUTE)) {
    const { name, double, single, bare } = match.groups ?? {};
    if (name) {
      out.set(name.toLowerCase(), double ?? single ?? bare ?? "");
    }
  }
  return out;
};

const escapeAttribute = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

const attributesText = (attributes: Map<string, string>): string =>
  [...attributes]
    .map(([name, value]) =>
      value === "" ? ` ${name}` : ` ${name}="${escapeAttribute(value)}"`
    )
    .join("");

const decodeEntities = (value: string): string =>
  value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

/** Inline code can't close its own element early. */
const escapeInline = (code: string, tag: "script" | "style"): string =>
  code.replace(new RegExp(`</${tag}`, "giu"), `<\\/${tag}`);

// ---- CSS ----------------------------------------------------------------------------------

const CSS_IMPORT =
  /@import\s+(?:url\(\s*)?(?<quote>["']?)(?<ref>[^"')\s;]+)\k<quote>\s*\)?\s*(?<media>[^;]*);/giu;
const CSS_URL = /url\(\s*(?<quote>["']?)(?<ref>[^"')]+)\k<quote>\s*\)/giu;
const WHITESPACE = /\s+/u;

type Groups = Record<string, string | undefined>;
/** The named groups a `String.replace` callback gets last. */
const groupsOf = (args: unknown[]): Groups => (args.at(-1) ?? {}) as Groups;

/** CSS with its imports inlined and its url()s as data URLs. */
export const inlineCss = (
  css: string,
  from: string,
  files: AppFiles,
  depth = 0
): string =>
  css
    .replace(CSS_IMPORT, (whole: string, ...rest: unknown[]) => {
      const { ref = "", media = "" } = groupsOf(rest);
      const found = known(files, from, ref);
      if (!found || depth >= CSS_IMPORT_DEPTH_MAX) {
        return found ? "" : whole;
      }
      const inner = inlineCss(
        files[found.path] ?? "",
        found.path,
        files,
        depth + 1
      );
      return media.trim() ? `@media ${media.trim()}{${inner}}` : inner;
    })
    .replace(CSS_URL, (whole: string, ...rest: unknown[]) => {
      const { ref = "" } = groupsOf(rest);
      const found = known(files, from, ref);
      return found
        ? `url("${fileDataUrl(found.path, files[found.path] ?? "")}")`
        : whole;
    });

// ---- JS modules ---------------------------------------------------------------------------

/** `from "x"`, `import "x"` and `import("x")`. */
const SPECIFIER =
  /(?<lead>\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(?<quote>["'])(?<ref>[^"'\n]+)\k<quote>/gu;

export const moduleIdOf = (path: string): string => `${MODULE_PREFIX}${path}`;

/** A module with its relative imports pointing at the import map's ids. */
export const rewriteModule = (
  source: string,
  from: string,
  files: AppFiles
): string =>
  source.replace(SPECIFIER, (whole: string, ...rest: unknown[]) => {
    const { lead = "", quote = "", ref = "" } = groupsOf(rest);
    const relative =
      ref.startsWith("./") || ref.startsWith("../") || ref.startsWith("/");
    const found = relative ? known(files, from, ref) : null;
    return found ? `${lead}${quote}${moduleIdOf(found.path)}${quote}` : whole;
  });

/** The import map: every JS and JSON file by its `@app/` id. */
export const importMapOf = (files: AppFiles): Record<string, string> => {
  const imports: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    if (isScriptPath(path)) {
      imports[moduleIdOf(path)] = fileDataUrl(
        path,
        rewriteModule(content, path, files)
      );
    } else if (path.endsWith(".json")) {
      imports[moduleIdOf(path)] = fileDataUrl(path, content);
    }
  }
  return imports;
};

// ---- Pages --------------------------------------------------------------------------------

const ELEMENT =
  /<script\b(?<scriptRaw>[^>]*)>(?<scriptBody>[\s\S]*?)<\/script\s*>|<style\b(?<styleRaw>[^>]*)>(?<styleBody>[\s\S]*?)<\/style\s*>|<(?<tag>link|img|source|video|audio|input|track)\b(?<tagRaw>[^>]*?)\/?>/giu;

const MEDIA_ATTRIBUTES = ["src", "poster"] as const;

const scriptElement = (
  raw: string,
  body: string,
  page: string,
  files: AppFiles
): string => {
  const attributes = attributesOf(raw);
  const type = attributes.get("type")?.toLowerCase() ?? "";
  const isModule = type === "module";
  const src = attributes.get("src");
  if (src !== undefined) {
    const found = known(files, page, decodeEntities(src));
    if (!found) {
      return `<script${raw}>${body}</script>`;
    }
    attributes.delete("src");
    if (isModule) {
      return `<script${attributesText(attributes)}>import "${moduleIdOf(found.path)}";</script>`;
    }
    return `<script${attributesText(attributes)}>${escapeInline(files[found.path] ?? "", "script")}</script>`;
  }
  return isModule
    ? `<script${raw}>${rewriteModule(body, page, files)}</script>`
    : `<script${raw}>${body}</script>`;
};

const linkElement = (
  raw: string,
  page: string,
  files: AppFiles,
  whole: string
): string => {
  const attributes = attributesOf(raw);
  const rel = (attributes.get("rel") ?? "").toLowerCase().split(WHITESPACE);
  const href = attributes.get("href");
  const found = href ? known(files, page, decodeEntities(href)) : null;
  if (!found) {
    return whole;
  }
  if (rel.includes("stylesheet")) {
    const media = attributes.get("media");
    const css = inlineCss(files[found.path] ?? "", found.path, files);
    return `<style data-file="${escapeAttribute(found.path)}"${media ? ` media="${escapeAttribute(media)}"` : ""}>${escapeInline(css, "style")}</style>`;
  }
  attributes.set("href", fileDataUrl(found.path, files[found.path] ?? ""));
  return `<link${attributesText(attributes)}>`;
};

const mediaElement = (
  tag: string,
  raw: string,
  page: string,
  files: AppFiles,
  whole: string
): string => {
  const attributes = attributesOf(raw);
  let changed = false;
  for (const name of MEDIA_ATTRIBUTES) {
    const value = attributes.get(name);
    const found = value ? known(files, page, decodeEntities(value)) : null;
    if (found) {
      attributes.set(name, fileDataUrl(found.path, files[found.path] ?? ""));
      changed = true;
    }
  }
  return changed ? `<${tag}${attributesText(attributes)}>` : whole;
};

/** A page's HTML with its references to other files served inline. */
export const inlinePage = (
  html: string,
  page: string,
  files: AppFiles
): string =>
  html.replace(ELEMENT, (whole: string, ...rest: unknown[]) => {
    const { scriptRaw, scriptBody, styleRaw, styleBody, tag, tagRaw } =
      groupsOf(rest);
    if (scriptRaw !== undefined) {
      return scriptElement(scriptRaw, scriptBody ?? "", page, files);
    }
    if (styleRaw !== undefined) {
      return `<style${styleRaw}>${escapeInline(inlineCss(styleBody ?? "", page, files), "style")}</style>`;
    }
    const name = (tag ?? "").toLowerCase();
    if (name === "link") {
      return linkElement(tagRaw ?? "", page, files, whole);
    }
    return mediaElement(name, tagRaw ?? "", page, files, whole);
  });

/** JSON for inside a `<script>`: nothing in it can close the element. */
const scriptJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

/** Assets JS can ask for by path (handoff.asset): everything but code. */
const assetsOf = (files: AppFiles): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    if (!(isPagePath(path) || isScriptPath(path) || path.endsWith(".css"))) {
      out[path] = fileDataUrl(path, content);
    }
  }
  return out;
};

/** What a multi-file app's `window.handoff` adds: its page, files and navigation. */
const navigationJs = (
  files: AppFiles,
  at: ResolvedPath
): { bridge: string; after: string } => {
  const page = {
    path: at.path,
    search: at.search,
    hash: at.hash,
    params: Object.fromEntries(new URLSearchParams(at.search)),
  };
  const bridge = [
    `page:Object.freeze(${scriptJson(page)}),`,
    `files:Object.freeze(${scriptJson(Object.keys(files))}),`,
    `asset:((assets)=>(path)=>assets[String(path).replace(/^\\.?\\//,"")]??null)(${scriptJson(assetsOf(files))}),`,
    'navigate:(href)=>call("navigate",{href:String(href)}),',
    'back:()=>call("back",{}),',
  ].join("");
  const after = [
    "(()=>{const external=/^[a-z][a-z0-9+.-]*:|^\\/\\//i;",
    'document.addEventListener("click",(event)=>{if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;',
    'const link=event.target instanceof Element?event.target.closest("a[href]"):null;if(!link||(link.target&&link.target!=="_self"))return;',
    'const href=link.getAttribute("href")||"";if(href.startsWith("#"))return;event.preventDefault();if(external.test(href))return;',
    "window.handoff.navigate(href).catch((error)=>console.error(error))});",
    'const hash=window.handoff.page.hash;if(hash.length>1){addEventListener("DOMContentLoaded",()=>{document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView()})}})();',
  ].join("");
  return { bridge, after };
};

/**
 * One page of a multi-file app as the frame's document: the policy first,
 * then the theme, the kit, the import map and the bridge, then the page
 * with its files served inline.
 */
export const customAppPageDoc = (
  files: AppFiles,
  at: ResolvedPath,
  vars: ThemeVars,
  mode: string,
  locale?: FrameLocale
): string => {
  const html = (files[at.path] ?? "").replace(DOCTYPE, "");
  const { bridge, after } = navigationJs(files, at);
  return [
    "<!doctype html>",
    `<meta http-equiv="Content-Security-Policy" content="${APP_FILES_CSP}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<style id="hx-theme">${rootRule(vars)}</style>`,
    `<style id="hx-kit">${KIT_CSS}</style>`,
    `<script type="importmap">${scriptJson({ imports: importMapOf(files) })}</script>`,
    `<script>document.documentElement.dataset.theme=${JSON.stringify(mode)};${localeJs(locale)}${bridgeJsWith(`${langMember(locale)}${bridge}`)}${after}</script>`,
    inlinePage(html, at.path, files),
  ].join("");
};
