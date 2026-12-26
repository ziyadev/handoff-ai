/**
 * Agent processes must never outlive the runtime that started them. A run's
 * own Stop kills its process tree (process-tree.ts); this module covers the
 * runtime going away while agents still run:
 *
 * - a clean stop (app quit, update restart, SIGTERM): `stopAll()` kills
 *   every live agent tree, bounded to a few seconds;
 * - a hard death (crash, SIGKILL, the shell killing the host): a small
 *   watchdog process, started once per runtime, notices that the runtime's
 *   process is gone within a second and sweeps what it left;
 * - and should the watchdog have died too: the next start sweeps the
 *   agents the previous run recorded.
 *
 * Every agent gets `HANDOFF_AGENT_TOKEN=<random per runtime run>` in its
 * environment (inherited by what it starts) and its pid and start time are
 * written to `<dataDir>/agents.json`. A sweep only kills processes it can
 * prove are ours: on Linux, processes whose environment holds the token; on
 * macOS, processes whose `ps -E` line holds it, or a recorded process
 * group whose leader still runs the recorded program; on Windows, a
 * recorded pid whose process was created when we started it (and the
 * orphans it left). Never a bare pid from the file.
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { ProcessSpan } from "./process-tree.ts";
import { killTree, reapTrees } from "./process-tree.ts";

/** The variable that marks a process (and its descendants) as our agent. */
export const AGENT_TOKEN_ENV = "HANDOFF_AGENT_TOKEN";
/** The record of live agents, in the runtime's data directory. */
export const AGENTS_FILE = "agents.json";
/** A clean stop never waits longer than this for agents to go. */
const STOP_TIMEOUT_MS = 3000;
/** How often the watchdog checks that the runtime still runs. */
const WATCH_INTERVAL_MS = 1000;
const TOKEN_BYTES = 16;

export interface AgentRecord {
  pid: number;
  /** Basename of the program (macOS: the group leader's command check). */
  program: string;
  /** ms since the epoch (Windows: the process creation time check). */
  startedAt: number;
}

export interface AgentRegistryState {
  agents: AgentRecord[];
  /** The runtime process that started them. */
  hostPid: number;
  token: string;
}

/*
 * The sweep below is also the watchdog's script (`bun -e`): its functions
 * use no imports and nothing outside this group, and refer to each other
 * by name (the script defines each under its own `.name`).
 */

/** A Node built-in, without an import (see above). */
const builtinModule = <T>(id: string): T =>
  (
    process as unknown as { getBuiltinModule: (name: string) => T }
  ).getBuiltinModule(id);

/** SIGKILLs `pid` (never 0, 1, ourselves or the runtime); notes it. */
const killPid = (
  state: AgentRegistryState,
  pid: number,
  killed: number[]
): void => {
  if (pid <= 1 || pid === process.pid || pid === state.hostPid) {
    return;
  }
  try {
    process.kill(pid, "SIGKILL");
    killed.push(pid);
  } catch {
    // Gone already.
  }
};

/** Linux: every process whose environment holds the token. */
const sweepLinux = (state: AgentRegistryState, killed: number[]): void => {
  const fs = builtinModule<typeof import("node:fs")>("node:fs");
  const needle = `HANDOFF_AGENT_TOKEN=${state.token}`;
  let names: string[] = [];
  try {
    names = fs.readdirSync("/proc");
  } catch {
    return;
  }
  for (const name of names) {
    const pid = Number(name);
    if (!Number.isInteger(pid)) {
      continue;
    }
    let environ = "";
    try {
      environ = fs.readFileSync(`/proc/${pid}/environ`, "latin1");
    } catch {
      continue; // Gone, or not ours to read.
    }
    if (environ.split("\0").includes(needle)) {
      killPid(state, pid, killed);
    }
  }
};

/**
 * Windows: a recorded pid counts only if its process was created when we
 * started it (a reused pid names someone else's process); a process whose
 * parent was one and that was created after it is its orphan. Each goes
 * with its tree (`taskkill /T`).
 */
