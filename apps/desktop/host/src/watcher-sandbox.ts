/**
 * Runs a routine's written check once, in a sandbox (docs/triggers.md):
 * - its own process (watcher-runner.ts) with the bundled bun, killed (with
 *   everything it started) after `timeoutMs`; on macOS and Linux a CPU-time
 *   cap too (`ulimit -t`);
 * - an environment with no secrets: only PATH, the home and temp folders;
 * - no network unless the check needs it: the runner removes fetch and
 *   refuses `ctx.fetch`, and where the OS offers it the whole process has
 *   no network (Linux: a user + network namespace via `unshare -rn`;
 *   macOS: `sandbox-exec` denying network);
 * - code refused before it runs when it reaches past `ctx`
 *   (watcher-policy.ts), and only read-only system tools through `ctx.run`;
 * - output capped.
 * Defense in depth, not a hard boundary: the person also approves the check
 * once before it ever runs on a schedule.
 */
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCodeProblem, RESULT_PREFIX } from "./watcher-policy.ts";

/** A check gets this long, then it and everything it started are killed. */
export const CHECK_TIMEOUT_MS = 10_000;
const OUTPUT_MAX = 256 * 1024;
const STATE_MAX = 16 * 1024;
const KILL_GRACE_MS = 200;

export type CheckOutcome =
  | {
      details?: string;
      fired: boolean;
      key?: string;
      ok: true;
      state: Record<string, unknown>;
    }
  | { error: string; ok: false; timedOut?: boolean };

export interface CheckInput {
  code: string;
  network: boolean;
  state?: Record<string, unknown>;
  timeoutMs?: number;
}

/**
 * The runner: bundled in the app's resources (watcher-runner.js), or the
 * source next to this file in development and tests.
 */
export const runnerPath = (
  dir: string = import.meta.dirname,
  resources: string | undefined = process.env.HANDOFF_RESOURCES_DIR
): string => {
  const candidates = [
    ...(resources ? [join(resources, "watcher-runner.js")] : []),
    join(dir, "watcher-runner.js"),
  ];
  return (
    candidates.find((path) => existsSync(path)) ??
    join(dir, "watcher-runner.ts")
  );
};

/** Only what a check needs to find tools: never the host's secrets. */
const ENV_KEYS = [
  "PATH",
  "Path",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "SystemRoot",
  "SYSTEMROOT",
  "windir",
  "ComSpec",
  "PATHEXT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "USER",
  "LOGNAME",
  "DISPLAY",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
] as const;

export const checkEnv = (
  source: NodeJS.ProcessEnv = process.env
): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const key of ENV_KEYS) {
    const value = source[key];
    if (value) {
      env[key] = value;
    }
  }
  env.TMPDIR ??= tmpdir();
  return env;
};

let unshareWorks: boolean | undefined;

/** Whether this Linux lets an unprivileged process drop its network. */
const canUnshare = (): boolean => {
  if (unshareWorks === undefined) {
    const probe = spawnSync("unshare", ["-rn", "true"], {
      stdio: "ignore",
      timeout: 3000,
    });
    unshareWorks = probe.status === 0;
  }
  return unshareWorks;
};

const MAC_NO_NETWORK = "(version 1)(allow default)(deny network*)";

/** The command line: bun + runner, wrapped in the OS sandbox and CPU cap. */
export const checkCommand = (
  input: { network: boolean; timeoutMs: number },
  opts: {
    bun?: string;
    platform?: NodeJS.Platform;
    runner?: string;
    unshare?: boolean;
  } = {}
): string[] => {
  const platform = opts.platform ?? process.platform;
  const base = [opts.bun ?? process.execPath, opts.runner ?? runnerPath()];
  if (platform === "win32") {
    return base;
  }
  let isolated = base;
  if (
    !input.network &&
    platform === "linux" &&
    (opts.unshare ?? canUnshare())
  ) {
    isolated = ["unshare", "-rn", ...base];
  }
  if (!input.network && platform === "darwin") {
    isolated = ["sandbox-exec", "-p", MAC_NO_NETWORK, ...base];
  }
  const cpuSeconds = Math.max(1, Math.ceil(input.timeoutMs / 1000));
  return [
    "/bin/sh",
    "-c",
    `ulimit -t ${cpuSeconds} 2>/dev/null; exec "$@"`,
    "sh",
    ...isolated,
  ];
};

