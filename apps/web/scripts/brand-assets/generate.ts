/**
 * Regenerates every brand asset in apps/web/public from the logo geometry:
 * og-image.png (1200x630), icon-192/512.png, icon-maskable-512.png,
 * apple-touch-icon.png, favicon.ico (16/32/48) and favicon.svg.
 *
 * Run from apps/web:  bun run brand-assets      (or `bun run brand-assets og`
 * for og-image.png alone, which needs no ImageMagick)
 * Needs a Chromium on PATH (or $CHROMIUM_BIN) and ImageMagick (`magick`).
 * The output is committed; rerun only when the brand or the OG copy changes.
 * Palette: DESIGN.md cool Handoff neutrals (tile #0d0f15, mark #ffffff).
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { libraryMark } from "@handoff/backend/convex/marks/stored";
import type { MarkSpec } from "@handoff/backend/convex/marks/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentMark } from "../../src/components/avatars/agent-mark.tsx";
import { LOGO_MARK_PATH } from "../../src/components/brand/logo.tsx";
import { LEAD_MARK } from "../../src/lib/agent-marks.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(SCRIPT_DIR, "../..");
const PUBLIC_DIR = join(WEB_ROOT, "public");
const FONT_DIR = join(WEB_ROOT, "node_modules/@fontsource-variable");
const TILE = "#0d0f15";
const MARK = "#ffffff";
const BROWSERS = ["chromium", "chromium-browser", "google-chrome"];

const which = (bin: string): string | undefined => {
  const result = spawnSync("which", [bin], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : undefined;
};

const fail = (message: string): never => {
  console.error(`brand-assets: ${message}`);
  process.exit(1);
};

const findBrowser = (): string => {
  const candidates = [process.env.CHROMIUM_BIN, ...BROWSERS.map(which)];
  const found = candidates.find((c): c is string => Boolean(c));
  return found ?? fail("no Chromium found. Install one or set CHROMIUM_BIN.");
};

const tileHtml = (size: number, rounded: boolean): string => `<!doctype html>
<html><body style="margin:0;background:transparent">
<svg width="${size}" height="${size}" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">
<rect width="32" height="32" fill="${TILE}" ${rounded ? 'rx="9"' : ""} />
<g transform="translate(3.5 3.5) scale(1.04)"><path d="${LOGO_MARK_PATH}" fill="none" stroke="${MARK}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" /></g>
</svg></body></html>`;

const faviconSvg = `<svg
  height="32"
  viewBox="0 0 32 32"
  width="32"
  xmlns="http://www.w3.org/2000/svg"
>
  <title>Handoff AI</title>
  <style>
  .tile {
    fill: ${TILE};
  }
  .mark {
    stroke: ${MARK};
  }
  @media (prefers-color-scheme: dark) {
    .tile {
      fill: #e6e8eb;
    }
    .mark {
      stroke: #0b0c0f;
    }
  }
  </style>
  <rect class="tile" height="32" rx="9" width="32" />
  <g transform="translate(3.5 3.5) scale(1.04)">
    <path
      class="mark"
      d="${LOGO_MARK_PATH}"
      fill="none"
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width="3.2"
    />
  </g>
</svg>
`;

const OG_MARK_PX = 34;

const ogMark = (spec: MarkSpec, state: "idle" | "working"): string =>
  renderToStaticMarkup(
    createElement(AgentMark, { size: OG_MARK_PX, spec, state })
  );

const main = (): void => {
  const browser = findBrowser();
  const ogOnly = process.argv.includes("og");
  if (!(ogOnly || which("magick"))) {
    fail("ImageMagick `magick` not found on PATH.");
  }
  const tmp = mkdtempSync(join(tmpdir(), "handoff-brand-"));
  mkdirSync(PUBLIC_DIR, { recursive: true });

  const shoot = (
    html: string,
    name: string,
    width: number,
    height: number,
    out: string
  ): void => {
    const htmlPath = join(tmp, `${name}.html`);
    writeFileSync(htmlPath, html);
    const proc = spawnSync(
      browser,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--default-background-color=00000000",
        `--window-size=${width},${height}`,
        `--screenshot=${out}`,
        pathToFileURL(htmlPath).href,
      ],
      { stdio: "ignore" }
    );
    if (proc.status !== 0) {
      fail(`Chromium failed rendering ${name}`);
    }
  };

  const template = readFileSync(join(SCRIPT_DIR, "og-image.html"), "utf8");
  const ogHtml = template
    .replaceAll("{{LOGO_MARK_PATH}}", LOGO_MARK_PATH)
    .replaceAll("{{LEAD_MARK}}", ogMark(LEAD_MARK, "idle"))
    .replaceAll("{{FIXER_MARK}}", ogMark(libraryMark("fixer"), "working"))
    .replaceAll(
      "{{GEIST_URL}}",
      pathToFileURL(join(FONT_DIR, "geist/files/geist-latin-wght-normal.woff2"))
        .href
    )
    .replaceAll(
      "{{GEIST_MONO_URL}}",
      pathToFileURL(
        join(FONT_DIR, "geist-mono/files/geist-mono-latin-wght-normal.woff2")
      ).href
    );
  shoot(ogHtml, "og", 1200, 630, join(PUBLIC_DIR, "og-image.png"));
  if (ogOnly) {
    console.log("brand-assets: og-image.png done");
    return;
  }

  const icons: [string, number, boolean][] = [
    ["icon-512.png", 512, true],
    ["icon-192.png", 192, true],
    ["icon-maskable-512.png", 512, false],
    ["apple-touch-icon.png", 180, false],
  ];
  for (const [name, size, rounded] of icons) {
    shoot(tileHtml(size, rounded), name, size, size, join(PUBLIC_DIR, name));
  }

  const favs = [16, 32, 48].map((s) => join(tmp, `favicon-${s}.png`));
  for (const [i, s] of [16, 32, 48].entries()) {
    shoot(tileHtml(s, true), `fav${s}`, s, s, favs[i]);
  }
  const magick = spawnSync("magick", [
    ...favs,
    join(PUBLIC_DIR, "favicon.ico"),
  ]);
  if (magick.status !== 0) {
    fail("magick failed building favicon.ico");
  }

  writeFileSync(join(PUBLIC_DIR, "favicon.svg"), faviconSvg);
  console.log("brand-assets: done");
};

main();
