/**
 * The environment and command lookup for processes the local runtime runs on
 * the host. Only an allowlist of the user's environment is passed through
 * (locale, proxy and certificate settings, Windows system paths), never their
 * credentials: runs get exactly the credentials the runtime injects.
 */
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, posix, win32 } from "node:path";

/** The user's variables every host process keeps (no credentials). */
export const PASSTHROUGH = [
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "USER",
  "LOGNAME",
  "SHELL",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "REQUESTS_CA_BUNDLE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  // Windows: programs break without these.
  "SystemRoot",
  "SYSTEMROOT",
  "windir",
  "COMSPEC",
  "PATHEXT",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "LOCALAPPDATA",
  "APPDATA",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
] as const;

const WINDOWS_DRIVE = /^(?<drive>[A-Za-z]):[\\/]/u;

/** A host path as bash sees it (`C:\x` -> `/c/x` on Windows). */
export const toShellPath = (
  path: string,
  platform: NodeJS.Platform = process.platform
): string => {
  if (platform !== "win32") {
    return path;
  }
  const drive = WINDOWS_DRIVE.exec(path)?.groups?.drive;
  const rest = path.replaceAll("\\", "/");
  return drive ? `/${drive.toLowerCase()}${rest.slice(2)}` : rest;
};

export interface HostEnvInput {
  /**
   * The app's shared cache folder (in its data folder): package managers'
   * and browsers' downloads go there, kept across runs, never in the
   * user's own caches.
   */
  cache?: string;
  extra: Record<string, string>;
  home: string;
  pathAfter: string[];
  pathBefore: string[];
  tmp: string;
}

const hostPath = (): string => process.env.PATH ?? process.env.Path ?? "";

/**
 * Where tools write when told nothing else, pointed into the app's folder:
 * the run's home (HOME, USERPROFILE and, on Windows, AppData) and temp
 * folder are its sandbox; caches are shared in `cache`. A folder the person
 * attached is the run's work folder and is used where it is.
 */
export const confinedEnv = (input: {
  cache?: string;
  home: string;
  platform?: NodeJS.Platform;
  tmp: string;
}): Record<string, string> => {
  const paths =
    (input.platform ?? process.platform) === "win32" ? win32 : posix;
  const { cache, home, tmp } = input;
  return {
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
    // Windows: per-user app data (npm's prefix and cache, pip, uv, ...).
    APPDATA: paths.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: paths.join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: paths.join(home, ".config"),
    XDG_DATA_HOME: paths.join(home, ".local", "share"),
    XDG_STATE_HOME: paths.join(home, ".local", "state"),
    // `npm install -g` lands in the run's home, never the user's global npm.
    npm_config_prefix: paths.join(home, ".npm-global"),
    ...(cache
      ? {
          XDG_CACHE_HOME: cache,
          npm_config_cache: paths.join(cache, "npm"),
          BUN_INSTALL_CACHE_DIR: paths.join(cache, "bun"),
          PIP_CACHE_DIR: paths.join(cache, "pip"),
          UV_CACHE_DIR: paths.join(cache, "uv"),
          PLAYWRIGHT_BROWSERS_PATH: paths.join(cache, "ms-playwright"),
        }
      : { XDG_CACHE_HOME: paths.join(home, ".cache") }),
  };
};

export const hostEnv = (input: HostEnvInput): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const name of PASSTHROUGH) {
    const value = process.env[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  const path = [...input.pathBefore, hostPath(), ...input.pathAfter]
    .filter(Boolean)
    .join(delimiter);
  return {
    ...env,
    ...confinedEnv({
      home: input.home,
      tmp: input.tmp,
      ...(input.cache ? { cache: input.cache } : {}),
    }),
    TERM: "xterm-256color",
    ...input.extra,
    PATH: input.extra.PATH ? `${input.extra.PATH}${delimiter}${path}` : path,
  };
};

const isExecutable = (file: string): boolean => {
  try {
    if (!statSync(file).isFile()) {
      return false;
    }
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * What Windows can start without a shell (CreateProcess, or cmd.exe for a
 * script), in PATHEXT's order. Never an extensionless file: Handoff's own
 * `#!/bin/sh` shims (`node`, `zstd`) sit on PATH for Git Bash, and resolving
 * `node` to one of them made every spawn of it fail ("isn't installed").
 */
const WINDOWS_EXTENSIONS = [".com", ".exe", ".bat", ".cmd"];
const WINDOWS_RUNNABLE = /\.(?:com|exe|bat|cmd)$/iu;

export interface ResolveOptions {
  /** Is `file` a program (default: an executable file on disk). */
  isProgram?: (file: string) => boolean;
  /** Default: this computer's. */
  platform?: NodeJS.Platform;
}

/** Absolute path of `program` on `path` (unchanged if not found). */
export const resolveCommand = (
  program: string,
  path: string,
  { isProgram = isExecutable, platform = process.platform }: ResolveOptions = {}
): string => {
  const windows = platform === "win32";
  const paths = windows ? win32 : posix;
  if (
    paths.isAbsolute(program) ||
    program.includes("/") ||
    (windows && program.includes("\\"))
  ) {
    return program;
  }
  // `git.exe` as given; `git` with each runnable extension.
  const extensions = windows
    ? [...(WINDOWS_RUNNABLE.test(program) ? [""] : []), ...WINDOWS_EXTENSIONS]
    : [""];
  for (const dir of path.split(paths.delimiter)) {
    if (!dir) {
      continue;
    }
    for (const extension of extensions) {
      const candidate = paths.join(dir, `${program}${extension}`);
      if (isProgram(candidate)) {
        return candidate;
      }
    }
  }
  return program;
};

/**
 * The program that runs `node ...` here: the computer's `node`, else the
 * runtime's own executable (the desktop app ships Bun, which runs Node
 * scripts and `-e`, so the user needn't install Node). Spawned directly,
 * never through a shim: Windows can't start a `#!/bin/sh` script.
 */
export const resolveNode = (
  path: string,
  options: ResolveOptions & { self?: string } = {}
): string => {
  const node = resolveCommand("node", path, options);
  return node === "node" ? (options.self ?? process.execPath) : node;
};
