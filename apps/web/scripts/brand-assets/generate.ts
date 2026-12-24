/**
 * Regenerates every brand image from the logo paths in
 * src/components/brand/logo.tsx: favicon.svg, favicon.ico (16/32/48),
 * icon-192/512.png, icon-maskable-512.png, apple-touch-icon.png and
 * og-image.png in apps/web/public.
 *
 * Run from apps/web:
 *   bun run brand-assets                 everything in public/
 *   bun run brand-assets og              og-image.png alone
 *   bun run brand-assets desktop [dir]   the desktop app's icons (png, ico,
 *                                        icns); dir defaults to
 *                                        ../desktop/src-tauri/icons
 * Needs a Chromium on PATH (or $CHROMIUM_BIN). The output is committed; rerun
 * only when the brand or the OG copy changes. Palette: DESIGN.md 11.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  LOGO_BALL_PATH,
  LOGO_INK_PATH,
  LOGO_INK_PATH_SMALL,
  LOGO_VIEW_BOX,
} from "../../src/components/brand/logo.tsx";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(SCRIPT_DIR, "../..");
const PUBLIC_DIR = join(WEB_ROOT, "public");
const DESKTOP_ICON_DIR = resolve(WEB_ROOT, "../desktop/src-tauri/icons");
const FONT_DIR = join(WEB_ROOT, "node_modules/@fontsource-variable");
const BROWSERS = ["chromium", "chromium-browser", "google-chrome"];

const PAPER = "#f5f3ef";
const INK = "#1c1b19";
const ORANGE = "#e53e1e";

/** Icons up to this many px use the mark without slits. */
const SIMPLE_MAX = 64;
/** Corner radius of a rounded tile, as a share of its edge. */
const TILE_RADIUS = 0.225;
/** macOS draws app icons as an 824px tile on a 1024px canvas. */
const MAC_TILE = 824 / 1024;

const fail = (message: string): never => {
  console.error(`brand-assets: ${message}`);
  process.exit(1);
};

