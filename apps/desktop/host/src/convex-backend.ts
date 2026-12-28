import type { ChildProcess } from "node:child_process";
import { execFile, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  CONVEX_INSTANCE_NAME,
  CONVEX_PORT,
  CONVEX_SITE_PORT,
  CONVEX_SITE_URL,
  CONVEX_URL,
  HOST,
} from "./config.ts";
import { log, logLines } from "./log.ts";
import { isPortFree, sleep, waitUntil } from "./net.ts";

/**
 * The backend logs every HTTP request and outgoing fetch at INFO (three
 * lines per agent callback): left out of host.log, warnings and errors
 * stay. `HANDOFF_LOG_VERBOSE=1` keeps them (the stress test counts them).
 */
/**
 * How long a query or mutation may run before the backend fails it. Convex
 * allows 1 s, which is plenty on an idle machine; on this computer agents'
 * heavy work (renders, Blender, builds) can starve the backend of CPU, so a
 * 50 ms mutation that waited for a core failed as "timed out" (a worker's
 * final report, a lead's first turn). Wall time stretches under load, the
 * work doesn't: headroom keeps them from failing. A company running 50
 * tasks at once on four cores still hit 5 s (an orchestrator turn's context
 * and tools, the agents' MCP handshake), and each such failure costs a turn.
 */
const UDF_TIMEOUT_SECONDS = "15";

/**
 * How often the backend runs a mutation again after a write conflict (OCC)
 * before failing it. Convex tries 4 times, which a busy computer runs out
 * of: a company's routines, chats and agents creating tasks at once all
 * take the next task number (one row), and on a loaded machine nearly half
 * of ten tasks started together failed with "changed while this mutation
 * was being run" (the stress test's company phase). The retries back off
 * (up to 2 s each), so a conflict costs a moment instead of the task.
 */
const OCC_MAX_RETRIES = "12";

const backendEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  DATABASE_UDF_USER_TIMEOUT_SECONDS:
    process.env.DATABASE_UDF_USER_TIMEOUT_SECONDS ?? UDF_TIMEOUT_SECONDS,
  UDF_EXECUTOR_OCC_MAX_RETRIES:
    process.env.UDF_EXECUTOR_OCC_MAX_RETRIES ?? OCC_MAX_RETRIES,
});

const ROUTINE_LINE =
  process.env.HANDOFF_LOG_VERBOSE === "1"
    ? undefined
    : / INFO (?:[\w:]+: )?(?:convex-cloud-http|common::http|isolate::environment::action::fetch):/u;

const execFileAsync = promisify(execFile);

/** First start migrates/creates the SQLite db; give a large one time. */
const STARTUP_TIMEOUT_MS = 120_000;
const STOP_TIMEOUT_MS = 5000;
const POLL_MS = 250;
/** Windows "missing DLL" (STATUS_DLL_NOT_FOUND): no MSVC runtime installed. */
const WINDOWS_DLL_NOT_FOUND = 3_221_225_781;

export interface ConvexBackend {
  adminKey: string;
  stop: () => Promise<void>;
}

type InstanceProbe =
  | { kind: "ours" }
  | { kind: "other"; name: string }
  | { kind: "none" };

const probeInstance = async (): Promise<InstanceProbe> => {
  try {
    const response = await fetch(`${CONVEX_URL}/instance_name`);
    if (!response.ok) {
      return { kind: "other", name: `HTTP ${response.status}` };
    }
    const name = (await response.text()).trim();
    return name === CONVEX_INSTANCE_NAME
      ? { kind: "ours" }
      : { kind: "other", name };
  } catch {
    return { kind: "none" };
  }
};

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const readPid = (file: string): number | undefined => {
  if (!existsSync(file)) {
    return;
  }
  const pid = Number.parseInt(readFileSync(file, "utf8").trim(), 10);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
};

/**
 * A backend left behind by a host that was killed hard (crash, SIGKILL) still
 * holds the ports and the SQLite db. Stop it when it is ours (answers our
 * instance name and its pid is recorded); refuse to touch anything else.
 */
const stopOrphan = async (pidFile: string): Promise<void> => {
  const probe = await probeInstance();
  if (probe.kind === "other") {
    throw new Error(
      `Port ${CONVEX_PORT} is used by another program (it answers as "${probe.name}"). Quit it (e.g. a \`convex dev\` on these ports) and start Handoff again.`
    );
  }
  const pid = readPid(pidFile);
  if (probe.kind === "ours" && pid !== undefined && isAlive(pid)) {
    log(
      "convex",
      `stopping a backend left over from a previous run (pid ${pid})`
    );
    process.kill(pid, "SIGTERM");
    const stopped = await waitUntil(
      () => !isAlive(pid),
      STOP_TIMEOUT_MS,
      POLL_MS
    );
    if (!stopped) {
      process.kill(pid, "SIGKILL");
    }
  }
  const free = await waitUntil(
    async () =>
      (await isPortFree(CONVEX_PORT)) && (await isPortFree(CONVEX_SITE_PORT)),
    STOP_TIMEOUT_MS,
    POLL_MS
  );
  if (!free) {
    throw new Error(
      `Ports ${CONVEX_PORT}/${CONVEX_SITE_PORT} are in use by another program. Quit it and start Handoff again.`
    );
  }
};

