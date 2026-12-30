/**
 * Builds Handoff's browser extension:
 *   dist/                    the unpacked extension (Load unpacked; the
 *                            desktop app bundles it, build-resources.ts)
 *   handoff-extension.zip    the same, store-ready (no "key": the Chrome
 *                            Web Store gives the listing its own id)
 *
 * Run: bun run --cwd apps/extension build
 */
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { zipStored } from "./zip.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const ZIP = join(ROOT, "handoff-extension.zip");

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
cpSync(join(ROOT, "static"), DIST, { recursive: true });

/** The slice of `Bun.build` used here (this script runs under bun). */
interface BunGlobal {
  build: (options: {
    entrypoints: string[];
    format: "esm";
    minify: boolean;
    outdir: string;
    target: "browser";
  }) => Promise<{ logs: unknown[]; success: boolean }>;
}
const bun = (globalThis as { Bun?: BunGlobal }).Bun;
if (!bun) {
  throw new Error("Run this script with bun.");
}

const built = await bun.build({
  entrypoints: ["background.ts", "pair.ts", "popup.ts"].map((name) =>
    join(ROOT, "src", name)
  ),
  outdir: DIST,
  target: "browser",
  format: "esm",
  minify: false,
});
if (!built.success) {
  for (const log of built.logs) {
    console.error(log);
  }
  process.exit(1);
}

const entries = filesUnder(DIST).map((path) => {
  const name = relative(DIST, path).split("\\").join("/");
  if (name !== "manifest.json") {
    return { name, data: readFileSync(path) };
  }
  const { key: _devKey, ...manifest } = JSON.parse(
    readFileSync(path, "utf8")
  ) as Record<string, unknown>;
  return {
    name,
    data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`),
  };
});
writeFileSync(ZIP, zipStored(entries));
console.log(`extension: ${DIST} and ${ZIP}`);
