/**
 * Handoff's own POSIX tools for agents on Windows.
 *
 * The runtime's scripts (git sync, snapshots, repo prep, transcripts) run
 * with `sh` and the usual POSIX tools (`mkdir`, `rm`, `cat`, `env`, `tar`,
 * ...), they use `git`, and Claude Code on Windows wants a bash. A clean
 * Windows has none of them, and Handoff never relies on the computer having
 * Git for Windows or on its PATH. So on Windows the runtime provisions its
 * own private copy, the way it installs the pinned Claude Code: on first
 * start it downloads the pinned PortableGit release (sh, bash, git and the
 * coreutils, as one self-extracting archive) into `<dataDir>/tools/posix`,
 * in the background, checked against its SHA-256. Its folders go first on
 * the agents' PATH; nothing is installed system-wide and the user sees nothing.
 * A run that needs one of these programs waits for the download; if it
 * failed (offline, a proxy), the next run tries again.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

/** The PortableGit release the tools come from (same as Scoop's `git`). */
export const WINDOWS_TOOLS = {
  version: "2.56.1.2",
  tag: "v2.56.1.windows.2",
  builds: {
    x64: {
      file: "PortableGit-2.56.1.2-64-bit.7z.exe",
      sha256:
        "61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391",
    },
    arm64: {
      file: "PortableGit-2.56.1.2-arm64.7z.exe",
      sha256:
        "6f417e0941afd7fb2db81ffea2984bb77b8df23e595cb183bc38fb3b6d43e30e",
    },
  },
} as const;

/** A download or extraction never blocks runs for longer than this. */
const INSTALL_TIMEOUT_MS = 15 * 60_000;
/** PortableGit's first-start setup (`post-install.bat`). */
const POST_INSTALL_TIMEOUT_MS = 2 * 60_000;

export const windowsToolsUrl = (file: string): string =>
  `https://github.com/git-for-windows/git/releases/download/${WINDOWS_TOOLS.tag}/${file}`;

/** `<dataDir>/tools/posix`: where the tools live. */
export const windowsToolsRoot = (dataDir: string): string =>
  join(dataDir, "tools", "posix");

const markerOf = (dataDir: string): string =>
  join(dataDir, "tools", "posix.json");

/** The tools are unpacked at the pinned version. */
export const windowsToolsInstalled = (dataDir: string): boolean => {
  try {
    const value: unknown = JSON.parse(readFileSync(markerOf(dataDir), "utf8"));
    return (
      typeof value === "object" &&
      value !== null &&
      (value as { version?: unknown }).version === WINDOWS_TOOLS.version &&
      existsSync(join(windowsToolsRoot(dataDir), "usr", "bin", "sh.exe"))
    );
  } catch {
    return false;
  }
};

/**
 * The folders for the agents' PATH (they may not exist yet: the download
 * fills them): `cmd` (git), `usr/bin` (sh and the coreutils), `bin` (bash).
 */
export const windowsToolDirs = (dataDir: string): string[] => {
  const root = windowsToolsRoot(dataDir);
  return [join(root, "cmd"), join(root, "usr", "bin"), join(root, "bin")];
};