const generateAdminKey = async (
  binary: string,
  instanceSecret: string
): Promise<string> => {
  const { stdout } = await execFileAsync(
    binary,
    [
      "keygen",
      "admin-key",
      "--instance-name",
      CONVEX_INSTANCE_NAME,
      "--instance-secret",
      instanceSecret,
    ],
    { windowsHide: true }
  );
  return stdout.trim();
};

const describeExit = (code: number | null, signal: string | null): string => {
  if (code === WINDOWS_DLL_NOT_FOUND) {
    return "the Convex backend could not load its libraries (install the Microsoft Visual C++ Redistributable)";
  }
  return signal ? `signal ${signal}` : `code ${code}`;
};

const stopChild = async (child: ChildProcess): Promise<void> => {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
  });
  child.kill("SIGTERM");
  const timeout = sleep(STOP_TIMEOUT_MS).then(() => "timeout" as const);
  if ((await Promise.race([exited, timeout])) === "timeout") {
    child.kill("SIGKILL");
    await exited;
  }
};

/**
 * Starts the bundled `convex-local-backend` the way `convex dev` does for a
 * local deployment (convex/dist/cjs/cli/lib/localDeployment/run.js), bound to
 * 127.0.0.1, with its data in `<dataDir>/convex`.
 */
export const startConvexBackend = async (opts: {
  binary: string;
  dataDir: string;
  instanceSecret: string;
  onUnexpectedExit: (reason: string) => void;
}): Promise<ConvexBackend> => {
  if (!existsSync(opts.binary)) {
    throw new Error(`The Convex backend binary is missing: ${opts.binary}`);
  }
  const dir = join(opts.dataDir, "convex");
  mkdirSync(dir, { recursive: true });
  const pidFile = join(dir, "backend.pid");
  await stopOrphan(pidFile);

  const adminKey = await generateAdminKey(opts.binary, opts.instanceSecret);
  const args = [
    "--interface",
    HOST,
    "--port",
    String(CONVEX_PORT),
    "--site-proxy-port",
    String(CONVEX_SITE_PORT),
    "--convex-origin",
    CONVEX_URL,
    "--convex-site",
    CONVEX_SITE_URL,
    "--instance-name",
    CONVEX_INSTANCE_NAME,
    "--instance-secret",
    opts.instanceSecret,
    "--local-storage",
    join(dir, "storage"),
    "--disable-beacon",
    join(dir, "db.sqlite3"),
  ];
  log("convex", `starting ${opts.binary}`);
  const child = spawn(opts.binary, args, {
    cwd: dir,
    env: backendEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stopping = false;
  let exitReason: string | undefined;
  child.stdout?.on("data", (chunk: Buffer) =>
    logLines("convex", chunk, ROUTINE_LINE)
  );
  child.stderr?.on("data", (chunk: Buffer) =>
    logLines("convex", chunk, ROUTINE_LINE)
  );
  child.on("error", (error) => {
    exitReason = error.message;
  });
  child.on("exit", (code, signal) => {
    rmSync(pidFile, { force: true });
    exitReason ??= describeExit(code, signal);
    log("convex", `exited (${exitReason})`);
    if (!stopping) {
      opts.onUnexpectedExit(`The Convex backend stopped (${exitReason}).`);
    }
  });
  if (child.pid !== undefined) {
    writeFileSync(pidFile, String(child.pid));
  }

  const ready = await waitUntil(
    async () => {
      if (exitReason) {
        throw new Error(`The Convex backend failed to start (${exitReason}).`);
      }
      return (await probeInstance()).kind === "ours";
    },
    STARTUP_TIMEOUT_MS,
    POLL_MS
  );
  if (!ready) {
    stopping = true;
    await stopChild(child);
    throw new Error(
      `The Convex backend did not answer on ${CONVEX_URL} within ${STARTUP_TIMEOUT_MS / 1000}s.`
    );
  }
  log("convex", `ready on ${CONVEX_URL} (HTTP actions on ${CONVEX_SITE_URL})`);
  return {
    adminKey,
    stop: async () => {
      stopping = true;
      await stopChild(child);
    },
  };
};