const sweepWindows = (state: AgentRegistryState, killed: number[]): void => {
  const cp =
    builtinModule<typeof import("node:child_process")>("node:child_process");
  const slack = 2000;
  const rows = state.agents
    .map(
      (agent) =>
        `@(${Math.trunc(agent.pid)},${Math.trunc(agent.startedAt - slack)},${Math.trunc(agent.startedAt + slack)})`
    )
    .join(",");
  if (!rows) {
    return;
  }
  const script = [
    `$spans = @(${rows})`,
    "$epoch = [DateTime]'1970-01-01Z'",
    "$all = Get-CimInstance Win32_Process",
    "$ours = @{}",
    "foreach ($p in $all) { $made = ($p.CreationDate.ToUniversalTime() - $epoch).TotalMilliseconds; foreach ($s in $spans) { if ($p.ProcessId -eq $s[0] -and $made -ge $s[1] -and $made -le $s[2]) { $ours[$p.ProcessId] = $true } } }",
    "foreach ($p in $all) { $made = ($p.CreationDate.ToUniversalTime() - $epoch).TotalMilliseconds; foreach ($s in $spans) { if ($p.ParentProcessId -eq $s[0] -and $made -ge $s[1]) { $ours[$p.ProcessId] = $true } } }",
    "foreach ($id in $ours.Keys) { taskkill /PID $id /T /F | Out-Null; Write-Output $id }",
  ].join("; ");
  const result = cp.spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", timeout: 10_000, windowsHide: true }
  );
  for (const line of (result.stdout ?? "").split("\n")) {
    const pid = Number(line.trim());
    if (pid > 0) {
      killed.push(pid);
    }
  }
};

/**
 * macOS and other POSIX systems: `ps -E` shows our own processes'
 * environments (the token); a recorded group leader that still runs the
 * recorded program is ours too, with its whole group.
 */
const sweepPosix = (state: AgentRegistryState, killed: number[]): void => {
  const cp =
    builtinModule<typeof import("node:child_process")>("node:child_process");
  const needle = ` HANDOFF_AGENT_TOKEN=${state.token} `;
  const listing = cp.spawnSync(
    "ps",
    ["-A", "-ww", "-E", "-o", "pid=,pgid=,command="],
    { encoding: "utf8", timeout: 5000 }
  );
  const recorded = new Map(state.agents.map((agent) => [agent.pid, agent]));
  for (const line of (listing.stdout ?? "").split("\n")) {
    const [pidText, pgidText, command = ""] = line
      .trim()
      .split(" ")
      .filter(Boolean);
    const pid = Number(pidText);
    if (!(pid > 0)) {
      continue;
    }
    if (` ${line} `.includes(needle)) {
      killPid(state, pid, killed);
      continue;
    }
    const leader = recorded.get(pid);
    const program = command.split("/").pop();
    if (leader && Number(pgidText) === pid && program === leader.program) {
      try {
        process.kill(-pid, "SIGKILL");
        killed.push(pid);
      } catch {
        // Gone already.
      }
    }
  }
};

/**
 * Kills what is left of the agents in `state`, only processes proven to be
 * ours (see the top of this file). Returns the pids it signalled.
 */
export const sweepAgents = (
  state: AgentRegistryState,
  platform: string
): number[] => {
  const killed: number[] = [];
  if (!state.token) {
    return killed;
  }
  if (platform === "linux") {
    sweepLinux(state, killed);
  } else if (platform === "win32") {
    sweepWindows(state, killed);
  } else {
    sweepPosix(state, killed);
  }
  return killed;
};

/** The sweep's source, for the watchdog's script. */
const sweepSource = (): string =>
  [builtinModule, killPid, sweepLinux, sweepWindows, sweepPosix, sweepAgents]
    .map((fn) => `const ${fn.name} = ${fn.toString()};`)
    .join("\n");

/** The watchdog: waits for the runtime's process to go, then sweeps. */
const watchdogScript = (file: string, token: string): string => `
const fs = process.getBuiltinModule("node:fs");
${sweepSource()}
const file = ${JSON.stringify(file)};
const token = ${JSON.stringify(token)};
const hostPid = ${process.pid};
const hostAlive = () => {
  try { process.kill(hostPid, 0); return true; }
  catch (error) { return error && error.code === "EPERM"; }
};
const timer = setInterval(() => {
  if (hostAlive()) return;
  clearInterval(timer);
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (state.token === token) {
      ${sweepAgents.name}(state, process.platform);
      fs.rmSync(file, { force: true });
    }
  } catch {}
  process.exit(0);
}, ${WATCH_INTERVAL_MS});
`;

