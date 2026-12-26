/**
 * The command-line tools harness runs need on the host. The Linux image
 * pinned them (`container/Dockerfile`); on the user's computer runs use the
 * CLIs already installed there (on PATH) first, like the user's own
 * terminal. Only the ones missing get the pinned version, installed into
 * `<dataDir>/tools` with Bun in the background on start (a run waits for
 * that only when it needs a CLI that isn't on PATH). It also adds shims for what a host may lack: `zstd` (snapshots;
 * implemented with node:zlib), `node` (npm CLIs' shebang; Bun stands in) and,
 * on macOS, a `tar` that accepts GNU's `--wildcards`.
 */
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { antigravityCliDirs } from "./google-cli-paths.ts";
import { resolveCommand, toShellPath } from "./platform/host-env.ts";

/** Same versions as container/Dockerfile (Gemini CLI runs on the desktop app only). */
export const PINNED_CLIS = {
  "@anthropic-ai/claude-code": "2.1.330",
  "@openai/codex": "0.171.0",
  "@github/copilot": "1.0.114",
  "@google/gemini-cli": "0.74.1",
} as const;

/** The program each pinned package puts on PATH, and its display name. */
export const MANAGED_CLIS = {
  claude: { pkg: "@anthropic-ai/claude-code", label: "Claude Code" },
  codex: { pkg: "@openai/codex", label: "Codex" },
  copilot: { pkg: "@github/copilot", label: "GitHub Copilot CLI" },
  gemini: { pkg: "@google/gemini-cli", label: "Gemini CLI" },
} as const satisfies Record<
  string,
  { label: string; pkg: keyof typeof PINNED_CLIS }
>;

export type ManagedCli = keyof typeof MANAGED_CLIS;

export const isManagedCli = (program: string): program is ManagedCli =>
  Object.hasOwn(MANAGED_CLIS, program);

/** How the background install went: `failure` says why a CLI is missing. */
export interface ToolsStatus {
  failure?: string;
}

export interface ToolDirs {
  pathAfter: string[];
  pathBefore: string[];
}

const isBun = (): boolean =>
  typeof (process.versions as { bun?: string }).bun === "string";

const hostPathEnv = (): string => process.env.PATH ?? process.env.Path ?? "";

const hostHas = (program: string, path = hostPathEnv()): boolean =>
  resolveCommand(program, path) !== program;

const ZSTD_SHIM = `// zstd stand-in (stdin -> stdout only): -d decompresses, else compresses.
const zlib = require("node:zlib");
const args = process.argv.slice(2);
const decompress = args.includes("-d") || args.includes("--decompress");
const level = Number((args.find((a) => /^-\\d+$/.test(a)) || "-3").slice(1));
const stream = decompress
  ? zlib.createZstdDecompress()
  : zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: level } });
process.stdin.pipe(stream).pipe(process.stdout);
stream.on("error", (error) => { console.error("zstd:", error.message); process.exit(1); });
`;

const writeScript = (path: string, body: string): void => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};

const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

/**
 * The `#!/bin/sh` shims for `zstd` and `node` (`post/`): for shell scripts
 * only (Git Bash on Windows). Programs the runtime starts itself never go
 * through them (`resolveCommand` skips extensionless files on Windows;
 * `node` is spawned as the bundled Bun, `resolveNode`).
 */
export const shimScripts = (
  bun: string,
  zstdScript: string,
  needs: { node: boolean; zstd: boolean },
  platform: NodeJS.Platform = process.platform
): Record<string, string> => {
  const shims: Record<string, string> = {};
  // A path bash reads (`/c/...` on Windows); bash hands Bun a native one.
  const runner = quote(toShellPath(bun, platform));
  if (needs.zstd) {
    shims.zstd = `exec ${runner} ${quote(toShellPath(zstdScript, platform))} "$@"`;
  }
  if (needs.node) {
    shims.node = `exec ${runner} "$@"`;
  }
  return shims;
};

/** Writes the shims this host needs; returns the PATH additions. */
export const prepareTools = (dataDir: string): ToolDirs => {
  const toolsDir = join(dataDir, "tools");
  const pre = join(dataDir, "shims", "pre");
  const post = join(dataDir, "shims", "post");
  for (const dir of [toolsDir, pre, post]) {
    mkdirSync(dir, { recursive: true });
  }
  const zstdScript = join(post, "zstd.cjs");
  const shims = shimScripts(process.execPath, zstdScript, {
    zstd: !hostHas("zstd"),
    node: isBun() && !hostHas("node"),
  });
  if (shims.zstd) {
    writeFileSync(zstdScript, ZSTD_SHIM);
  }
  for (const [name, body] of Object.entries(shims)) {
    writeScript(join(post, name), body);
  }
  if (process.platform === "darwin") {
    // bsdtar treats patterns as wildcards already and rejects the GNU flag.
    writeScript(
      join(pre, "tar"),
      [
        'for arg; do shift; [ "$arg" = "--wildcards" ] || set -- "$@" "$arg"; done',
        'exec /usr/bin/tar "$@"',
      ].join("\n")
    );
  }
  const windowsBash =
    process.platform === "win32"
      ? windowsGitDirs([
          resolveCommand("git", hostPathEnv()),
          resolveCommand("sh", hostPathEnv()),
        ])
      : [];
  // The user's own CLIs (on PATH) win; the pinned ones fill the gaps, then
  // where the Antigravity CLI's installer puts `agy` (often not on PATH).
  const agyDirs = antigravityCliDirs({
    env: process.env,
    home: homedir(),
    platform: process.platform,
  });
  return {
    pathBefore: [pre],
    pathAfter: [
      join(toolsDir, "node_modules", ".bin"),
      post,
      ...windowsBash,
      ...agyDirs,
    ],
  };
};

