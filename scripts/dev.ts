/**
 * `bun run dev`: the whole local stack in one terminal.
 *
 *   convex  packages/backend  `convex dev` on the local deployment (:3210 / :3211)
 *   web     apps/web          `vite dev` (:4000)
 *   worker  packages/runtime  local harness runtime (:1337; runs harness CLIs on this
 *           machine, serves the /llm gateway; `--cloudflare`: `alchemy dev`,
 *           containers in Docker)
 *
 * Output is prefixed per process. Ctrl-C (or SIGTERM) stops all three; if one
 * of them exits on its own, the others are stopped too. `convex dev` is
 * restarted a few times when it dies right after starting: the local backend
 * binary sometimes panics while calibrating its clock on some CPUs (see
 * README "Troubleshooting").
 *
 * `bun run dev --tunnel` (opt-in) also starts a cloudflared quick tunnel to
 * the Convex HTTP actions (:3211) and sets SIGNALS_PUBLIC_URL and
 * MCP_PUBLIC_URL on the local deployment, so vendors (PostHog, Vercel,
 * Linear, GitHub, ...) can deliver signals and external MCP clients can reach
 * /mcp; both are removed again on exit. Needs `cloudflared` on PATH. (Workers
 * reach /mcp without a tunnel: http://127.0.0.1:3211 with the local runtime,
 * http://host.docker.internal:3211 from `--cloudflare` containers.)
 */
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";

const ROOT = join(import.meta.dirname, "..");
const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const RESET = "\u001B[0m";

/** Ports the stack binds; a busy one means an old dev process is still up. */
const PORTS = [
  { port: 4000, owner: "web (vite)" },
  { port: 3210, owner: "local Convex backend" },
  { port: 3211, owner: "local Convex HTTP actions" },
  { port: 1337, owner: "harness runtime" },
] as const;

/** A `convex dev` that exits within this window counts as a startup crash. */
const STARTUP_CRASH_WINDOW_MS = 90_000;
const MAX_CONVEX_RESTARTS = 3;
/** Fresh local backends start in ~1s; fail a panicked start fast. */
const DEFAULT_BACKEND_STARTUP_TIMEOUT_SECS = "20";
const SHUTDOWN_GRACE_MS = 10_000;
const PORT_PROBE_TIMEOUT_MS = 500;
const LOCAL_DEPLOYMENT = /^CONVEX_DEPLOYMENT=(?<value>\S+)/mu;
const LINE_BREAK = /\r?\n$/u;
const TUNNEL_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/u;
const CONVEX_SITE_ORIGIN = "http://127.0.0.1:3211";
const ENV_SET_ATTEMPTS = 10;
const BACKEND_WAIT_ATTEMPTS = 40;
const ENV_SET_RETRY_MS = 3000;
const ENV_REMOVE_TIMEOUT_MS = 8000;
const useTunnel = process.argv.slice(2).includes("--tunnel");
const useCloudflare = process.argv.slice(2).includes("--cloudflare");
/** Deployment env for the local runtime (workers on this machine). */
const LOCAL_RUNTIME_ENV = {
  HANDOFF_MCP_INTERNAL_URL: CONVEX_SITE_ORIGIN,
  LLM_GATEWAY_URL: "http://127.0.0.1:1337/llm/v1",
} as const;

interface ProcessSpec {
  args: string[];
  color: string;
  /** Executable (default `bun`). */
  command?: string;
  cwd: string;
  env?: Record<string, string>;
  name: string;
  /** Sees every output line (stdout and stderr). */
  onLine?: (line: string) => void;
}

const SPECS: ProcessSpec[] = [
  {
    name: "convex",
    color: "\u001B[35m",
    cwd: join(ROOT, "packages/backend"),
    args: ["run", "dev"],
    env: {
      CONVEX_LOCAL_BACKEND_STARTUP_TIMEOUT_SECS:
        process.env.CONVEX_LOCAL_BACKEND_STARTUP_TIMEOUT_SECS ??
        DEFAULT_BACKEND_STARTUP_TIMEOUT_SECS,
    },
  },
  {
    name: "web",
    color: "\u001B[36m",
    cwd: join(ROOT, "apps/web"),
    args: ["run", "dev"],
  },
  {
    name: "worker",
    color: "\u001B[33m",
    cwd: join(ROOT, "packages/runtime"),
    args: useCloudflare
      ? ["run", "dev"]
      : ["--env-file=.env", "src/local/main.ts"],
  },
];

let tunnelUrl: string | null = null;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const backendDir = join(ROOT, "packages/backend");

/** Deployment env vars that follow the tunnel URL. */
const TUNNEL_ENV_VARS = ["SIGNALS_PUBLIC_URL", "MCP_PUBLIC_URL"] as const;

