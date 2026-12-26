/**
 * Agents never outlive the runtime (agent-registry.ts): a clean stop kills
 * them, a hard death of the runtime is noticed by its watchdog, and the
 * next start sweeps what a previous run left, and only that.
 */
import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { sleep, spawn, which } from "bun";
import {
  AGENT_TOKEN_ENV,
  AGENTS_FILE,
  AgentRegistry,
} from "../src/local/platform/agent-registry.ts";

const root = mkdtempSync(join(tmpdir(), "handoff-agent-shutdown-"));
const IS_POSIX = process.platform !== "win32";
const HOST_SCRIPT = join(import.meta.dir, "fixtures", "agent-host.ts");
const WAIT_MS = 5000;
const POLL_MS = 50;

const spawned: number[] = [];
afterAll(() => {
  for (const pid of spawned) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Gone, as it should be.
    }
  }
  rmSync(root, { recursive: true, force: true });
});

/** Running (a killed process nobody reaped yet is a zombie: not running). */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.at(stat.lastIndexOf(")") + 2) !== "Z";
  } catch {
    return true; // No /proc (macOS): signal 0 is all there is.
  }
};

const waitFor = async (
  check: () => boolean,
  ms = WAIT_MS
): Promise<boolean> => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) {
      return true;
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling, one at a time.
    await sleep(POLL_MS);
  }
  return check();
};

/**
 * A `claude` stub that starts a busy child in its group and one that
 * leaves the group (setsid), prints `stub <pid>`, `child <pid>`,
 * `escaped <pid>`, then waits forever.
 */
const stubBin = (name: string): string => {
  const bin = join(root, name, "bin");
  mkdirSync(bin, { recursive: true });
  const stub = join(bin, "claude");
  writeFileSync(
    stub,
    [
      "#!/bin/sh",
      "sh -c 'while :; do :; done' &",
      'echo "child $!"',
      "if command -v setsid >/dev/null; then",
      "  setsid sh -c 'echo \"escaped $$\"; while :; do :; done' &",
      "fi",
      'echo "stub $$"',
      "wait",
      "",
    ].join("\n")
  );
  chmodSync(stub, 0o755);
  return bin;
};

interface StartedHost {
  host: Subprocess<"ignore", "pipe", "inherit">;
  pids: Record<string, number>;
}

/** Starts the stand-in host; resolves once the stub printed its pids. */
const startHost = async (name: string): Promise<StartedHost> => {
  const bin = stubBin(name);
  const host = spawn(
    [
      process.execPath,
      HOST_SCRIPT,
      join(root, name, "data"),
      join(root, name, "sandbox"),
      bin,
    ],
    { stdout: "pipe", stderr: "inherit", stdin: "ignore" }
  );
  spawned.push(host.pid);
  const pids: Record<string, number> = {};
  const wanted = which("setsid") ? 3 : 2;
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of host.stdout) {
    text += decoder.decode(chunk);
    for (const line of text.split("\n")) {
      const [label, pid] = line.trim().split(" ");
      if (label && Number(pid) > 0) {
        pids[label] = Number(pid);
      }
    }
    if (Object.keys(pids).length >= wanted) {
      break;
    }
  }
  spawned.push(...Object.values(pids));
  return { host, pids };
};

test.if(IS_POSIX)(
  "SIGTERM to the host stops the agent and everything it started",
  async () => {
    const { host, pids } = await startHost("sigterm");
    expect(Object.values(pids).every(alive)).toBe(true);
    const asked = Date.now();
    host.kill("SIGTERM");
    await host.exited;
    expect(Date.now() - asked).toBeLessThan(WAIT_MS);
    expect(await waitFor(() => !Object.values(pids).some(alive))).toBe(true);
  },
  20_000
);

test.if(IS_POSIX)(
  "a host killed outright (SIGKILL) leaves no agent running: the watchdog sweeps",
  async () => {
    const { host, pids } = await startHost("sigkill");
    expect(Object.values(pids).every(alive)).toBe(true);
    host.kill("SIGKILL");
    await host.exited;
    expect(await waitFor(() => !Object.values(pids).some(alive))).toBe(true);
  },
  20_000
);

test.if(IS_POSIX)(
  "the next start stops only the processes a previous run left",
  async () => {
    const dataDir = join(root, "leftovers");
    mkdirSync(dataDir, { recursive: true });
    const token = "0123456789abcdef0123456789abcdef";
    const busy = ["sh", "-c", "while :; do sleep 0.05; done"];
    // Ours: carries the previous run's token.
    const ours = spawn(busy, {
      env: { ...process.env, [AGENT_TOKEN_ENV]: token },
      stdio: ["ignore", "ignore", "ignore"],
    });
    // Same program, another token (another app's run), and no token.
    const other = spawn(busy, {
      env: { ...process.env, [AGENT_TOKEN_ENV]: "f".repeat(32) },
      stdio: ["ignore", "ignore", "ignore"],
    });
    const unrelated = spawn(busy, {
      stdio: ["ignore", "ignore", "ignore"],
    });
    spawned.push(ours.pid, other.pid, unrelated.pid);
    // The previous run: dead (a pid that can't be running).
    writeFileSync(
      join(dataDir, AGENTS_FILE),
      JSON.stringify({
        token,
        hostPid: 2 ** 22 + 1,
        agents: [
          { pid: ours.pid, program: "sh", startedAt: Date.now() },
          // A recorded pid that is someone else's now: never killed.
          { pid: unrelated.pid, program: "not-sh", startedAt: 0 },
        ],
      })
    );
    const registry = new AgentRegistry(dataDir, { watchdog: false });
    expect(await waitFor(() => !alive(ours.pid))).toBe(true);
    expect(alive(other.pid)).toBe(true);
    expect(alive(unrelated.pid)).toBe(true);
    // The file now records this run, under a new token.
    const state = JSON.parse(readFileSync(join(dataDir, AGENTS_FILE), "utf8"));
    expect(state.token).toBe(registry.token);
    expect(state.agents).toEqual([]);
    await registry.stopAll();
    other.kill("SIGKILL");
    unrelated.kill("SIGKILL");
  },
  20_000
);
