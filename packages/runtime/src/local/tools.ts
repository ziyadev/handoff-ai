/**
 * The command-line tools harness runs need on the host. The Linux image
 * pinned them (`container/Dockerfile`); on the user's computer the runtime
 * installs the same pinned CLIs into `<dataDir>/tools` with Bun on first
 * start, and adds small shims for what a host may lack: `zstd` (snapshots;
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
import { delimiter, dirname, join } from "node:path";
import { resolveCommand } from "./platform/host-env.ts";

/** Same versions as container/Dockerfile. */
export const PINNED_CLIS = {
  "@anthropic-ai/claude-code": "2.1.330",
  "@openai/codex": "0.171.0",
  "@github/copilot": "1.0.114",
} as const;

export interface ToolDirs {
  pathAfter: string[];
  pathBefore: string[];
}

const isBun = (): boolean =>
  typeof (process.versions as { bun?: string }).bun === "string";

const hostHas = (program: string): boolean =>
  resolveCommand(program, process.env.PATH ?? "") !== program;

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

/** Writes the shims this host needs; returns the PATH additions. */
export const prepareTools = (dataDir: string): ToolDirs => {
  const toolsDir = join(dataDir, "tools");
  const pre = join(dataDir, "shims", "pre");
  const post = join(dataDir, "shims", "post");
  for (const dir of [toolsDir, pre, post]) {
    mkdirSync(dir, { recursive: true });
  }
  const bun = process.execPath;
  if (!hostHas("zstd")) {
    const script = join(post, "zstd.cjs");
    writeFileSync(script, ZSTD_SHIM);
    writeScript(join(post, "zstd"), `exec ${quote(bun)} ${quote(script)} "$@"`);
  }
  if (isBun() && !hostHas("node")) {
    writeScript(join(post, "node"), `exec ${quote(bun)} "$@"`);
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
  const git = resolveCommand("git", process.env.PATH ?? process.env.Path ?? "");
  const windowsBash =
    process.platform === "win32" && !hostHas("sh") ? gitBashDirs(git) : [];
  return {
    pathBefore: [join(toolsDir, "node_modules", ".bin"), pre],
    pathAfter: [post, ...windowsBash],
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

const GIT_CMD_DIR = /[\\/]cmd$/iu;

/**
 * Windows: the directories of Git for Windows' bash tools (`sh`, `env`,
 * `tar`, ...) next to the `git` on PATH. The runtime's git and snapshot
 * scripts run with `sh`, which Git only puts on PATH as `git` itself.
 */
export const gitBashDirs = (gitPath: string): string[] => {
  const cmdDir = dirname(gitPath);
  if (!GIT_CMD_DIR.test(cmdDir)) {
    return [];
  }
  const root = dirname(cmdDir);
  return [join(root, "usr", "bin"), join(root, "bin")].filter((dir) =>
    existsSync(dir)
  );
};

/**
 * Installs the pinned harness CLIs into `<dataDir>/tools` when they're
 * missing (runs in the background on start; one Bun install).
 */
export const ensureClis = async (
  dataDir: string,
  log: (message: string) => void,
  timeoutMs = INSTALL_TIMEOUT_MS
): Promise<void> => {
  const toolsDir = join(dataDir, "tools");
  const wanted = Object.entries(PINNED_CLIS);
  const marker = join(toolsDir, "installed.json");
  const pinned = JSON.stringify(PINNED_CLIS);
  if (existsSync(marker) && readFileSync(marker, "utf8") === pinned) {
    return;
  }
  if (!isBun()) {
    log("tools: not running under Bun; install the harness CLIs yourself");
    return;
  }
  if (!existsSync(join(toolsDir, "package.json"))) {
    writeFileSync(
      join(toolsDir, "package.json"),
      `${JSON.stringify({ name: "handoff-tools", private: true }, null, 2)}\n`
    );
  }
  log(`tools: installing ${wanted.map(([n, v]) => `${n}@${v}`).join(", ")}`);
  const code = await run(
    [
      process.execPath,
      "add",
      "--exact",
      ...wanted.map(([name, version]) => `${name}@${version}`),
    ],
    toolsDir,
    timeoutMs
  );
  if (code === TIMED_OUT) {
    log(
      `tools: installing the harness CLIs took longer than ${Math.round(timeoutMs / 60_000)} minutes and was stopped (check your network or proxy); runs use CLIs on your PATH until the next start`
    );
    return;
  }
  if (code === 0) {
    writeFileSync(marker, pinned);
    log("tools: harness CLIs ready");
  } else {
    log(`tools: install failed (exit ${code}); runs use CLIs on your PATH`);
  }
};

export const describePath = (dirs: ToolDirs): string =>
  [...dirs.pathBefore, "<PATH>", ...dirs.pathAfter].join(delimiter);