const setEnv = (name: string, url: string): boolean =>
  spawnSync("bunx", ["convex", "env", "set", name, url], {
    cwd: backendDir,
    stdio: "ignore",
  }).status === 0;

/** `convex env set` of TUNNEL_ENV_VARS, retried while the backend starts. */
const setPublicUrl = async (url: string): Promise<void> => {
  // Only once `convex dev` has the backend up: `convex env set` would
  // otherwise start a second local backend on the same port.
  for (let attempt = 1; attempt <= BACKEND_WAIT_ATTEMPTS; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: polling
    if (shuttingDown || (await portInUse(3210, "127.0.0.1"))) {
      break;
    }
    await sleep(ENV_SET_RETRY_MS);
  }
  for (let attempt = 1; attempt <= ENV_SET_ATTEMPTS; attempt += 1) {
    if (shuttingDown) {
      return;
    }
    if (TUNNEL_ENV_VARS.every((name) => setEnv(name, url))) {
      say(
        `Tunnel ${url} -> ${CONVEX_SITE_ORIGIN}; ${TUNNEL_ENV_VARS.join(" and ")} set.`
      );
      say(
        "Vendor webhooks can reach signals now. GitHub App: bun run setup:github-app --update-webhook --public-url " +
          url
      );
      return;
    }
    // biome-ignore lint/performance/noAwaitInLoops: retry with a delay
    await sleep(ENV_SET_RETRY_MS);
  }
  say(
    `Couldn't set ${TUNNEL_ENV_VARS.join(" / ")} on the local deployment (convex env set failed).`
  );
};

/** Points the deployment at the local runtime (or back at containers). */
const setRuntimeEnv = async (): Promise<void> => {
  for (let attempt = 1; attempt <= BACKEND_WAIT_ATTEMPTS; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: polling
    if (shuttingDown || (await portInUse(3210, "127.0.0.1"))) {
      break;
    }
    await sleep(ENV_SET_RETRY_MS);
  }
  for (const [name, value] of Object.entries(LOCAL_RUNTIME_ENV)) {
    const ok = useCloudflare
      ? spawnSync("bunx", ["convex", "env", "remove", name], {
          cwd: backendDir,
          stdio: "ignore",
        }).status === 0
      : setEnv(name, value);
    if (!ok) {
      say(`Couldn't update ${name} on the local deployment.`);
    }
  }
};

/** Drops the tunnel URL so a stale one doesn't outlive the tunnel. */
const clearPublicUrl = (): void => {
  if (!tunnelUrl) {
    return;
  }
  for (const name of TUNNEL_ENV_VARS) {
    spawnSync("bunx", ["convex", "env", "remove", name], {
      cwd: backendDir,
      stdio: "ignore",
      timeout: ENV_REMOVE_TIMEOUT_MS,
    });
  }
  tunnelUrl = null;
};

const TUNNEL_SPEC: ProcessSpec = {
  name: "tunnel",
  color: "\u001B[34m",
  command: "cloudflared",
  cwd: ROOT,
  args: ["tunnel", "--no-autoupdate", "--url", CONVEX_SITE_ORIGIN],
  onLine: (line) => {
    const url = TUNNEL_URL.exec(line)?.[0];
    if (url && url !== tunnelUrl) {
      tunnelUrl = url;
      setPublicUrl(url).catch(() => undefined);
    }
  },
};

if (useTunnel) {
  SPECS.push(TUNNEL_SPEC);
}

const NAME_WIDTH = Math.max(...SPECS.map((spec) => spec.name.length));

const prefixFor = (name: string, color: string): string => {
  const label = name.padEnd(NAME_WIDTH);
  return useColor ? `${color}${label} |${RESET} ` : `${label} | `;
};

const say = (message: string): void => {
  process.stdout.write(`${prefixFor("dev", "\u001B[32m")}${message}\n`);
};

const fail = (message: string): never => {
  process.stderr.write(`${prefixFor("dev", "\u001B[31m")}${message}\n`);
  process.exit(1);
};

const portInUse = (port: number, host: string): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ port, host });
    const done = (inUse: boolean): void => {
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(PORT_PROBE_TIMEOUT_MS, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });

