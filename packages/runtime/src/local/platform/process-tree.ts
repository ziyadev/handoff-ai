/**
 * Agent processes are the heavy part of Handoff (a harness CLI and whatever
 * it starts: builds, renders, Blender), and they run next to the app: the
 * runtime, the web server and the database share this computer. So every
 * process a sandbox starts:
 * - runs at a lower priority than the app (inherited by what it starts), so
 *   a CPU-bound agent slows itself down before it slows the app;
 * - is stopped with everything it started: its process group on macOS and
 *   Linux, its process tree (`taskkill /T`) on Windows;
 * - and the sandbox is removed in the background, retried while Windows
 *   still holds files of processes that are just exiting (EBUSY).
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import { join } from "node:path";

const IS_WINDOWS = process.platform === "win32";
/** In the name of a directory renamed aside to be removed. */
const TRASH_MARK = ".trash-";

/** `taskkill` and the PowerShell sweep never take longer than this. */
const KILL_TIMEOUT_MS = 10_000;
/** Removing a sandbox: tries (Windows releases files a moment after exit). */
const REMOVE_RETRIES = 10;
const REMOVE_RETRY_DELAY_MS = 300;
/** Process start times and our clock may differ a little (Windows sweep). */
const CLOCK_SLACK_MS = 2000;

/**
 * Lowers `pid` to below-normal priority (inherited by its children: the
 * Windows priority class and the POSIX nice value both are). Best effort:
 * `HANDOFF_AGENT_PRIORITY=normal` keeps the default.
 */
export const lowerPriority = (pid: number | undefined): void => {
  if (!pid || process.env.HANDOFF_AGENT_PRIORITY === "normal") {
    return;
  }
  try {
    setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Exited already, or not allowed: it keeps the default priority.
  }
};

/** Runs a helper program to its end (or the timeout); never throws. */
const runQuietly = (program: string, args: string[]): Promise<void> =>
  new Promise((resolve) => {
    try {
      const child = spawn(program, args, {
        stdio: "ignore",
        windowsHide: true,
        timeout: KILL_TIMEOUT_MS,
      });
      child.once("error", () => resolve());
      child.once("close", () => resolve());
    } catch {
      resolve();
    }
  });

/**
 * Stops `pid` and everything it started. POSIX: its process group (it was
 * started detached, as the group leader). Windows: `taskkill /T /F`, which
 * walks the tree from `pid` (while `pid` still runs). Resolves once done.
 */
export const killTree = async (
  pid: number,
  signal: NodeJS.Signals
): Promise<void> => {
  if (IS_WINDOWS) {
    await runQuietly("taskkill", ["/PID", String(pid), "/T", "/F"]);
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is gone.
  }
};

/** When a process started and (once it exited) ended, in ms. */
export interface ProcessSpan {
  endedAt?: number;
  startedAt: number;
}

/**
 * Whether something may still run from the tree started at `pid`. POSIX:
 * whether its process group still has a member. Windows can't tell
 * cheaply: always (the sweep checks start times instead).
 */
export const groupAlive = (pid: number): boolean => {
  if (IS_WINDOWS) {
    return true;
  }
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Windows: processes whose parent was one of `spans` and that outlived it
 * (an agent that crashed and left a render running). `taskkill /T` cannot
 * find them from a dead parent, so they are looked up by parent id, and
 * only those created while that parent ran (a reused process id names
 * someone else's process), and stopped with their own trees.
 */
const sweepWindowsOrphans = async (
  spans: readonly [number, ProcessSpan][]
): Promise<void> => {
  if (spans.length === 0) {
    return;
  }
  const now = Date.now();
  const rows = spans
    .map(
      ([pid, span]) =>
        `@(${pid},${span.startedAt - CLOCK_SLACK_MS},${(span.endedAt ?? now) + CLOCK_SLACK_MS})`
    )
    .join(",");
  const script = [
    `$spans = @(${rows})`,
    "$epoch = [DateTime]'1970-01-01Z'",
    "$all = Get-CimInstance Win32_Process",
    "foreach ($p in $all) { $made = ($p.CreationDate.ToUniversalTime() - $epoch).TotalMilliseconds; foreach ($s in $spans) { if ($p.ParentProcessId -eq $s[0] -and $made -ge $s[1] -and $made -le $s[2]) { taskkill /PID $p.ProcessId /T /F | Out-Null } } }",
  ].join("; ");
  await runQuietly("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    script,
  ]);
};

/**
 * Stops what is left of the process trees in `spans` (pid -> lifetime):
 * their process groups (POSIX; a group outlives its leader), or the
 * orphans of dead parents (Windows).
 */
export const reapTrees = async (
  spans: readonly [number, ProcessSpan][]
): Promise<void> => {
  if (IS_WINDOWS) {
    await sweepWindowsOrphans(spans);
    return;
  }
  for (const [pid] of spans) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // The group is gone.
    }
  }
};

/** Removes `path` with retries, off the event loop. Never throws. */
const removeInBackground = async (path: string): Promise<void> => {
  try {
    await rm(path, {
      recursive: true,
      force: true,
      maxRetries: REMOVE_RETRIES,
      retryDelay: REMOVE_RETRY_DELAY_MS,
    });
  } catch {
    // Still locked after the retries: the next start of this sandbox (or
    // the next app start) wipes it.
  }
};

let trashCounter = 0;

const trashName = (path: string): string => {
  trashCounter += 1;
  return `${path}${TRASH_MARK}${process.pid}-${Date.now()}-${trashCounter}`;
};

/**
 * Wipes `path` without blocking: it is renamed aside at once (so a fresh
 * sandbox can be created in its place) and removed in the background, with
 * retries. When it cannot be renamed (Windows: a file in it is still open)
 * it is removed in place, still in the background. Resolves once the path
 * is free for reuse (renamed) or removed.
 */
export const wipeDirectory = async (path: string): Promise<void> => {
  if (!existsSync(path)) {
    return;
  }
  const trash = trashName(path);
  try {
    renameSync(path, trash);
  } catch {
    await removeInBackground(path);
    return;
  }
  removeInBackground(trash).catch(() => undefined);
};

/**
 * `wipeDirectory` for callers that can't wait: the rename is synchronous,
 * the removal is not. Falls back to a synchronous removal when the rename
 * fails (the old behaviour).
 */
export const wipeDirectorySync = (path: string): void => {
  if (!existsSync(path)) {
    return;
  }
  const trash = trashName(path);
  try {
    renameSync(path, trash);
  } catch {
    rmSync(path, { recursive: true, force: true });
    return;
  }
  removeInBackground(trash).catch(() => undefined);
};

/** Removes, in the background, what `wipeDirectory` left in `dir`. */
export const sweepTrash = (dir: string): void => {
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return; // No sandboxes yet.
  }
  for (const name of names) {
    if (name.includes(TRASH_MARK)) {
      removeInBackground(join(dir, name)).catch(() => undefined);
    }
  }
};
