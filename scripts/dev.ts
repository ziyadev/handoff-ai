/**
 * `bun run dev`: the whole local stack in one terminal.
 *
 *   convex  packages/backend  `convex dev` on the local deployment (:3210 / :3211)
 *   web     apps/web          `vite dev` (:3000)
 *   worker  packages/runtime  `alchemy dev` harness Worker (:1337, containers in Docker)
 *
 * Output is prefixed per process. Ctrl-C (or SIGTERM) stops all three; if one
 * of them exits on its own, the others are stopped too. `convex dev` is
 * restarted a few times when it dies right after starting: the local backend
 * binary sometimes panics while calibrating its clock on some CPUs (see
 * README "Troubleshooting").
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
  { port: 3000, owner: "web (vite)" },
  { port: 3210, owner: "local Convex backend" },
  { port: 3211, owner: "local Convex HTTP actions" },
  { port: 1337, owner: "harness Worker (alchemy dev)" },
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

interface ProcessSpec {
  args: string[];
  color: string;
  cwd: string;
  env?: Record<string, string>;
  name: string;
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
    args: ["run", "dev"],
  },
];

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
  if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) {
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
      `Port(s) already in use: ${busy.join(", ")}. Stop the old dev processes (e.g. \`lsof -i :3000\`) and retry.`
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
  say("Stopping convex, web and worker...");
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
  out: NodeJS.WriteStream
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
  });
};

const start = (spec: ProcessSpec, restarts = 0): void => {
  const startedAt = Date.now();
  const child = spawn("bun", spec.args, {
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
  pipeLines(child.stdout, prefix, process.stdout);
  pipeLines(child.stderr, prefix, process.stderr);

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
say(
  "Web http://localhost:3000 | Convex http://127.0.0.1:3210 (site :3211) | Worker http://localhost:1337 | Ctrl-C stops all"
);
