/**
 * Exports the public pages as plain files, for hosts without a server.
 *
 *   SITE_URL=https://example.github.io/handoff bun scripts/export-site.ts
 *
 * Builds the app in static mode, asks the built server for every public page
 * and writes them to `dist-site/` (`/features` becomes `features.html`).
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const WEB = resolve(import.meta.dirname, "..");
const OUT = join(WEB, "dist-site");
const PORT = "4180";
const READY_TRIES = 100;
const READY_WAIT_MS = 200;
/** Nothing answers here: static pages never talk to a backend. */
const NO_BACKEND = "https://no-backend.invalid";

const siteUrl = new URL(process.env.SITE_URL ?? "http://localhost:4181");
const base = siteUrl.pathname.replace(/\/*$/u, "/");
const env = {
  ...process.env,
  PORT,
  SITE_BASE: base,
  VITE_CONVEX_SITE_URL: NO_BACKEND,
  VITE_CONVEX_URL: NO_BACKEND,
  VITE_SITE_URL: siteUrl.href,
  VITE_STATIC_SITE: "1",
};

const build = spawn("bun", ["run", "build"], {
  cwd: WEB,
  env,
  stdio: "inherit",
});
const [buildCode] = await once(build, "exit");
if (buildCode !== 0) {
  throw new Error("The build failed.");
}

const server = spawn("bun", [".output/server/index.mjs"], {
  cwd: WEB,
  env,
  stdio: ["ignore", "ignore", "inherit"],
});

const load = (path: string): Promise<Response> =>
  fetch(`http://127.0.0.1:${PORT}${base}${path}`);

const waitUntilReady = async (): Promise<void> => {
  for (let attempt = 0; attempt < READY_TRIES; attempt += 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one try at a time
      await load("");
      return;
    } catch {
      await sleep(READY_WAIT_MS);
    }
  }
  throw new Error("The built server did not start.");
};

const save = async (
  path: string,
  file: string,
  status = 200
): Promise<string> => {
  const response = await load(path);
  if (response.status !== status) {
    throw new Error(`/${path} answered ${response.status}, not ${status}.`);
  }
  const body = await response.text();
  // A page that failed to render still answers, with an empty shell.
  if (file.endsWith(".html") && !body.includes("<h1")) {
    throw new Error(`/${path} rendered without its content.`);
  }
  const target = join(OUT, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, body);
  return body;
};

/** Site paths in the sitemap that work without a server. */
const pagesIn = (sitemap: string): string[] =>
  [...sitemap.matchAll(/<loc>(?<url>[^<]+)<\/loc>/gu)].map(({ groups }) =>
    new URL(groups?.url ?? siteUrl).pathname.slice(base.length)
  );

try {
  await waitUntilReady();
  await rm(OUT, { force: true, recursive: true });
  await cp(join(WEB, ".output/public"), OUT, { recursive: true });
  const pages = pagesIn(await save("sitemap.xml", "sitemap.xml"));
  await Promise.all([
    ...[...pages, "privacy", "terms"].map((page) =>
      save(page, page ? `${page}.html` : "index.html")
    ),
    save("page-that-does-not-exist", "404.html", 404),
  ]);
  // GitHub Pages would otherwise skip files that start with an underscore.
  await writeFile(join(OUT, ".nojekyll"), "");
} finally {
  server.kill();
}
