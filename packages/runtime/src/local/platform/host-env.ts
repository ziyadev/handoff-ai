/**
 * The environment and command lookup for processes the local runtime runs on
 * the host. Only an allowlist of the user's environment is passed through
 * (locale, proxy and certificate settings, Windows system paths), never their
 * credentials: runs get exactly the credentials the runtime injects.
 */
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

const IS_WINDOWS = process.platform === "win32";

const PASSTHROUGH = [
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
export const toShellPath = (path: string): string => {
  if (!IS_WINDOWS) {
    return path;
  }
  const drive = WINDOWS_DRIVE.exec(path)?.groups?.drive;
  const rest = path.replaceAll("\\", "/");
  return drive ? `/${drive.toLowerCase()}${rest.slice(2)}` : rest;
};

export interface HostEnvInput {
  extra: Record<string, string>;
  home: string;
  pathAfter: string[];
  pathBefore: string[];
  tmp: string;
}

const hostPath = (): string => process.env.PATH ?? process.env.Path ?? "";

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
    HOME: input.home,
    USERPROFILE: input.home,
    TMPDIR: input.tmp,
    TEMP: input.tmp,
    TMP: input.tmp,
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

const WINDOWS_EXTENSIONS = [".exe", ".cmd", ".bat", ""];

/** Absolute path of `program` on `path` (unchanged if not found). */
export const resolveCommand = (program: string, path: string): string => {
  if (isAbsolute(program) || program.includes("/")) {
    return program;
  }
  const extensions = IS_WINDOWS ? WINDOWS_EXTENSIONS : [""];
  for (const dir of path.split(delimiter)) {
    if (!dir) {
      continue;
    }
    for (const extension of extensions) {
      const candidate = join(dir, `${program}${extension}`);
      if (isExecutable(candidate)) {
        return candidate;
      }
    }
  }
  return program;
};