const readState = (file: string): AgentRegistryState | undefined => {
  try {
    const state = JSON.parse(readFileSync(file, "utf8")) as AgentRegistryState;
    if (typeof state.token !== "string" || !Array.isArray(state.agents)) {
      return;
    }
    return state;
  } catch {
    // None yet, or unreadable: nothing to sweep.
  }
};

const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

export interface AgentRegistryOptions {
  log?: (message: string) => void;
  /** Start the watchdog process (tests of the startup sweep turn it off). */
  watchdog?: boolean;
}

export class AgentRegistry {
  readonly token = randomBytes(TOKEN_BYTES).toString("hex");
  readonly #file: string;
  readonly #agents = new Map<number, AgentRecord>();
  readonly #log: (message: string) => void;
  #watchdog: ChildProcess | undefined;
  #stopped = false;

  /**
   * Sweeps what a previous run left (unless that run still goes), then
   * records this run's agents in `<dataDir>/agents.json`.
   */
  constructor(dataDir: string, options: AgentRegistryOptions = {}) {
    this.#file = join(dataDir, AGENTS_FILE);
    this.#log = options.log ?? (() => undefined);
    const previous = readState(this.#file);
    if (
      previous &&
      (previous.hostPid === process.pid || !processAlive(previous.hostPid))
    ) {
      const killed = sweepAgents(previous, process.platform);
      if (killed.length > 0) {
        this.#log(
          `stopped ${killed.length} agent process(es) left by a previous run`
        );
      }
    }
    mkdirSync(dirname(this.#file), { recursive: true });
    this.#write();
    if (options.watchdog !== false) {
      this.#startWatchdog();
    }
  }

  /** The environment every agent process gets. */
  get env(): Record<string, string> {
    return { [AGENT_TOKEN_ENV]: this.token };
  }

  track(pid: number, program: string, startedAt = Date.now()): void {
    if (pid <= 0 || this.#stopped) {
      return;
    }
    this.#agents.set(pid, { pid, program: basename(program), startedAt });
    this.#write();
  }

  untrack(pid: number): void {
    if (this.#agents.delete(pid)) {
      this.#write();
    }
  }

  /**
   * Kills every agent tree this runtime started, bounded to about three
   * seconds, then forgets them (and stops the watchdog).
   */
  async stopAll(timeoutMs = STOP_TIMEOUT_MS): Promise<void> {
    this.#stopped = true;
    const spans: [number, ProcessSpan][] = [...this.#agents.values()].map(
      (agent) => [agent.pid, { startedAt: agent.startedAt }]
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      (async () => {
        await Promise.allSettled(
          spans.map(([pid]) => killTree(pid, "SIGKILL"))
        );
        await reapTrees(spans);
      })(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    clearTimeout(timer);
    if (process.platform !== "win32") {
      // Also what left the agents' process groups (setsid) but still
      // carries the token.
      sweepAgents(this.#state(), process.platform);
    }
    this.#agents.clear();
    rmSync(this.#file, { force: true });
    this.#watchdog?.kill("SIGKILL");
    this.#watchdog = undefined;
  }

  #state(): AgentRegistryState {
    return {
      token: this.token,
      hostPid: process.pid,
      agents: [...this.#agents.values()],
    };
  }

  #write(): void {
    try {
      writeFileSync(this.#file, JSON.stringify(this.#state()));
    } catch (error) {
      this.#log(`agents: couldn't write ${this.#file}: ${String(error)}`);
    }
  }

  #startWatchdog(): void {
    try {
      const child = spawn(
        process.execPath,
        ["-e", watchdogScript(this.#file, this.token)],
        { detached: true, stdio: "ignore", windowsHide: true }
      );
      child.once("error", (error) => {
        this.#log(`agents: watchdog failed: ${String(error)}`);
      });
      child.unref();
      this.#watchdog = child;
    } catch (error) {
      this.#log(`agents: watchdog failed: ${String(error)}`);
    }
  }
}
