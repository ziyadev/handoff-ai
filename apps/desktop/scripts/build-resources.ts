/**
 * Assembles what the Tauri bundle ships (apps/desktop/src-tauri):
 *
 *   resources/host.js               the host (apps/desktop/host), runtime included
 *   resources/watcher-runner.js     runs one routine check in its sandbox (host watcher-runner.ts)
 *   resources/web/                  TanStack Start server + assets, built for the desktop ports
 *   resources/convex-local-backend  Convex local backend for the target ([.exe])
 *   resources/convex-push.json      prebuilt Convex functions (replayed by the host)
 *   resources/browser-tools/        @playwright/mcp + playwright(-core), the agents' web browser
 *   resources/browser-extension/    Handoff's browser extension, unpacked (apps/extension), and its
 *                                   store-ready handoff-extension.zip
 *   resources/manifest.json         versions, for support/debugging
 *   binaries/handoff-bun-<target-triple> the bun sidecar (Tauri `externalBin` naming, [.exe])
 *
 *   bun apps/desktop/scripts/build-resources.ts [--target <rust triple>] [--without-runtime]
 *
 * --target defaults to this machine's triple. --without-runtime leaves the
 * local runtime out of host.js (as if HANDOFF_WITHOUT_RUNTIME=1), to debug the
 * rest of the stack.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

/** Convex local backend release (github.com/convex/convex-backend). Bump with the convex npm package. */
const CONVEX_BACKEND_VERSION = "precompiled-2026-12-21-26984c6";
/** Bundled bun: the version running this script (packageManager in package.json). */
const BUN_VERSION = process.versions.bun;
const BUILD_BACKEND_PORT_TRIES = 20;
const BACKEND_START_TIMEOUT_MS = 60_000;
const POLL_MS = 250;

const DESKTOP = join(import.meta.dirname, "..");
const ROOT = join(DESKTOP, "../..");
const WEB = join(ROOT, "apps/web");
const BACKEND = join(ROOT, "packages/backend");
const TAURI = join(DESKTOP, "src-tauri");
const RESOURCES = join(TAURI, "resources");
const BINARIES = join(TAURI, "binaries");
const CACHE = join(DESKTOP, ".cache");

const DESKTOP_WEB_ENV = {
  VITE_CONVEX_URL: "http://127.0.0.1:13210",
  VITE_CONVEX_SITE_URL: "http://127.0.0.1:13211",
  VITE_SITE_URL: "http://127.0.0.1:14000",
  // The app opens on sign-in / the workspace, never the marketing page.
  VITE_HANDOFF_DESKTOP: "1",
};

/** Rust target triple -> release asset names. Windows on ARM runs the x64 build. */
const TARGETS: Record<string, { bun: string; convex: string; exe: string }> = {
  "aarch64-apple-darwin": {
    bun: "bun-darwin-aarch64",
    convex: "convex-local-backend-aarch64-apple-darwin",
    exe: "",
  },
  "x86_64-apple-darwin": {
    bun: "bun-darwin-x64-baseline",
    convex: "convex-local-backend-x86_64-apple-darwin",
    exe: "",
  },
  "aarch64-unknown-linux-gnu": {
    bun: "bun-linux-aarch64",
    convex: "convex-local-backend-aarch64-unknown-linux-gnu",
    exe: "",
  },
  "x86_64-unknown-linux-gnu": {
    bun: "bun-linux-x64-baseline",
    convex: "convex-local-backend-x86_64-unknown-linux-gnu",
    exe: "",
  },
  "x86_64-pc-windows-msvc": {
    bun: "bun-windows-x64-baseline",
    convex: "convex-local-backend-x86_64-pc-windows-msvc",
    exe: ".exe",
  },
};

const say = (message: string): void => {
  process.stdout.write(`build-resources | ${message}\n`);
};

const fail = (message: string): never => {
  process.stderr.write(`build-resources | ${message}\n`);
  process.exit(1);
};

