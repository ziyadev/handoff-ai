import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyEnvPrefix,
  cmdLine,
  parseCmdShim,
  parseEnvPrefix,
  quoteCmdArg,
} from "../src/local/platform/command-line.ts";
import { HostContainer } from "../src/local/platform/host-container.ts";
import { pipeExec, windowsLaunch } from "../src/local/platform/pipe-exec.ts";
import type { ToolsStatus } from "../src/local/tools.ts";
import { ensureClis, missingClis, windowsGitDirs } from "../src/local/tools.ts";
import { errorMessage } from "../src/types.ts";

const root = mkdtempSync(join(tmpdir(), "handoff-tools-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const decoder = new TextDecoder();

test("env prefixes are applied in-process", () => {
  const prefix = parseEnvPrefix([
    "env",
    "-u",
    "GH_TOKEN",
    "-u",
    "path_x",
    "A=1",
    "git",
    "clone",
  ]);
  expect(prefix).toEqual({
    cmd: ["git", "clone"],
    unset: ["GH_TOKEN", "path_x"],
    set: { A: "1" },
  });
  expect(parseEnvPrefix(["git", "status"])).toBeUndefined();
  expect(parseEnvPrefix(["env", "-i", "git"])).toBeUndefined();
  expect(parseEnvPrefix(["env", "-u", "X"])).toBeUndefined();
  if (!prefix) {
    throw new Error("expected a prefix");
  }
  const env = { GH_TOKEN: "t", PATH_X: "p", KEEP: "k" };
  expect(applyEnvPrefix(env, prefix, false)).toEqual({
    PATH_X: "p",
    KEEP: "k",
    A: "1",
  });
  expect(applyEnvPrefix(env, prefix, true)).toEqual({ KEEP: "k", A: "1" });
});

test("npm .cmd shims run what they wrap", () => {
  const npmShim = [
    "@ECHO off",
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@github\\copilot\\npm-loader.js" %*',
  ].join("\r\n");
  const target = parseCmdShim("/npm/copilot.cmd", npmShim);
  expect(target?.script).toBe(true);
  expect(target?.path).toContain("npm-loader.js");
  expect(target?.path.startsWith("/npm/")).toBe(true);
  const exeShim = '@"%~dp0\\..\\pkg\\bin\\claude.exe" %*';
  expect(parseCmdShim("/x/claude.cmd", exeShim)?.script).toBe(false);
  expect(parseCmdShim("/x/run.cmd", "@echo hi")).toBeUndefined();

  const launch = windowsLaunch(
    "/npm/copilot.cmd",
    ['--prompt=two\nlines "quoted"'],
    { PATH: "" },
    () => npmShim
  );
  expect(launch.verbatim).toBe(false);
  expect(launch.args).toEqual([
    target?.path ?? "",
    '--prompt=two\nlines "quoted"',
  ]);
  const other = windowsLaunch("/x/run.cmd", ["a b"], { PATH: "" }, () => "");
  expect(other.verbatim).toBe(true);
  expect(other.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
});

test("cmd.exe quoting escapes quotes, backslashes and metacharacters", () => {
  expect(quoteCmdArg("plain")).toBe('^"plain^"');
  expect(quoteCmdArg('say "hi" & bye')).toBe('^"say^ \\^"hi\\^"^ ^&^ bye^"');
  expect(quoteCmdArg("C:\\dir\\")).toBe('^"C:\\dir\\\\^"');
  expect(cmdLine("C:\\a b\\x.cmd", ["1"])).toBe('"C:\\a^ b\\x.cmd ^"1^""');
});

test("Git for Windows' tool folders come from git or sh", () => {
  const exists = () => true;
  const git = "C:/Program Files/Git/cmd/git.exe";
  const sh = "C:/Program Files/Git/bin/sh.exe";
  const usrSh = "C:/Program Files/Git/usr/bin/sh.exe";
  const want = [
    join("C:/Program Files/Git", "usr", "bin"),
    join("C:/Program Files/Git", "bin"),
  ];
  expect(windowsGitDirs([git], exists)).toEqual(want);
  expect(windowsGitDirs([sh], exists)).toEqual(want);
  expect(windowsGitDirs([usrSh, git], exists)).toEqual(want);
  expect(windowsGitDirs(["git", "C:/scoop/shims/git.exe"], exists)).toEqual([]);
  expect(windowsGitDirs([git], () => false)).toEqual([]);
});

test("only CLIs missing on this computer get installed", async () => {
  expect(missingClis(() => true)).toEqual([]);
  expect(missingClis((program) => program !== "codex")).toEqual([
    "@openai/codex",
  ]);
  const logs: string[] = [];
  const status = await ensureClis(join(root, "data"), (m) => logs.push(m), {
    has: () => true,
  });
  expect(status).toEqual({});
  expect(logs).toEqual([]);
});

test("a process that can't start says why, not 'aborted'", async () => {
  const handle = pipeExec("handoff-no-such-program", [], {
    cwd: root,
    env: { PATH: "" },
    options: {},
  });
  await expect(handle.output()).rejects.toThrow(
    "Couldn't start `handoff-no-such-program`: it isn't installed"
  );
  const abort = new DOMException("The operation was aborted.", "AbortError");
  expect(errorMessage(abort)).toContain("stopped unexpectedly");
});

test("host container: env prefix, user CLIs first, waits only for missing CLIs", async () => {
  const userBin = join(root, "user-bin");
  const toolsBin = join(root, "tools-bin");
  mkdirSync(userBin, { recursive: true });
  mkdirSync(toolsBin, { recursive: true });
  const script = (dir: string, name: string, body: string): void => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  script(userBin, "claude", "echo user-claude");
  script(toolsBin, "claude", "echo pinned-claude");
  const previousPath = process.env.PATH;
  process.env.PATH = `${userBin}:${previousPath ?? ""}`;
  let finish: (status: ToolsStatus) => void = () => undefined;
  const ready = new Promise<ToolsStatus>((resolve) => {
    finish = resolve;
  });
  const container = new HostContainer({
    root: join(root, "box"),
    pathBefore: [],
    pathAfter: [toolsBin],
    ready,
  });
  container.start();
  try {
    // The install hasn't finished: a CLI on PATH runs anyway.
    const claude = await container.exec(["claude"]);
    expect(decoder.decode((await claude.output()).stdout).trim()).toBe(
      "user-claude"
    );
    const env = await container.exec(
      ["env", "-u", "SECRET", "sh", "-c", 'echo "[$SECRET][$KEEP]"'],
      { env: { SECRET: "s", KEEP: "k" } }
    );
    expect(decoder.decode((await env.output()).stdout).trim()).toBe("[][k]");
    // Missing: waits for the install, then says what's wrong.
    const codex = container.exec(["codex"]);
    let settled = false;
    codex
      .catch(() => undefined)
      .finally(() => {
        settled = true;
      });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    finish({ failure: "Installing it failed (exit 1)." });
    await expect(codex).rejects.toThrow(
      "Codex isn't installed on this computer (no `codex` on PATH). Installing it failed (exit 1)."
    );
    await expect(container.exec(["handoff-nope"])).rejects.toThrow(
      "Couldn't start `handoff-nope`"
    );
  } finally {
    process.env.PATH = previousPath;
    await container.destroy();
  }
});
