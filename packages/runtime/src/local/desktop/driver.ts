/**
 * Runs one desktop command through this computer's accessibility helper
 * (docs/desktop.md): Python + AT-SPI on Linux, Windows PowerShell + UI
 * Automation on Windows, JXA + System Events on macOS. Each command is one
 * short process; Stop kills the one running. The helpers use only what the
 * operating system already has; nothing is downloaded.
 */
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { killTree } from "../platform/process-tree.ts";
import { LINUX_DRIVER } from "./linux-driver.ts";
import { MACOS_DRIVER } from "./macos-driver.ts";
import { WINDOWS_DRIVER } from "./windows-driver.ts";

export type DriverAnswer = Record<string, unknown> & {
  error?: string;
  ok: boolean;
};

export interface DesktopDriver {
  /** Can this computer drive apps at all; if not, why, in plain words. */
  available: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  run: (
    command: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<DriverAnswer>;
}

const COMMAND_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 15_000;

const PYTHON_CANDIDATES = [
  "/usr/bin/python3",
  "python3",
  "/usr/bin/python3.14",
  "/usr/bin/python3.13",
  "/usr/bin/python3.12",
  "/usr/bin/python3.11",
  "/usr/bin/python3.10",
];

const ATSPI_IMPORT =
  "import gi; gi.require_version('Atspi', '2.0'); from gi.repository import Atspi";

/** The first Python here with PyGObject and AT-SPI, or undefined. */
export const findPython = (
  candidates: readonly string[] = [
    ...(process.env.HANDOFF_DESKTOP_PYTHON
      ? [process.env.HANDOFF_DESKTOP_PYTHON]
      : []),
    ...PYTHON_CANDIDATES,
  ]
): string | undefined =>
  candidates.find((python) => {
    const probe = spawnSync(python, ["-c", ATSPI_IMPORT], {
      stdio: "ignore",
      timeout: PROBE_TIMEOUT_MS,
    });
    return probe.status === 0;
  });

interface Launch {
  args: string[];
  program: string;
  /** The command goes on stdin (else it is the last argument). */
  stdin: boolean;
}

const parseAnswer = (stdout: string, stderr: string): DriverAnswer => {
  const text = stdout.trim();
  const start = text.indexOf("{");
  if (start >= 0) {
    try {
      const parsed: unknown = JSON.parse(text.slice(start));
      if (typeof parsed === "object" && parsed !== null && "ok" in parsed) {
        return parsed as DriverAnswer;
      }
    } catch {
      // falls through to the error below
    }
  }
  const detail = (stderr.trim() || text).split("\n").slice(-3).join(" ");
  return {
    ok: false,
    error: `The desktop helper failed${detail ? `: ${detail.slice(0, 400)}` : "."}`,
  };
};

const runLaunch = (
  launch: Launch,
  command: Record<string, unknown>,
  signal?: AbortSignal
): Promise<DriverAnswer> =>
  new Promise((resolve) => {
    const json = JSON.stringify(command);
    let child: ChildProcess;
    try {
      child = spawn(
        launch.program,
        launch.stdin ? launch.args : [...launch.args, json],
        {
          detached: process.platform !== "win32",
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        }
      );
    } catch (error) {
      resolve({ ok: false, error: String(error) });
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (answer: DriverAnswer) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(answer);
    };
    const kill = () => {
      if (child.pid) {
        killTree(child.pid, "SIGKILL").catch(() => undefined);
      }
    };
    const onAbort = () => {
      kill();
      finish({ ok: false, error: "Stopped.", stopped: true });
    };
    const timer = setTimeout(() => {
      kill();
      finish({ ok: false, error: "The app didn't answer in time." });
    }, COMMAND_TIMEOUT_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-4000);
    });
    child.once("error", (error) => {
      finish({
        ok: false,
        error: `Couldn't start the helper: ${error.message}`,
      });
    });
    child.once("close", () => {
      finish(parseAnswer(stdout, stderr));
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(launch.stdin ? json : "");
  });

const UNSUPPORTED =
  "Agents can use apps on Windows, macOS and Linux desktops only.";
const NO_ATSPI =
  "This computer has no accessibility helper for agents: install PyGObject with AT-SPI (on Ubuntu or Debian: sudo apt install python3-gi gir1.2-atspi-2.0).";

/** The helper for this computer, writing its script under `<dataDir>/desktop`. */
export const createDesktopDriver = (options: {
  dataDir: string;
  platform?: NodeJS.Platform;
}): DesktopDriver => {
  const platform = options.platform ?? process.platform;
  const dir = join(options.dataDir, "desktop");
  let launch: Launch | undefined;
  let reason: string | undefined;
  let checked = false;
  const write = (name: string, content: string): string => {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };
  const prepare = (): void => {
    if (checked) {
      return;
    }
    checked = true;
    if (platform === "linux") {
      const python = findPython();
      if (!python) {
        reason = NO_ATSPI;
        return;
      }
      launch = {
        program: python,
        args: [write("linux-driver.py", LINUX_DRIVER)],
        stdin: true,
      };
      return;
    }
    if (platform === "win32") {
      launch = {
        program: "powershell.exe",
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          write("windows-driver.ps1", `\uFEFF${WINDOWS_DRIVER}`),
        ],
        stdin: true,
      };
      return;
    }
    if (platform === "darwin") {
      launch = {
        program: "/usr/bin/osascript",
        args: ["-l", "JavaScript", write("macos-driver.js", MACOS_DRIVER)],
        stdin: false,
      };
      return;
    }
    reason = UNSUPPORTED;
  };
  return {
    available: async () => {
      prepare();
      if (!launch) {
        return { ok: false, reason: reason ?? UNSUPPORTED };
      }
      const probe = await runLaunch(launch, { cmd: "probe" });
      return probe.ok
        ? { ok: true }
        : { ok: false, reason: probe.error ?? "The desktop helper failed." };
    },
    run: async (command, signal) => {
      prepare();
      if (!launch) {
        return { ok: false, error: reason ?? UNSUPPORTED };
      }
      return await runLaunch(launch, command, signal);
    },
  };
};
