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
import { ensureStarted } from "../src/container.ts";
import {
  applyEnvPrefix,
  cmdLine,
  parseCmdShim,
  parseEnvPrefix,
  quoteCmdArg,
} from "../src/local/platform/command-line.ts";
import { HostContainer } from "../src/local/platform/host-container.ts";
import { resolveCommand, resolveNode } from "../src/local/platform/host-env.ts";
import { pipeExec, windowsLaunch } from "../src/local/platform/pipe-exec.ts";
import type { ToolsStatus } from "../src/local/tools.ts";
import { ensureClis, missingClis, shimScripts } from "../src/local/tools.ts";
import {
  installWindowsTools,
  WINDOWS_TOOLS,
  windowsToolDirs,
  windowsToolsFailure,
  windowsToolsInstalled,
  windowsToolsInstaller,
  windowsToolsRoot,
  windowsToolsUrl,
} from "../src/local/windows-tools.ts";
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
  const target = parseCmdShim("C:\\npm\\copilot.cmd", npmShim);
  expect(target?.script).toBe(true);
  expect(target?.path).toContain("npm-loader.js");
  expect(target?.path.startsWith("C:\\npm\\node_modules\\")).toBe(true);
  const exeShim = '@"%~dp0\\..\\pkg\\bin\\claude.exe" %*';
  expect(parseCmdShim("/x/claude.cmd", exeShim)?.script).toBe(false);
  expect(parseCmdShim("/x/run.cmd", "@echo hi")).toBeUndefined();

  const launch = windowsLaunch(
    "C:\\npm\\copilot.cmd",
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

test("Windows agents get Handoff's own POSIX tools, in its data folder", () => {
  const dataDir = join(root, "tools-data");
  const toolsRoot = windowsToolsRoot(dataDir);
  expect(toolsRoot.startsWith(dataDir)).toBe(true);
  expect(windowsToolDirs(dataDir)).toEqual([
    join(toolsRoot, "cmd"),
    join(toolsRoot, "usr", "bin"),
    join(toolsRoot, "bin"),
  ]);
  expect(windowsToolsInstalled(dataDir)).toBe(false);
});

test("Handoff's Windows tools are checked before unpacking, retried after a failure", async () => {
  const dataDir = join(root, "tools-install");
  const logs: string[] = [];
  const payload = new TextEncoder().encode("not the real PortableGit");
  let fetches = 0;
  const fetchOk = () => {
    fetches += 1;
    return Promise.resolve(new Response(payload));
  };
  // The bytes don't match the pinned checksum: nothing is unpacked.
  const damaged = await installWindowsTools(dataDir, (m) => logs.push(m), {
    fetch: fetchOk,
    extract: () => {
      throw new Error("must not unpack a damaged download");
    },
  });
  expect(damaged).toContain("checksum");
  expect(windowsToolsInstalled(dataDir)).toBe(false);

  const offline = windowsToolsInstaller(dataDir, (m) => logs.push(m), {
    fetch: () => Promise.reject(new Error("offline")),
  });
  expect(await offline()).toContain("couldn't be downloaded");
  // The next run tries again (not a remembered failure).
  expect(await offline()).toContain("couldn't be downloaded");
  const text = windowsToolsFailure(
    "sh",
    "it couldn't be downloaded from github.com."
  );
  expect(text).toContain("Handoff sets up its own command-line tools");
  expect(text).toContain("tries again on the next run");
  expect(text).not.toContain("Git for Windows");
  expect(text).not.toContain("support");
  expect(windowsToolsUrl(WINDOWS_TOOLS.builds.x64.file)).toBe(
    `https://github.com/git-for-windows/git/releases/download/${WINDOWS_TOOLS.tag}/${WINDOWS_TOOLS.builds.x64.file}`
  );
  expect(fetches).toBe(1);
});

test("the host container needs no readiness probe (no `true` on Windows)", async () => {
  const container = new HostContainer({
    root: join(root, "ready-box"),
    pathBefore: [],
    pathAfter: [],
  });
  const execs: string[][] = [];
  const spy = container as unknown as {
    exec: (cmd: string[]) => Promise<never>;
  };
  spy.exec = (cmd: string[]) => {
    execs.push(cmd);
    return Promise.reject(new Error("no exec expected"));
  };
  await ensureStarted(container as unknown as Container);
  expect(container.running).toBe(true);
  expect(execs).toEqual([]);
  await container.destroy();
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

// The owner's Windows log: "run mcp config write failed: Couldn't start
// `...\\shims\\post\\node`": `node` resolved to Handoff's `#!/bin/sh` shim.
const WIN_SHIMS =
  "C:\\Users\\u\\AppData\\Roaming\\ai.handoff.desktop\\shims\\post";
const WIN_NODE = "C:\\Program Files\\nodejs";
const winFiles = new Set([
  `${WIN_SHIMS}\\node`,
  `${WIN_SHIMS}\\zstd`,
  `${WIN_NODE}\\node.exe`,
  "C:\\npm\\claude.cmd",
  "C:\\npm\\claude.exe",
  "C:\\Git\\cmd\\git.exe",
]);
const onWindows = {
  platform: "win32" as const,
  isProgram: (file: string) => winFiles.has(file),
};

test("Windows never resolves a command to an extensionless shim", () => {
  // Only the shim's folder on PATH: no node (not the sh script).
  expect(resolveCommand("node", WIN_SHIMS, onWindows)).toBe("node");
  expect(resolveCommand("zstd", WIN_SHIMS, onWindows)).toBe("zstd");
  // PATH order wins; within a folder, PATHEXT order (.exe before .cmd).
  expect(resolveCommand("node", `${WIN_SHIMS};${WIN_NODE}`, onWindows)).toBe(
    `${WIN_NODE}\\node.exe`
  );
  expect(resolveCommand("claude", "C:\\npm", onWindows)).toBe(
    "C:\\npm\\claude.exe"
  );
  // A name with its extension, a path: as given / found as is.
  expect(resolveCommand("git.exe", "C:\\Git\\cmd", onWindows)).toBe(
    "C:\\Git\\cmd\\git.exe"
  );
  expect(resolveCommand("C:\\x\\tool", "C:\\npm", onWindows)).toBe(
    "C:\\x\\tool"
  );
  expect(resolveCommand("bin\\tool", "C:\\npm", onWindows)).toBe("bin\\tool");
  // POSIX: an extensionless executable is a program.
  expect(
    resolveCommand("node", "/data/shims/post", {
      platform: "linux",
      isProgram: (file) => file === "/data/shims/post/node",
    })
  ).toBe("/data/shims/post/node");
});

test("node is the computer's, else the bundled runtime, never the shim", () => {
  const self = "C:\\Program Files\\Handoff\\handoff-bun.exe";
  expect(resolveNode(WIN_SHIMS, { ...onWindows, self })).toBe(self);
  expect(resolveNode(`${WIN_SHIMS};${WIN_NODE}`, { ...onWindows, self })).toBe(
    `${WIN_NODE}\\node.exe`
  );
  expect(resolveNode("", { platform: "linux", isProgram: () => false })).toBe(
    process.execPath
  );
});

test("the sh shims run the bundled Bun through paths bash reads", () => {
  const bun = "C:\\Program Files\\Handoff\\handoff-bun.exe";
  const script = `${WIN_SHIMS}\\zstd.cjs`;
  const shims = shimScripts(bun, script, { node: true, zstd: true }, "win32");
  expect(shims).toEqual({
    zstd: `exec '/c/Program Files/Handoff/handoff-bun.exe' '/c/Users/u/AppData/Roaming/ai.handoff.desktop/shims/post/zstd.cjs' "$@"`,
    node: `exec '/c/Program Files/Handoff/handoff-bun.exe' "$@"`,
  });
  expect(
    shimScripts(
      "/opt/it's/bun",
      "/d/zstd.cjs",
      { node: true, zstd: false },
      "linux"
    )
  ).toEqual({ node: `exec '/opt/it'\\''s/bun' "$@"` });
  expect(shimScripts(bun, script, { node: false, zstd: false })).toEqual({});
});

test("a .cmd npm shim without node on PATH runs its script with the runtime", () => {
  const shim = 'SET "_prog=node"\r\n"%_prog%"  "%dp0%\\cli.js" %*';
  const launch = windowsLaunch(
    "/npm/claude.cmd",
    ["-p"],
    { PATH: "" },
    () => shim
  );
  expect(launch.program).toBe(process.execPath);
  expect(launch.args.at(-1)).toBe("-p");
});

test("`node -e` runs with no node on PATH (the run's MCP config write)", async () => {
  const shims = join(root, "shims-post");
  mkdirSync(shims, { recursive: true });
  // What prepareTools writes on a computer without Node; not runnable
  // (no exec bit), as a `#!/bin/sh` file is to Windows.
  writeFileSync(join(shims, "node"), "#!/bin/sh\nexit 7\n");
  const container = new HostContainer({
    root: join(root, "box-node"),
    pathBefore: [],
    pathAfter: [shims],
  });
  container.start();
  const saved = process.env.PATH;
  process.env.PATH = "";
  try {
    const proc = await container.exec(
      ["node", "-e", "process.stdin.pipe(process.stdout)"],
      { stdin: new Blob(["config"]).stream() }
    );
    const result = await proc.output();
    expect(decoder.decode(result.stdout)).toBe("config");
    expect(result.exitCode).toBe(0);
  } finally {
    process.env.PATH = saved;
    await container.destroy();
  }
});
