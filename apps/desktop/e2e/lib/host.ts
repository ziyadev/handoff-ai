/**
 * Runs the built desktop host (src-tauri/resources, after `bun run
 * build:resources`) the way the Tauri shell does, for the e2e tests.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { openSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DESKTOP = resolve(import.meta.dir, "..", "..");
export const RESOURCES = join(DESKTOP, "src-tauri", "resources");
const IS_WINDOWS = process.platform === "win32";
const BINARIES = join(DESKTOP, "src-tauri", "binaries");
const CONVEX_BINARY = join(
  RESOURCES,
  IS_WINDOWS ? "convex-local-backend.exe" : "convex-local-backend"
);
/** The web app the host serves. */
export const WEB = "http://127.0.0.1:14000";

const READY_LINE = /HANDOFF_READY (?<url>\S+)/u;

/** The bundled bun the shell runs the host with. */
const bundledBun = (): string => {
  const sidecar = readdirSync(BINARIES).find((name) =>
    name.startsWith("handoff-bun-")
  );
  if (!sidecar) {
    throw new Error("No bundled bun: run `bun run build:resources` first.");
  }
  return join(BINARIES, sidecar);
};

export interface RunningHost {
  /** Resolves with the exit code once the host exits. */
  exited: Promise<number | null>;
  /** Everything the host wrote (shared across restarts when passed in). */
  log: string[];
  process: ChildProcessWithoutNullStreams;
  /** Resolves on HANDOFF_READY with the URL the Tauri shell opens (signs the window in). */
  ready: Promise<string>;
}

/** Starts the host on `dataDir`; `log` collects its output. */
export const startHost = (
  dataDir: string,
  env: Record<string, string | undefined>,
  log: string[] = []
): RunningHost => {
  const child = spawn(
    bundledBun(),
    [
      join(RESOURCES, "host.js"),
      `--data-dir=${dataDir}`,
      `--resources-dir=${RESOURCES}`,
    ],
    { env, stdio: ["pipe", "pipe", "pipe"] }
  );
  const exited = new Promise<number | null>((done) => {
    child.once("exit", (code) => done(code));
  });
  const ready = new Promise<string>((done, fail) => {
    const onData = (chunk: Buffer) => {
      const text = chunk.toString();
      log.push(text);
      const url = READY_LINE.exec(text)?.groups?.url;
      if (url) {
        done(url);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("exit", (code) =>
      fail(new Error(`host exited (${code}):\n${log.join("").slice(-4000)}`))
    );
  });
  // Unhandled once the test moved on (a later restart, a kill).
  ready.catch(() => undefined);
  return { exited, log, process: child, ready };
};

/** The admin key of the host's Convex backend (from its secrets). */
export const adminKeyOf = (dataDir: string): string => {
  const secrets = JSON.parse(
    readFileSync(join(dataDir, "secrets.json"), "utf8")
  ) as { CONVEX_INSTANCE_SECRET: string };
  return execFileSync(
    CONVEX_BINARY,
    [
      "keygen",
      "admin-key",
      "--instance-name",
      "handoff-desktop",
      "--instance-secret",
      secrets.CONVEX_INSTANCE_SECRET,
    ],
    { encoding: "utf8" }
  ).trim();
};

/** The host's Convex backend (the desktop ports). */
const CONVEX_URL = "http://127.0.0.1:13210";

/**
 * The newest `limit` rows of `table`, read with the admin key (what
 * `convex data` does), for checks and failure reports.
 */
export const tableRows = async (
  adminKey: string,
  table: string,
  limit = 200
): Promise<Record<string, unknown>[]> => {
  const response = await fetch(`${CONVEX_URL}/api/query`, {
    method: "POST",
    headers: {
      Authorization: `Convex ${adminKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      path: "_system/cli/tableData",
      format: "json",
      args: {
        table,
        order: "desc",
        paginationOpts: { cursor: null, numItems: limit },
      },
    }),
  });
  const body = (await response.json()) as {
    errorMessage?: string;
    status: string;
    value?: { page: Record<string, unknown>[] };
  };
  if (body.status !== "success" || !body.value) {
    throw new Error(
      `reading ${table} failed: ${body.errorMessage ?? response.status}`
    );
  }
  return body.value.page;
};

const BACKEND_PACKAGE = resolve(DESKTOP, "..", "..", "packages", "backend");

/**
 * Streams the Convex functions' logs (console output, errors) into `file`
 * with `convex logs`; returns a stop function. Best effort: the run goes on
 * without them.
 */
export const streamFunctionLogs = (
  adminKey: string,
  file: string
): (() => void) => {
  const out = openSync(file, "a");
  const child = spawn(
    process.execPath,
    ["x", "convex", "logs", "--history", "0"],
    {
      cwd: BACKEND_PACKAGE,
      env: {
        ...process.env,
        CONVEX_DEPLOYMENT: "",
        CONVEX_SELF_HOSTED_URL: CONVEX_URL,
        CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
      },
      stdio: ["ignore", out, out],
    }
  );
  child.on("error", () => undefined);
  return () => {
    child.kill("SIGTERM");
  };
};
