/**
 * Written checks (docs/triggers.md): what a check may use (policy), the
 * sandbox on a real process (time cap kills it, no network, no secrets, no
 * way past ctx), the edge rules (one start per change, baseline, cooldown,
 * state kept over a restart) and the routine supervisor end to end with a
 * stand-in backend and a file flag standing in for "joined the office Wi-Fi".
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoutineWatch } from "./routine-watch.ts";
import type { CheckEvent } from "./script-watch.ts";
import { ScriptWatcher } from "./script-watch.ts";
import { checkCodeProblem, commandProblem } from "./watcher-policy.ts";
import type { CheckInput, CheckOutcome } from "./watcher-sandbox.ts";
import { checkCommand, checkEnv, runCheck } from "./watcher-sandbox.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "handoff-check-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const until = async (check: () => boolean, ms = 8000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error("timed out");
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling.
    await sleep(25);
  }
};

describe("what a check may use", () => {
  test("refuses code that reaches past ctx", () => {
    for (const code of [
      'const fs = require("fs"); return true;',
      'await import("node:fs"); return true;',
      "return process.env.SERVICE_SECRET;",
      'return Bun.spawn(["rm", "-rf", "/"]);',
      "return globalThis.fetch;",
      'return eval("1");',
      'return new Function("return 1")();',
      'return ctx.run.constructor("return process")();',
      "return ({}).__proto__;",
    ]) {
      expect(checkCodeProblem(code)).not.toBeNull();
    }
    expect(checkCodeProblem("")).not.toBeNull();
    expect(checkCodeProblem("x".repeat(7000))).not.toBeNull();
    expect(
      checkCodeProblem(
        'const w = await ctx.wifi(); return { fired: w.name === "Office" };'
      )
    ).toBeNull();
  });

  test("only read-only tools, and only their reading arguments", () => {
    expect(
      commandProblem("windows", "netsh", ["wlan", "show", "interfaces"])
    ).toBeNull();
    expect(
      commandProblem("windows", "netsh", ["wlan", "connect", "name=x"])
    ).not.toBeNull();
    expect(
      commandProblem("windows", "netsh", ["wlan", "show", "&&", "del"])
    ).not.toBeNull();
    expect(
      commandProblem("windows", "powershell", [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining | ConvertTo-Json",
      ])
    ).toBeNull();
    for (const script of [
      "Remove-Item C:\\x",
      "Get-Process; Stop-Process -Name x",
      "Get-Process | ForEach-Object { $_.Kill() }",
      "Invoke-WebRequest http://x",
      "iex (Get-Content x)",
      "[System.IO.File]::Delete('x')",
    ]) {
      expect(
        commandProblem("windows", "powershell", [
          "-NoProfile",
          "-Command",
          script,
        ])
      ).not.toBeNull();
    }
    expect(
      commandProblem("mac", "networksetup", ["-getairportnetwork", "en0"])
    ).toBeNull();
    expect(
      commandProblem("mac", "networksetup", ["-setairportpower", "en0", "off"])
    ).not.toBeNull();
    expect(commandProblem("mac", "pmset", ["-g", "batt"])).toBeNull();
    expect(commandProblem("mac", "pmset", ["sleepnow"])).not.toBeNull();
    expect(
      commandProblem("linux", "nmcli", [
        "-t",
        "-f",
        "active,ssid",
        "dev",
        "wifi",
      ])
    ).toBeNull();
    expect(
      commandProblem("linux", "nmcli", ["radio", "wifi", "off"])
    ).not.toBeNull();
    expect(commandProblem("linux", "rm", ["-rf", "/"])).not.toBeNull();
    expect(commandProblem("linux", "bash", ["-c", "id"])).not.toBeNull();
    expect(commandProblem("linux", "shutdown", ["now"])).not.toBeNull();
  });
});

describe("the sandbox", () => {
  test("a check runs and answers; true alone counts as fired", async () => {
    writeFileSync(join(dir, "flag"), "Office-WiFi");
    const outcome = await runCheck({
      code: `const name = (await ctx.readText(${JSON.stringify(join(dir, "flag"))})).trim();
ctx.state.seen = (ctx.state.seen ?? 0) + 1;
return { fired: name === "Office-WiFi", details: "Connected to " + name, key: name };`,
      network: false,
      state: { seen: 2 },
    });
    expect(outcome).toEqual({
      ok: true,
      fired: true,
      details: "Connected to Office-WiFi",
      key: "Office-WiFi",
      state: { seen: 3 },
    });
    expect(
      await runCheck({ code: "return true;", network: false })
    ).toMatchObject({
      ok: true,
      fired: true,
    });
  });

  test("a check that runs too long is killed", async () => {
    const started = Date.now();
    const outcome = await runCheck({
      code: "while (ctx) { /* spin */ }",
      network: false,
      timeoutMs: 1000,
    });
    expect(outcome).toMatchObject({ ok: false, timedOut: true });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test("no network unless the check needs it", async () => {
    const server = createServer((_request, response) => response.end("hello"));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const url = `http://127.0.0.1:${port}/`;
    try {
      const off = await runCheck({
        code: `const page = await ctx.fetch(${JSON.stringify(url)}); return page.text === "hello";`,
        network: false,
      });
      expect(off).toMatchObject({ ok: false });
      const raw = await runCheck({
        code: "return { fired: typeof fetch === 'undefined' && typeof WebSocket === 'undefined' };",
        network: false,
      });
      expect(raw).toMatchObject({ ok: true, fired: true });
      const on = await runCheck({
        code: `const page = await ctx.fetch(${JSON.stringify(url)}); return page.text === "hello";`,
        network: true,
      });
      expect(on).toMatchObject({ ok: true, fired: true });
    } finally {
      server.close();
    }
  });

  test("no way to build code, write files or run other programs", async () => {
    const target = join(dir, "written");
    for (const code of [
      'return (async () => 1)["constr" + "uctor"]("return 1")();',
      `return (await ctx.run("touch", [${JSON.stringify(target)}])).code;`,
      'return (await ctx.run("sh", ["-c", "id"])).code;',
      `return ctx.writeText(${JSON.stringify(target)}, "x");`,
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one process at a time.
      const outcome = await runCheck({ code, network: false });
      expect(outcome.ok).toBe(false);
    }
    expect(existsSync(target)).toBe(false);
  });

  test("read-only tools run outside the sandbox: they see the computer's network", async () => {
    const outcome = await runCheck({
      code: 'const r = await ctx.run("hostname", []); return { fired: r.code === 0, details: r.stdout.trim() };',
      network: false,
    });
    expect(outcome).toMatchObject({ ok: true, fired: true });
    const ip = spawnSync("ip", ["-o", "link", "show"], { encoding: "utf8" });
    if (ip.status !== 0) {
      return;
    }
    const names = ip.stdout
      .split("\n")
      .map((line) => line.split(": ")[1]?.split("@")[0])
      .filter(Boolean);
    const seen = await runCheck({
      code: 'return { fired: true, details: (await ctx.run("ip", ["link", "show"])).stdout.slice(0, 280) };',
      network: false,
    });
    expect(seen.ok).toBe(true);
    for (const name of names.slice(0, 2)) {
      expect(seen.ok && seen.details).toContain(`${name}`);
    }
  });

  test("a check's errors read in plain words", async () => {
    const outcome = await runCheck({
      code: `return (await ctx.readText(${JSON.stringify(join(dir, "gone.txt"))})).length > 0;`,
      network: false,
    });
    expect(outcome).toMatchObject({ ok: false });
    expect(!outcome.ok && outcome.error).toStartWith(
      "A file the check reads isn't there any more:"
    );
  });

  test("the check never sees the host's secrets", () => {
    const env = checkEnv({
      PATH: "/usr/bin",
      HOME: "/home/x",
      SERVICE_SECRET: "s",
      CONVEX_ADMIN_KEY: "k",
      OPENAI_API_KEY: "o",
    });
    expect(env.PATH).toBe("/usr/bin");
    expect(Object.keys(env)).not.toContain("SERVICE_SECRET");
    expect(Object.keys(env)).not.toContain("CONVEX_ADMIN_KEY");
    expect(Object.keys(env)).not.toContain("OPENAI_API_KEY");
  });

  test("the OS sandbox per platform: a CPU cap, and no network where offered", () => {
    const opts = { bun: "bun", runner: "r.js" };
    expect(
      checkCommand(
        { network: false, timeoutMs: 10_000 },
        { ...opts, platform: "linux", root: false, unshare: true }
      )
    ).toEqual([
      "/bin/sh",
      "-c",
      'ulimit -t 10 2>/dev/null; exec "$@"',
      "sh",
      "unshare",
      "-rn",
      "bun",
      "r.js",
    ]);
    // Root drops only the network: a user namespace would cost it access to
    // other users' files (a runner under a 750 home).
    expect(
      checkCommand(
        { network: false, timeoutMs: 10_000 },
        { ...opts, platform: "linux", root: true, unshare: true }
      ).slice(4)
    ).toEqual(["unshare", "-n", "bun", "r.js"]);
    expect(
      checkCommand(
        { network: true, timeoutMs: 10_000 },
        { ...opts, platform: "linux", unshare: true }
      )
    ).not.toContain("unshare");
    expect(
      checkCommand(
        { network: false, timeoutMs: 5000 },
        { ...opts, platform: "darwin" }
      )
    ).toContain("sandbox-exec");
    expect(
      checkCommand(
        { network: false, timeoutMs: 5000 },
        { ...opts, platform: "win32" }
      )
    ).toEqual(["bun", "r.js"]);
  });
});

