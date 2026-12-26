/**
 * Command-line plumbing for host processes that must not depend on POSIX
 * tools being on PATH (Windows):
 * - `env -u NAME ... NAME=value ... program args` (the runtime's clean-env
 *   prefix) is applied in-process instead of running `env`.
 * - npm's `.cmd` shims (`claude.cmd`, `copilot.cmd`, ...) are run through
 *   the script they wrap: cmd.exe can't carry arguments with newlines or
 *   quotes (a prompt), so going through it mangles them.
 */
import { win32 } from "node:path";

const ENV_ASSIGNMENT = /^(?<name>[A-Za-z_][A-Za-z0-9_]*)=(?<value>.*)$/su;

export interface EnvPrefix {
  /** The command after the prefix. */
  cmd: string[];
  set: Record<string, string>;
  unset: string[];
}

/**
 * Splits a leading `env [-u NAME]... [NAME=value]...` off a command.
 * Undefined when `cmd` doesn't start with `env` or uses other `env` flags.
 */
export const parseEnvPrefix = (cmd: string[]): EnvPrefix | undefined => {
  if (cmd[0] !== "env") {
    return;
  }
  const unset: string[] = [];
  const set: Record<string, string> = {};
  let index = 1;
  while (index < cmd.length) {
    const part = cmd[index] ?? "";
    if (part === "-u") {
      const name = cmd[index + 1];
      if (name === undefined) {
        return;
      }
      unset.push(name);
      index += 2;
      continue;
    }
    if (part === "--") {
      index += 1;
      break;
    }
    if (part.startsWith("-")) {
      return;
    }
    const assignment = ENV_ASSIGNMENT.exec(part)?.groups;
    if (!assignment) {
      break;
    }
    set[assignment.name ?? ""] = assignment.value ?? "";
    index += 1;
  }
  const rest = cmd.slice(index);
  return rest.length === 0 ? undefined : { cmd: rest, set, unset };
};

/** Applies an `env` prefix to an environment (names compared like Windows does when `caseInsensitive`). */
export const applyEnvPrefix = (
  env: Record<string, string>,
  prefix: EnvPrefix,
  caseInsensitive: boolean
): Record<string, string> => {
  const drop = new Set(
    prefix.unset.map((name) => (caseInsensitive ? name.toUpperCase() : name))
  );
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (!drop.has(caseInsensitive ? name.toUpperCase() : name)) {
      out[name] = value;
    }
  }
  return { ...out, ...prefix.set };
};

/** The wrapped script in an npm/Bun `.cmd` shim: `"%dp0%\node_modules\...\cli.js" %*`. */
const SHIM_TARGET = /"%~?dp0%?\\?(?<target>[^"%]+)"\s+%\*/iu;
const SCRIPT_EXTENSION = /\.(?:c|m)?js$/iu;
const EXE_EXTENSION = /\.exe$/iu;

export interface ShimTarget {
  /** Absolute path of what the shim runs. */
  path: string;
  /** A JavaScript entry point (runs with node, or Bun). */
  script: boolean;
}

/** What an npm-style `.cmd` shim at `shimPath` runs, if recognizable. */
export const parseCmdShim = (
  shimPath: string,
  text: string
): ShimTarget | undefined => {
  const target = SHIM_TARGET.exec(text)?.groups?.target;
  if (!target) {
    return;
  }
  const path = win32.isAbsolute(target)
    ? target
    : win32.join(win32.dirname(shimPath), target);
  if (SCRIPT_EXTENSION.test(path)) {
    return { path, script: true };
  }
  return EXE_EXTENSION.test(path) ? { path, script: false } : undefined;
};

// cmd.exe quoting (as cross-spawn does it), for `.cmd` files that aren't
// recognizable shims. Newlines can't be passed through cmd.exe at all.
const CMD_META = /(?<meta>[()\][%!^"`<>&|;, *?])/gu;

/** One argument as Windows programs parse it (MSVC rules), quoted. */
const quoteWindowsArg = (arg: string): string => {
  let out = "";
  let backslashes = 0;
  for (const char of arg) {
    if (char === "\\") {
      backslashes += 1;
      continue;
    }
    // Backslashes before a quote are doubled, and the quote escaped.
    const run = "\\".repeat(char === '"' ? backslashes * 2 + 1 : backslashes);
    out += `${run}${char}`;
    backslashes = 0;
  }
  // Before the closing quote: doubled.
  return `"${out}${"\\".repeat(backslashes * 2)}"`;
};

export const quoteCmdArg = (arg: string): string =>
  quoteWindowsArg(arg).replace(CMD_META, "^$<meta>");

/** `cmd.exe /d /s /c "<script> <args>"`, verbatim (no Node re-quoting). */
export const cmdLine = (script: string, args: string[]): string =>
  `"${[script.replace(CMD_META, "^$<meta>"), ...args.map(quoteCmdArg)].join(" ")}"`;