const sha256Of = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** Runs a program hidden; resolves with its exit code (-1: couldn't start, -2: too slow). */
const runHidden = (
  program: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): Promise<number> =>
  new Promise((resolve) => {
    const child = spawn(program, args, {
      cwd,
      stdio: "ignore",
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve(-2);
    }, timeoutMs);
    const done = (code: number): void => {
      clearTimeout(timer);
      resolve(code);
    };
    child.once("error", () => done(-1));
    child.once("close", (code) => done(code ?? -1));
  });

export interface InstallToolsOptions {
  arch?: string;
  /** Unpacks `archive` into `target` (default: the 7-Zip self-extractor). */
  extract?: (archive: string, target: string) => Promise<number>;
  fetch?: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
  /** PortableGit's first-start setup (default: its post-install.bat). */
  postInstall?: (root: string) => Promise<void>;
  timeoutMs?: number;
}

/** PortableGit is a 7-Zip self-extractor: `-y` (no questions), `-o<dir>`. */
const sevenZipExtract = (archive: string, target: string): Promise<number> =>
  runHidden(
    archive,
    ["-y", `-o${target}`],
    dirname(archive),
    INSTALL_TIMEOUT_MS
  );

/**
 * PortableGit's own first-start step (what git-bash.exe runs once): sets
 * up /dev, /etc and the like. Best effort: sh and git work without it.
 */
const runPostInstall = async (root: string): Promise<void> => {
  const script = join(root, "post-install.bat");
  if (!existsSync(script)) {
    return;
  }
  await runHidden(
    process.env.COMSPEC ?? "cmd.exe",
    ["/d", "/c", script],
    root,
    POST_INSTALL_TIMEOUT_MS
  );
};

/**
 * Downloads and unpacks the pinned tools into `<dataDir>/tools/posix`.
 * Resolves with why it failed, in words for the person (undefined: ready);
 * never rejects.
 */
export const installWindowsTools = async (
  dataDir: string,
  log: (message: string) => void,
  options: InstallToolsOptions = {}
): Promise<string | undefined> => {
  if (windowsToolsInstalled(dataDir)) {
    return;
  }
  const arch = options.arch ?? process.arch;
  const build =
    arch === "arm64" ? WINDOWS_TOOLS.builds.arm64 : WINDOWS_TOOLS.builds.x64;
  const timeoutMs = options.timeoutMs ?? INSTALL_TIMEOUT_MS;
  const toolsDir = join(dataDir, "tools");
  mkdirSync(toolsDir, { recursive: true });
  const url = windowsToolsUrl(build.file);
  log(
    `tools: setting up Handoff's Windows tools (sh, bash, git): downloading ${build.file}`
  );
  let bytes: Uint8Array;
  try {
    const response = await (options.fetch ?? fetch)(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      log(`tools: Windows tools download failed (HTTP ${response.status})`);
      return `the download from github.com failed (HTTP ${response.status}).`;
    }
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    log(`tools: Windows tools download failed: ${String(error)}`);
    return "it couldn't be downloaded from github.com (check the internet connection or proxy).";
  }
  if (sha256Of(bytes) !== build.sha256) {
    log("tools: the Windows tools download didn't match its checksum");
    return "the download was damaged (its checksum didn't match).";
  }
  const archive = join(toolsDir, build.file);
  const root = windowsToolsRoot(dataDir);
  const partial = `${root}.partial`;
  try {
    writeFileSync(archive, bytes);
    rmSync(partial, { recursive: true, force: true });
    const code = await (options.extract ?? sevenZipExtract)(archive, partial);
    if (code !== 0 || !existsSync(join(partial, "usr", "bin", "sh.exe"))) {
      log(`tools: unpacking the Windows tools failed (exit ${code})`);
      return `unpacking it failed (exit ${code}).`;
    }
    rmSync(root, { recursive: true, force: true });
    renameSync(partial, root);
    await (options.postInstall ?? runPostInstall)(root);
    writeFileSync(
      markerOf(dataDir),
      JSON.stringify({ version: WINDOWS_TOOLS.version })
    );
  } catch (error) {
    log(`tools: installing the Windows tools failed: ${String(error)}`);
    return `installing it failed (${String(error)}).`;
  } finally {
    rmSync(archive, { force: true });
    rmSync(partial, { recursive: true, force: true });
  }
  log(
    `tools: Windows tools ready (PortableGit ${WINDOWS_TOOLS.version}, ${root})`
  );
};

/**
 * One install at a time; after a failure the next call tries again (a run
 * started once the computer is back online succeeds).
 */
export const windowsToolsInstaller = (
  dataDir: string,
  log: (message: string) => void,
  options: InstallToolsOptions = {}
): (() => Promise<string | undefined>) => {
  let pending: Promise<string | undefined> | undefined;
  return () => {
    if (!pending) {
      pending = installWindowsTools(dataDir, log, options).then((failure) => {
        if (failure) {
          pending = undefined;
        }
        return failure;
      });
    }
    return pending;
  };
};

/** The run's failure text when Handoff couldn't set its Windows tools up. */
export const windowsToolsFailure = (program: string, failure: string): string =>
  `Couldn't start \`${program}\`: Handoff sets up its own command-line tools for agents on Windows the first time it starts, and that didn't work: ${failure} Nothing needs installing by hand; Handoff tries again on the next run.`;