const preflight = async (): Promise<void> => {
  const backendEnv = join(ROOT, "packages/backend/.env.local");
  if (!existsSync(backendEnv)) {
    fail(
      "packages/backend/.env.local is missing: link the local Convex deployment first (README > First run)."
    );
  }
  const deployment = LOCAL_DEPLOYMENT.exec(readFileSync(backendEnv, "utf8"))
    ?.groups?.value;
  if (!deployment) {
    fail("packages/backend/.env.local has no CONVEX_DEPLOYMENT.");
  }
  for (const file of ["apps/web/.env.local", "packages/runtime/.env"]) {
    if (!existsSync(join(ROOT, file))) {
      fail(`${file} is missing (README > First run).`);
    }
  }
  if (
    useTunnel &&
    spawnSync("cloudflared", ["--version"], { stdio: "ignore" }).status !== 0
  ) {
    fail(
      "--tunnel needs cloudflared on PATH (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)."
    );
  }
  if (
    useCloudflare &&
    spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0
  ) {
    fail(
      "Docker isn't reachable (`docker info` failed). Start the Docker daemon: the harness Worker runs its containers there."
    );
  }
  const probes = await Promise.all(
    PORTS.map(async ({ port, owner }) => {
      const [v4, v6] = await Promise.all([
        portInUse(port, "127.0.0.1"),
        portInUse(port, "::1"),
      ]);
      return v4 || v6 ? `:${port} (${owner})` : null;
    })
  );
  const busy = probes.filter((probe) => probe !== null);
  if (busy.length > 0) {
    fail(
      `Port(s) already in use: ${busy.join(", ")}. Stop the old dev processes (e.g. \`lsof -i :4000\`) and retry.`
    );
  }
  say(`Convex deployment: ${deployment}`);
};

const children = new Map<string, ChildProcess>();
let shuttingDown = false;
let exitCode = 0;

const signalGroup = (child: ChildProcess, signal: NodeJS.Signals): void => {
  if (child.pid === undefined || child.exitCode !== null) {
    return;
  }
  try {
    // Negative pid: the whole process group (bun -> CLI -> backend/workerd).
    process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
};

const shutdown = (code: number): void => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  exitCode = code;
  // Before convex stops: the env var lives on the local backend.
  clearPublicUrl();
  say(`Stopping ${SPECS.map((spec) => spec.name).join(", ")}...`);
  for (const child of children.values()) {
    signalGroup(child, "SIGINT");
  }
  setTimeout(() => {
    for (const child of children.values()) {
      signalGroup(child, "SIGKILL");
    }
    process.exit(exitCode);
  }, SHUTDOWN_GRACE_MS).unref();
};

const pipeLines = (
  stream: NodeJS.ReadableStream | null,
  prefix: string,
  out: NodeJS.WriteStream,
  onLine?: (line: string) => void
): void => {
  if (!stream) {
    return;
  }
  const lines = createInterface({
    input: stream,
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  lines.on("line", (line) => {
    out.write(`${prefix}${line.replace(LINE_BREAK, "")}\n`);
    onLine?.(line);
  });
};

const start = (spec: ProcessSpec, restarts = 0): void => {
  const startedAt = Date.now();
  const child = spawn(spec.command ?? "bun", spec.args, {
    cwd: spec.cwd,
    // Own process group, so shutdown reaches grandchildren too and the
    // terminal's Ctrl-C only reaches this script (which then stops the rest).
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      ...(useColor ? { FORCE_COLOR: "1" } : {}),
      ...spec.env,
    },
  });
  children.set(spec.name, child);
  const prefix = prefixFor(spec.name, spec.color);
  pipeLines(child.stdout, prefix, process.stdout, spec.onLine);
  pipeLines(child.stderr, prefix, process.stderr, spec.onLine);

  child.on("error", (error) => {
    say(`${spec.name} failed to start: ${error.message}`);
    shutdown(1);
  });
  child.on("exit", (code, signal) => {
    children.delete(spec.name);
    if (shuttingDown) {
      if (children.size === 0) {
        process.exit(exitCode);
      }
      return;
    }
    const crashedEarly =
      code !== 0 && Date.now() - startedAt < STARTUP_CRASH_WINDOW_MS;
    if (
      spec.name === "convex" &&
      crashedEarly &&
      restarts < MAX_CONVEX_RESTARTS
    ) {
      say(
        `convex exited during startup (code ${code}); restarting (${restarts + 1}/${MAX_CONVEX_RESTARTS})...`
      );
      start(spec, restarts + 1);
      return;
    }
    say(
      `${spec.name} exited (${signal ?? `code ${code}`}); stopping the rest.`
    );
    shutdown(code ?? 1);
  });
};

await preflight();
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGHUP", () => shutdown(0));
for (const spec of SPECS) {
  start(spec);
}
setRuntimeEnv().catch(() => undefined);
say(
  `Web http://localhost:4000 | Convex http://127.0.0.1:3210 (site :3211) | Worker http://localhost:1337${useTunnel ? " | tunnel: waiting for URL" : ""} | Ctrl-C stops all`
);