const which = (bin: string): string | undefined => {
  const result = spawnSync("which", [bin], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : undefined;
};

const findBrowser = (): string => {
  const candidates = [process.env.CHROMIUM_BIN, ...BROWSERS.map(which)];
  const found = candidates.find((c): c is string => Boolean(c));
  return found ?? fail("no Chromium found. Install one or set CHROMIUM_BIN.");
};

interface TileOptions {
  /** Edge of the mark as a share of the tile. */
  mark: number;
  /** Rounded corners; false fills the square for platforms that mask it. */
  rounded?: boolean;
  /** Edge of the tile as a share of the canvas. */
  tile?: number;
}

const FULL_TILE: TileOptions = { mark: 0.66, rounded: true };
const SMALL_TILE: TileOptions = { mark: 0.76, rounded: true };

/** The app icon as SVG markup: warm white tile, ink posts, orange ball. */
const tileSvg = (
  size: number,
  { mark, rounded = false, tile = 1 }: TileOptions
): string => {
  const edge = size * tile;
  const inset = (size - edge) / 2;
  const markEdge = edge * mark;
  const markInset = (size - markEdge) / 2;
  const [viewX, viewY, viewEdge] = LOGO_VIEW_BOX.split(" ").map(Number);
  const ink = size > SIMPLE_MAX ? LOGO_INK_PATH : LOGO_INK_PATH_SMALL;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <title>Handoff AI</title>
  <rect x="${inset}" y="${inset}" width="${edge}" height="${edge}" rx="${rounded ? edge * TILE_RADIUS : 0}" fill="${PAPER}" />
  <g transform="translate(${markInset} ${markInset}) scale(${markEdge / viewEdge}) translate(${-viewX} ${-viewY})">
    <path d="${ink}" fill="${INK}" />
    <path d="${LOGO_BALL_PATH}" fill="${ORANGE}" />
  </g>
</svg>
`;
};

const page = (body: string): string =>
  `<!doctype html><html><body style="margin:0;background:transparent"><div style="display:flex">${body}</div></body></html>`;

const ICO_HEADER = 6;
const ICO_ENTRY = 16;

/** Windows icon container with PNG images. */
const ico = (images: { png: Buffer; size: number }[]): Buffer => {
  const header = Buffer.alloc(ICO_HEADER + ICO_ENTRY * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  for (const [index, { png, size }] of images.entries()) {
    const at = ICO_HEADER + ICO_ENTRY * index;
    // 0 stands for 256.
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  }
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
};

/** icns slots that hold a PNG, with their pixel size. */
const ICNS_SLOTS: [string, number][] = [
  ["ic11", 32],
  ["ic12", 64],
  ["ic07", 128],
  ["ic13", 256],
  ["ic08", 256],
  ["ic14", 512],
  ["ic09", 512],
  ["ic10", 1024],
];

const chunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(8);
  head.write(type, 0, "ascii");
  head.writeUInt32BE(data.length + head.length, 4);
  return Buffer.concat([head, data]);
};

/** PNG files of the desktop app (Tauri's default set). */
const DESKTOP_PNGS: [string, number][] = [
  ["32x32.png", 32],
  ["64x64.png", 64],
  ["128x128.png", 128],
  ["128x128@2x.png", 256],
  ["icon.png", 512],
  ["StoreLogo.png", 50],
  ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((size): [string, number] => [
    `Square${size}x${size}Logo.png`,
    size,
  ]),
];

type Render = (html: string, width: number, height: number) => Buffer;

const createRenderer = (): Render => {
  const browser = findBrowser();
  const tmp = mkdtempSync(join(tmpdir(), "handoff-brand-"));
  let count = 0;
  return (html, width, height) => {
    count += 1;
    const htmlPath = join(tmp, `${count}.html`);
    const out = join(tmp, `${count}.png`);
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
      fail(`Chromium failed rendering image ${count}`);
    }
    return readFileSync(out);
  };
};

const main = (): void => {
  const [target, desktopDir = DESKTOP_ICON_DIR] = process.argv.slice(2);
  const render = createRenderer();
  const icon = (size: number, options?: TileOptions): Buffer => {
    const fallback = size > SIMPLE_MAX ? FULL_TILE : SMALL_TILE;
    return render(page(tileSvg(size, options ?? fallback)), size, size);
  };
  const icoOf = (sizes: number[]): Buffer =>
    ico(sizes.map((size) => ({ png: icon(size), size })));

  if (target === "desktop") {
    const dir = resolve(desktopDir);
    mkdirSync(dir, { recursive: true });
    for (const [name, size] of DESKTOP_PNGS) {
      writeFileSync(join(dir, name), icon(size));
    }
    writeFileSync(join(dir, "handoff.ico"), icoOf([16, 24, 32, 48, 64, 256]));
    const slots = ICNS_SLOTS.map(([type, size]) =>
      chunk(type, icon(size, { ...FULL_TILE, tile: MAC_TILE }))
    );
    // macOS caches app icons by file name: rename this file (here and in
    // tauri.conf.json) when the drawing changes, or updates keep the old one.
    writeFileSync(
      join(dir, "handoff.icns"),
      chunk("icns", Buffer.concat(slots))
    );
    console.log(`brand-assets: desktop icons written to ${dir}`);
    return;
  }

  const geist = "geist/files/geist-latin-wght-normal.woff2";
  const geistMono = "geist-mono/files/geist-mono-latin-wght-normal.woff2";
  const ogHtml = readFileSync(join(SCRIPT_DIR, "og-image.html"), "utf8")
    .replaceAll("{{LOGO_VIEW_BOX}}", LOGO_VIEW_BOX)
    .replaceAll("{{LOGO_INK_PATH}}", LOGO_INK_PATH)
    .replaceAll("{{LOGO_INK_PATH_SMALL}}", LOGO_INK_PATH_SMALL)
    .replaceAll("{{LOGO_BALL_PATH}}", LOGO_BALL_PATH)
    .replaceAll("{{GEIST_URL}}", pathToFileURL(join(FONT_DIR, geist)).href)
    .replaceAll(
      "{{GEIST_MONO_URL}}",
      pathToFileURL(join(FONT_DIR, geistMono)).href
    );
  writeFileSync(join(PUBLIC_DIR, "og-image.png"), render(ogHtml, 1200, 630));
  if (target === "og") {
    console.log("brand-assets: og-image.png done");
    return;
  }

  const icons: [string, number, TileOptions][] = [
    ["icon-512.png", 512, FULL_TILE],
    ["icon-192.png", 192, FULL_TILE],
    // Solid: the platform cuts the shape. Maskable stays in the 80% safe zone.
    ["icon-maskable-512.png", 512, { mark: 0.52 }],
    ["apple-touch-icon.png", 180, { mark: 0.62 }],
  ];
  for (const [name, size, options] of icons) {
    writeFileSync(join(PUBLIC_DIR, name), icon(size, options));
  }
  writeFileSync(join(PUBLIC_DIR, "favicon.ico"), icoOf([16, 32, 48]));
  writeFileSync(join(PUBLIC_DIR, "favicon.svg"), tileSvg(32, SMALL_TILE));
  console.log("brand-assets: done");
};

main();