const run = (
  command: string,
  args: string[],
  opts: { cwd?: string; env?: Record<string, string> } = {}
): void => {
  const result = spawnSync(command, args, {
    cwd: opts.cwd ?? ROOT,
    env: { ...process.env, ...opts.env },
    stdio: "inherit",
    shell: false,
  });
  if (result.status !== 0) {
    fail(`\`${command} ${args.join(" ")}\` failed (exit ${result.status}).`);
  }
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const hostTriple = (): string => {
  const rustc = spawnSync("rustc", ["-vV"], { encoding: "utf8" });
  const line = rustc.stdout
    ?.split("\n")
    .find((value) => value.startsWith("host: "));
  if (line) {
    return line.slice("host: ".length).trim();
  }
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  if (process.platform === "darwin") {
    return `${arch}-apple-darwin`;
  }
  if (process.platform === "win32") {
    return "x86_64-pc-windows-msvc";
  }
  return `${arch}-unknown-linux-gnu`;
};

const download = async (url: string, file: string): Promise<void> => {
  if (existsSync(file)) {
    return;
  }
  say(`downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok) {
    fail(`download failed (HTTP ${response.status}): ${url}`);
  }
  const partial = `${file}.part`;
  writeFileSync(partial, new Uint8Array(await response.arrayBuffer()));
  cpSync(partial, file);
  rmSync(partial);
};

/** Extracts a .zip: `unzip` on Linux, bsdtar (`tar -xf`) on macOS and Windows. */
const unzip = (zip: string, dest: string): void => {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  if (process.platform === "linux") {
    run("unzip", ["-q", "-o", zip, "-d", dest]);
  } else {
    run("tar", ["-xf", zip, "-C", dest]);
  }
};

/** Finds `name` anywhere under `dir` (release zips nest it in a folder or not). */
const findFile = (dir: string, name: string): string => {
  for (const entry of readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isFile() && entry.name === name) {
      return join(entry.parentPath, entry.name);
    }
  }
  return fail(`${name} not found in ${dir}`);
};

/** Downloads (cached in apps/desktop/.cache) and unpacks the backend for `triple`. */
const convexBackendFor = async (triple: string): Promise<string> => {
  const target = TARGETS[triple] ?? fail(`unsupported target ${triple}`);
  const zip = join(CACHE, `${CONVEX_BACKEND_VERSION}-${target.convex}.zip`);
  await download(
    `https://github.com/convex/convex-backend/releases/download/${CONVEX_BACKEND_VERSION}/${target.convex}.zip`,
    zip
  );
  const dir = join(CACHE, `${CONVEX_BACKEND_VERSION}-${target.convex}`);
  const binary = join(dir, `convex-local-backend${target.exe}`);
  if (!existsSync(binary)) {
    unzip(zip, dir);
  }
  chmodSync(binary, 0o755);
  return binary;
};

const bunFor = async (triple: string): Promise<string> => {
  const target = TARGETS[triple] ?? fail(`unsupported target ${triple}`);
  const zip = join(CACHE, `bun-v${BUN_VERSION}-${target.bun}.zip`);
  await download(
    `https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/${target.bun}.zip`,
    zip
  );
  const dir = join(CACHE, `bun-v${BUN_VERSION}-${target.bun}`);
  if (!existsSync(dir)) {
    unzip(zip, dir);
  }
  const binary = findFile(dir, `bun${target.exe}`);
  chmodSync(binary, 0o755);
  return binary;
};

/**
 * The Windows backend needs the MSVC runtime, which a fresh Windows may lack.
 * Ship the build machine's copies next to it (app-local deployment of the
 * redistributable DLLs), so the installer needs no extra prerequisite.
 */
const VC_RUNTIME_DLLS = [
  "vcruntime140.dll",
  "vcruntime140_1.dll",
  "msvcp140.dll",
];

const copyVcRuntime = (): void => {
  if (process.platform !== "win32") {
    say("not on Windows: the MSVC runtime DLLs are not bundled");
    return;
  }
  const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  for (const dll of VC_RUNTIME_DLLS) {
    const source = join(system32, dll);
    if (existsSync(source)) {
      cpSync(source, join(RESOURCES, dll));
    } else {
      say(
        `${dll} not found in ${system32}; users may need the VC++ redistributable`
      );
    }
  }
};

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen({ port: 0, host: "127.0.0.1" }, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

const buildWeb = (): void => {
  say("building the web app for the desktop ports");
  run(process.execPath, ["--bun", "vite", "build"], {
    cwd: WEB,
    env: DESKTOP_WEB_ENV,
  });
  cpSync(join(WEB, ".output"), join(RESOURCES, "web"), { recursive: true });
};

interface BunBuildResult {
  logs: unknown[];
  success: boolean;
}

/** The slice of `Bun.build` used here (this script runs under bun). */
interface BunGlobal {
  build: (options: {
    define?: Record<string, string>;
    entrypoints: string[];
    external?: string[];
    naming?: string | { chunk: string; entry: string };
    outdir: string;
    splitting?: boolean;
    plugins?: unknown[];
    target: "bun";
  }) => Promise<BunBuildResult>;
}

const CLOUDFLARE_WORKERS = /^cloudflare:workers$/u;

/**
 * Resolves `cloudflare:workers` (imported by the runtime code shared with the
 * Worker) to the local shim. The runtime's own `cloudflareShimPlugin` also
 * registers a virtual module, which `Bun.build` does not support.
 */
const cloudflareShimBuildPlugin = {
  name: "handoff-cloudflare-shim-build",
  setup(build: {
    onResolve: (
      options: { filter: RegExp },
      callback: () => { path: string }
    ) => void;
  }): void {
    build.onResolve({ filter: CLOUDFLARE_WORKERS }, () => ({
      path: join(
        ROOT,
        "packages/runtime/src/local/platform/cloudflare-workers.ts"
      ),
    }));
  },
};

/**
 * Where opt-in crash reports go (a Sentry DSN, host crash-reports.ts): baked
 * into host.js only when HANDOFF_CRASH_REPORTS_DSN is set for the build (the
 * release workflow's secret). Without it, dev builds and forks send nothing.
 */
const crashReportsDefine = (): Record<string, string> => {
  const dsn = process.env.HANDOFF_CRASH_REPORTS_DSN?.trim();
  if (!dsn) {
    return {};
  }
  say("crash reports: sending to the DSN set for this build");
  return { "process.env.HANDOFF_CRASH_REPORTS_DSN": JSON.stringify(dsn) };
};

const bundleHost = async (withoutRuntime: boolean): Promise<void> => {
  say("bundling host.js");
  const bun =
    (globalThis as { Bun?: BunGlobal }).Bun ?? fail("run this script with bun");
  const crashDefine = crashReportsDefine();
  const options = {
    entrypoints: [join(DESKTOP, "host/src/main.ts")],
    outdir: RESOURCES,
    // Lazily imported modules (pi-ai providers, OAuth flows) become chunks.
    splitting: true,
    naming: { entry: "host.js", chunk: "host-chunks/[name]-[hash].js" },
    target: "bun" as const,
  };
  const result = withoutRuntime
    ? await bun.build({
        ...options,
        external: ["@handoff/runtime/local"],
        define: {
          ...crashDefine,
          "process.env.HANDOFF_WITHOUT_RUNTIME": '"1"',
        },
      })
    : await bun.build({
        ...options,
        define: crashDefine,
        plugins: [cloudflareShimBuildPlugin],
      });
  if (!result.success) {
    for (const entry of result.logs) {
      process.stderr.write(`${String(entry)}\n`);
    }
    fail("bundling host.js failed");
  }
  // Routine checks run in their own process (host watcher-sandbox.ts): one
  // small file, the same on every OS.
  say("bundling watcher-runner.js");
  const runner = await bun.build({
    entrypoints: [join(DESKTOP, "host/src/watcher-runner.ts")],
    outdir: RESOURCES,
    naming: {
      entry: "watcher-runner.js",
      chunk: "watcher-chunks/[name]-[hash].js",
    },
    target: "bun",
  });
  if (!runner.success) {
    for (const entry of runner.logs) {
      process.stderr.write(`${String(entry)}\n`);
    }
    fail("bundling watcher-runner.js failed");
  }
};

/**
 * Writes convex-push.json: what `convex deploy` would send to start_push,
 * captured with the CLI's (hidden) --write-push-request against a throwaway
 * local backend. The host replays it on every new bundle.
 */
const writePushRequest = async (backendBinary: string): Promise<void> => {
  say("bundling the Convex functions (convex-push.json)");
  const tmp = join(CACHE, `push-backend-${Date.now()}`);
  mkdirSync(tmp, { recursive: true });
  const instanceName = "handoff-desktop-build";
  const instanceSecret = randomBytes(32).toString("hex");
  const adminKey = spawnSync(
    backendBinary,
    [
      "keygen",
      "admin-key",
      "--instance-name",
      instanceName,
      "--instance-secret",
      instanceSecret,
    ],
    { encoding: "utf8" }
  ).stdout.trim();
  if (!adminKey) {
    fail("convex-local-backend keygen failed");
  }
  let port = 0;
  let sitePort = 0;
  for (
    let attempt = 0;
    attempt < BUILD_BACKEND_PORT_TRIES && port === sitePort;
    attempt += 1
  ) {
    // biome-ignore lint/performance/noAwaitInLoops: two distinct ports, retried in order
    port = await freePort();
    sitePort = await freePort();
  }
  const backend = spawn(
    backendBinary,
    [
      "--interface",
      "127.0.0.1",
      "--port",
      String(port),
      "--site-proxy-port",
      String(sitePort),
      "--instance-name",
      instanceName,
      "--instance-secret",
      instanceSecret,
      "--local-storage",
      join(tmp, "storage"),
      "--disable-beacon",
      join(tmp, "db.sqlite3"),
    ],
    { stdio: "ignore", windowsHide: true }
  );
  const url = `http://127.0.0.1:${port}`;
  try {
    const deadline = Date.now() + BACKEND_START_TIMEOUT_MS;
    let up = false;
    while (!up && Date.now() < deadline) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: polling
        up = (await fetch(`${url}/instance_name`)).ok;
      } catch {
        await sleep(POLL_MS);
      }
    }
    if (!up) {
      fail(`the build-time Convex backend did not start on ${url}`);
    }
    run(
      process.execPath,
      [
        "x",
        "convex",
        "deploy",
        "--url",
        url,
        "--admin-key",
        adminKey,
        "--push-all-modules",
        "--write-push-request",
        // The CLI appends ".json".
        join(RESOURCES, "convex-push"),
        "--codegen",
        "disable",
        "--typecheck",
        "disable",
        "--yes",
      ],
      // Never let a developer's linked deployment leak into the build.
      { cwd: BACKEND, env: { CONVEX_DEPLOYMENT: "", CONVEX_DEPLOY_KEY: "" } }
    );
  } finally {
    backend.kill();
    await sleep(POLL_MS);
    rmSync(tmp, { recursive: true, force: true });
  }
  if (!existsSync(join(RESOURCES, "convex-push.json"))) {
    fail("convex deploy did not write convex-push.json");
  }
};