/** A stuck install never blocks runs for longer than this. */
export const INSTALL_TIMEOUT_MS = 10 * 60_000;
/** Exit code `run` reports when it killed the command for taking too long. */
const TIMED_OUT = -2;

const run = (cmd: string[], cwd: string, timeoutMs: number): Promise<number> =>
  new Promise((resolve) => {
    const child = spawn(cmd[0] ?? "", cmd.slice(1), {
      cwd,
      stdio: "ignore",
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve(TIMED_OUT);
    }, timeoutMs);
    const done = (code: number): void => {
      clearTimeout(timer);
      resolve(code);
    };
    child.once("error", () => done(-1));
    child.once("close", (code) => done(code ?? -1));
  });

const GIT_CMD_DIR = /[\\/](?:cmd|bin)$/iu;
const GIT_NESTED_BIN = /[\\/](?:usr|mingw64|mingw32)[\\/]bin$/iu;

/** Git for Windows' install folder from a program in it (git, sh, ...). */
const gitRoot = (programPath: string): string | undefined => {
  const dir = dirname(programPath);
  if (GIT_NESTED_BIN.test(dir)) {
    return dirname(dirname(dir));
  }
  return GIT_CMD_DIR.test(dir) ? dirname(dir) : undefined;
};

/**
 * Windows: the directories of Git for Windows' bash tools (`sh`, `env`,
 * `tar`, ...), found from the `git` (or `sh`) on PATH. The runtime's git
 * and snapshot scripts run with `sh`; Git's default install only puts
 * `Git\cmd` on PATH, and a PATH with `Git\bin` (what Claude Code asks
 * for) still lacks `env`, `tar` and friends in `Git\usr\bin`. Appended
 * after PATH, so they never shadow the user's own tools.
 */
export const windowsGitDirs = (
  programPaths: string[],
  exists: (dir: string) => boolean = existsSync
): string[] => {
  const dirs: string[] = [];
  for (const programPath of programPaths) {
    const root = gitRoot(programPath);
    if (!root) {
      continue;
    }
    for (const dir of [join(root, "usr", "bin"), join(root, "bin")]) {
      if (!dirs.includes(dir) && exists(dir)) {
        dirs.push(dir);
      }
    }
  }
  return dirs;
};

/**
 * The pinned packages to install: those whose CLI is neither on the host's
 * PATH nor already in `<dataDir>/tools`.
 */
export const missingClis = (
  has: (program: ManagedCli) => boolean
): (keyof typeof PINNED_CLIS)[] =>
  (Object.keys(MANAGED_CLIS) as ManagedCli[])
    .filter((program) => !has(program))
    .map((program) => MANAGED_CLIS[program].pkg);

/** `<dataDir>/tools/installed.json`: package -> installed pinned version. */
const readMarker = (marker: string): Record<string, string> => {
  try {
    const value: unknown = JSON.parse(readFileSync(marker, "utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, string>)
      : {};
  } catch {
    return {};
  }
};

/**
 * Installs the pinned version of each harness CLI that isn't on this
 * computer yet into `<dataDir>/tools` (runs in the background on start; one
 * Bun install). CLIs the user installed themselves are used as they are.
 * Resolves with why a CLI may still be missing; never rejects.
 */
export const ensureClis = async (
  dataDir: string,
  log: (message: string) => void,
  options: { has?: (program: ManagedCli) => boolean; timeoutMs?: number } = {}
): Promise<ToolsStatus> => {
  const timeoutMs = options.timeoutMs ?? INSTALL_TIMEOUT_MS;
  const toolsDir = join(dataDir, "tools");
  const marker = join(toolsDir, "installed.json");
  const installed = readMarker(marker);
  // On PATH, or installed in <dataDir>/tools at its pinned version.
  const has =
    options.has ??
    ((program: ManagedCli) => {
      const { pkg } = MANAGED_CLIS[program];
      return hostHas(program) || installed[pkg] === PINNED_CLIS[pkg];
    });
  const wanted = missingClis(has);
  if (wanted.length === 0) {
    return {};
  }
  if (!isBun()) {
    log("tools: not running under Bun; install the harness CLIs yourself");
    return { failure: "Handoff can't install it here; install it yourself." };
  }
  mkdirSync(toolsDir, { recursive: true });
  if (!existsSync(join(toolsDir, "package.json"))) {
    writeFileSync(
      join(toolsDir, "package.json"),
      `${JSON.stringify({ name: "handoff-tools", private: true }, null, 2)}\n`
    );
  }
  const specs = wanted.map((name) => `${name}@${PINNED_CLIS[name]}`);
  log(`tools: installing ${specs.join(", ")} (not found on PATH)`);
  const code = await run(
    [process.execPath, "add", "--exact", ...specs],
    toolsDir,
    timeoutMs
  );
  if (code === TIMED_OUT) {
    const minutes = Math.round(timeoutMs / 60_000);
    log(
      `tools: installing the harness CLIs took longer than ${minutes} minutes and was stopped (check your network or proxy)`
    );
    return {
      failure: `Installing it took longer than ${minutes} minutes and was stopped (check your network or proxy), or install it yourself.`,
    };
  }
  if (code !== 0) {
    log(`tools: install failed (exit ${code})`);
    return {
      failure: `Installing it failed (exit ${code}); check your network, or install it yourself.`,
    };
  }
  const now: Record<string, string> = { ...installed };
  for (const name of wanted) {
    now[name] = PINNED_CLIS[name];
  }
  writeFileSync(marker, JSON.stringify(now));
  log("tools: harness CLIs ready");
  return {};
};

export const describePath = (dirs: ToolDirs): string =>
  [...dirs.pathBefore, "<PATH>", ...dirs.pathAfter].join(delimiter);