/** A stand-in for the sandbox: answers whatever `answer` says now. */
const scripted = (answer: () => CheckOutcome) => {
  const calls: CheckInput[] = [];
  return {
    calls,
    run: (input: CheckInput) => {
      calls.push(input);
      return Promise.resolve(answer());
    },
  };
};

const on = (key?: string): CheckOutcome => ({
  ok: true,
  fired: true,
  details: "On the office Wi-Fi",
  ...(key ? { key } : {}),
  state: {},
});
const off: CheckOutcome = { ok: true, fired: false, state: {} };

describe("when a check starts the routine", () => {
  test("once per change: the first answer is the baseline, staying true doesn't repeat", async () => {
    let answer = on();
    const sandbox = scripted(() => answer);
    const events: CheckEvent[] = [];
    let clock = 0;
    const watcher = new ScriptWatcher({
      config: {
        code: "x",
        everySeconds: 30,
        network: false,
        cooldownSeconds: 60,
      },
      run: sandbox.run,
      now: () => clock,
      onEvent: (event) => events.push(event),
    });
    await watcher.check();
    expect(events).toHaveLength(0);
    answer = off;
    clock += 30_000;
    await watcher.check();
    answer = on();
    clock += 30_000;
    await watcher.check();
    clock += 30_000;
    await watcher.check();
    await watcher.check();
    expect(events).toHaveLength(1);
    expect(events[0]?.summary).toBe("On the office Wi-Fi");
    answer = off;
    clock += 30_000;
    await watcher.check();
    answer = on();
    clock += 30_000;
    await watcher.check();
    expect(events).toHaveLength(2);
    expect(new Set(events.map((event) => event.eventKey)).size).toBe(2);
  });

  test("a new key while true is a new thing (each new email)", async () => {
    let answer = off;
    const events: CheckEvent[] = [];
    let clock = 0;
    const watcher = new ScriptWatcher({
      config: {
        code: "x",
        everySeconds: 30,
        network: false,
        cooldownSeconds: 0,
      },
      run: scripted(() => answer).run,
      now: () => clock,
      onEvent: (event) => events.push(event),
    });
    await watcher.check();
    for (const key of ["a", "a", "b", "b", "c"]) {
      answer = on(key);
      clock += 1000;
      // biome-ignore lint/performance/noAwaitInLoops: one check at a time.
      await watcher.check();
    }
    expect(events).toHaveLength(3);
  });

  test("a condition that flips back and forth is braked by the cooldown", async () => {
    let flip = false;
    const events: CheckEvent[] = [];
    let clock = 0;
    const watcher = new ScriptWatcher({
      config: {
        code: "x",
        everySeconds: 10,
        network: false,
        cooldownSeconds: 60,
      },
      run: scripted(() => {
        flip = !flip;
        return flip ? off : on();
      }).run,
      now: () => clock,
      onEvent: (event) => events.push(event),
    });
    for (let index = 0; index < 20; index += 1) {
      clock += 10_000;
      // biome-ignore lint/performance/noAwaitInLoops: one check at a time.
      await watcher.check();
    }
    // 200 s of flipping every 10 s: at most one start a minute.
    expect(events.length).toBeLessThanOrEqual(4);
    expect(events.length).toBeGreaterThanOrEqual(3);
  });

  test("after a restart, it neither repeats a start nor fires on the baseline", async () => {
    const stateFile = join(dir, "check.json");
    let answer: CheckOutcome = off;
    const events: CheckEvent[] = [];
    const make = () =>
      new ScriptWatcher({
        config: {
          code: "x",
          everySeconds: 30,
          network: false,
          cooldownSeconds: 0,
        },
        run: scripted(() => answer).run,
        stateFile,
        onEvent: (event) => events.push(event),
      });
    const first = make();
    await first.check();
    answer = on();
    await first.check();
    expect(events).toHaveLength(1);
    first.stop();
    const second = make();
    await second.check();
    expect(events).toHaveLength(1);
    answer = off;
    await second.check();
    answer = on();
    await second.check();
    expect(events).toHaveLength(2);
    expect(events[1]?.eventKey).not.toBe(events[0]?.eventKey);
  });

  test("failing checks say so after three in a row, and recover", async () => {
    let answer: CheckOutcome = {
      ok: false,
      error: "nmcli isn't on this computer.",
    };
    const states: { message?: string; state: string }[] = [];
    const watcher = new ScriptWatcher({
      config: {
        code: "x",
        everySeconds: 30,
        network: false,
        cooldownSeconds: 0,
      },
      run: scripted(() => answer).run,
      onEvent: () => undefined,
      onState: (state) => states.push(state),
    });
    await watcher.check();
    await watcher.check();
    expect(states).toHaveLength(0);
    await watcher.check();
    expect(states.at(-1)).toEqual({
      state: "error",
      message: "The check failed: nmcli isn't on this computer.",
    });
    answer = off;
    await watcher.check();
    expect(states.at(-1)).toEqual({ state: "watching" });
  });
});