const killTree = (child: ChildProcess): void => {
  if (child.pid === undefined) {
    return;
  }
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    child.kill("SIGKILL");
  }
};

const parseOutcome = (stdout: string): CheckOutcome | null => {
  const line = stdout
    .split("\n")
    .reverse()
    .find((entry) => entry.startsWith(RESULT_PREFIX));
  if (!line) {
    return null;
  }
  try {
    const parsed = JSON.parse(line.slice(RESULT_PREFIX.length)) as Record<
      string,
      unknown
    >;
    if (parsed.ok !== true) {
      return {
        ok: false,
        error:
          typeof parsed.error === "string" ? parsed.error : "The check failed.",
      };
    }
    const state =
      typeof parsed.state === "object" && parsed.state !== null
        ? (parsed.state as Record<string, unknown>)
        : {};
    return {
      ok: true,
      fired: parsed.fired === true,
      ...(typeof parsed.details === "string"
        ? { details: parsed.details }
        : {}),
      ...(typeof parsed.key === "string" ? { key: parsed.key } : {}),
      state: JSON.stringify(state).length <= STATE_MAX ? state : {},
    };
  } catch {
    return null;
  }
};

export interface SandboxOptions {
  /** Tests: the bun binary and runner script. */
  bun?: string;
  runner?: string;
  /** Tests: force (or forbid) the Linux network namespace. */
  unshare?: boolean;
}

/** Runs the check once; never throws. */
export const runCheck = async (
  input: CheckInput,
  opts: SandboxOptions = {}
): Promise<CheckOutcome> => {
  const problem = checkCodeProblem(input.code);
  if (problem) {
    return { ok: false, error: problem };
  }
  const timeoutMs = input.timeoutMs ?? CHECK_TIMEOUT_MS;
  const [command, ...args] = checkCommand(
    { network: input.network, timeoutMs },
    opts
  );
  if (!command) {
    return { ok: false, error: "No way to run the check." };
  }
  return await new Promise<CheckOutcome>((resolve) => {
    let stdout = "";
    let timedOut = false;
    let settled = false;
    const child = spawn(command, args, {
      env: checkEnv(),
      cwd: tmpdir(),
      stdio: ["pipe", "pipe", "ignore"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const finish = (outcome: CheckOutcome): void => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(outcome);
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      setTimeout(
        () =>
          finish({
            ok: false,
            timedOut: true,
            error: `The check took longer than ${Math.round(timeoutMs / 1000)} s and was stopped.`,
          }),
        KILL_GRACE_MS
      );
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (stdout.length < OUTPUT_MAX) {
        stdout += chunk.slice(0, OUTPUT_MAX - stdout.length);
      }
    });
    child.on("error", (error) =>
      finish({ ok: false, error: `The check couldn't start: ${error.message}` })
    );
    child.on("close", (_code, signal) => {
      // Killed by the timer, or by the CPU cap (SIGXCPU / SIGKILL).
      const capped = signal !== null && !parseOutcome(stdout);
      if (timedOut || capped) {
        finish({
          ok: false,
          timedOut: true,
          error: `The check took longer than ${Math.round(timeoutMs / 1000)} s and was stopped.`,
        });
        return;
      }
      finish(
        parseOutcome(stdout) ?? {
          ok: false,
          error: "The check stopped without an answer.",
        }
      );
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(
      JSON.stringify({
        code: input.code,
        network: input.network,
        state: input.state ?? {},
      })
    );
  });
};