/** The packages the browser MCP server needs at run time (pure JS, any OS). */
const BROWSER_PACKAGES = ["@playwright/mcp", "playwright", "playwright-core"];

/**
 * Copies `@playwright/mcp` and its two dependencies (resolved the way node
 * would from the runtime package, symlinks followed) into
 * resources/browser-tools/node_modules, where the host runs its cli.js with
 * the bundled bun (docs/browser.md). Nothing is downloaded at run time; a
 * computer without Chrome or Edge downloads Chromium only when asked.
 */
const copyBrowserTools = (): string => {
  say("copying the browser tools (@playwright/mcp)");
  const target = join(RESOURCES, "browser-tools", "node_modules");
  let from = createRequire(join(ROOT, "packages/runtime/package.json"));
  for (const name of BROWSER_PACKAGES) {
    const manifest = from.resolve(`${name}/package.json`);
    const dir = dirname(manifest);
    cpSync(dir, join(target, name), { recursive: true, dereference: true });
    // The next package as this one sees it (bun's isolated installs).
    from = createRequire(realpathSync(manifest));
  }
  if (!existsSync(join(target, "@playwright/mcp/cli.js"))) {
    fail("the browser tools were not copied");
  }
  const { version } = JSON.parse(
    readFileSync(join(target, "@playwright/mcp/package.json"), "utf8")
  ) as { version: string };
  return version;
};