describe("routine supervisor with a written check", () => {
  test("a file flag standing in for the Wi-Fi starts one run per change, through the real sandbox", async () => {
    const flag = join(dir, "wifi.txt");
    const code = `const name = (await ctx.exists(${JSON.stringify(flag)})) ? (await ctx.readText(${JSON.stringify(flag)})).trim() : "";
return { fired: name === "Office", details: name ? "Connected to " + name : "Not on Wi-Fi" };`;
    const list = [
      {
        routineId: "wifi",
        name: "Office check-in",
        updatedAt: 1,
        trigger: {
          kind: "script",
          code,
          everySeconds: 1,
          network: false,
          cooldownSeconds: 0,
        },
      },
    ];
    const fired: Record<string, unknown>[] = [];
    const watch = new RoutineWatch({
      dataDir: dir,
      pollMs: 60,
      call: (path, args) => {
        if (path === "routines:watchList") {
          return Promise.resolve(list);
        }
        if (path === "routines:fireEvent") {
          fired.push(args ?? {});
        }
        return Promise.resolve({ status: "started" });
      },
    });
    try {
      await watch.sync();
      expect(watch.watching).toEqual(["wifi"]);
      await sleep(1500);
      expect(fired).toHaveLength(0);
      writeFileSync(flag, "Office");
      await until(() => fired.length === 1);
      expect(fired[0]).toMatchObject({
        routineId: "wifi",
        event: { kind: "script", summary: "Connected to Office" },
      });
      await sleep(2500);
      expect(fired).toHaveLength(1);
      unlinkSync(flag);
      await sleep(2000);
      writeFileSync(flag, "Office");
      await until(() => fired.length === 2);
    } finally {
      watch.stop();
    }
  }, 30_000);
});