/**
 * Builds Handoff's browser extension (apps/extension) into
 * resources/browser-extension: the unpacked copy Settings points the
 * person to ("Load unpacked"), and its store-ready zip.
 */
const copyBrowserExtension = (): void => {
  say("building the browser extension");
  const extension = join(ROOT, "apps", "extension");
  run(process.execPath, ["scripts/build.ts"], { cwd: extension });
  const target = join(RESOURCES, "browser-extension");
  cpSync(join(extension, "dist"), target, { recursive: true });
  cpSync(
    join(extension, "handoff-extension.zip"),
    join(target, "..", "handoff-extension.zip")
  );
  if (!existsSync(join(target, "manifest.json"))) {
    fail("the browser extension was not built");
  }
};

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      "without-runtime": { type: "boolean", default: false },
    },
  });
  const triple = values.target ?? hostTriple();
  const target =
    TARGETS[triple] ??
    fail(
      `unsupported target ${triple} (supported: ${Object.keys(TARGETS).join(", ")})`
    );
  say(`target ${triple}`);
  rmSync(RESOURCES, { recursive: true, force: true });
  mkdirSync(RESOURCES, { recursive: true });
  mkdirSync(BINARIES, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  buildWeb();
  await bundleHost(values["without-runtime"]);
  const playwrightMcp = copyBrowserTools();
  copyBrowserExtension();

  const targetBackend = await convexBackendFor(triple);
  cpSync(targetBackend, join(RESOURCES, `convex-local-backend${target.exe}`));
  chmodSync(join(RESOURCES, `convex-local-backend${target.exe}`), 0o755);
  if (target.exe) {
    copyVcRuntime();
  }

  // Cross builds (e.g. x86_64 macOS on an arm64 runner) push with a backend
  // that runs here.
  const local = hostTriple();
  await writePushRequest(
    local === triple ? targetBackend : await convexBackendFor(local)
  );

  const bun = await bunFor(triple);
  const sidecar = join(BINARIES, `handoff-bun-${triple}${target.exe}`);
  cpSync(bun, sidecar);
  chmodSync(sidecar, 0o755);

  writeFileSync(
    join(RESOURCES, "manifest.json"),
    `${JSON.stringify(
      {
        target: triple,
        bun: BUN_VERSION,
        convexBackend: CONVEX_BACKEND_VERSION,
        playwrightMcp,
        withoutRuntime: values["without-runtime"],
        builtAt: new Date().toISOString(),
      },
      null,
      2
    )}\n`
  );
  say(`done: ${RESOURCES}, ${sidecar}`);
};

await main();
