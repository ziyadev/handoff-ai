/**
 * The fake computer the desktop e2e tests run the host on: a home with a
 * Claude Code and Gemini CLI logins, the stand-in `claude` (and codex /
 * copilot) CLI from stub-claude.mjs, `gemini` / `agy` from stub-gemini.mjs, and helpers for git and plain folders.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { PINNED_CLIS } from "../../../../packages/runtime/src/local/tools.ts";

const DAY_MS = 86_400_000;
const IS_WINDOWS = process.platform === "win32";
const STUB = join(import.meta.dir, "..", "stub-claude.mjs");
const GEMINI_STUB = join(import.meta.dir, "..", "stub-gemini.mjs");

/** One of Google's stand-in CLIs (stub-gemini.mjs) as `name` in `bin`. */
const installGoogleStub = (bin: string, name: "gemini" | "agy"): void => {
  mkdirSync(bin, { recursive: true });
  if (IS_WINDOWS) {
    copyFileSync(GEMINI_STUB, join(bin, `stub-${name}.mjs`));
    writeFileSync(join(bin, `${name}.cmd`), npmShim(`stub-${name}.mjs`));
  } else {
    copyFileSync(GEMINI_STUB, join(bin, name));
    chmodSync(join(bin, name), 0o755);
  }
};

/**
 * The Antigravity CLI stand-in `agy` in `dir`, signed in or not (its
 * sign-in shared with the Antigravity app lives in a marker next to it).
 */
export const installAgyStub = (dir: string, signedIn: boolean): void => {
  installGoogleStub(dir, "agy");
  if (signedIn) {
    writeFileSync(join(dir, "agy-signed-in"), "e2e@example.com\n");
  }
};

/**
 * Where the official Antigravity CLI installer puts `agy` on macOS and
 * Linux, off a desktop app's PATH: `~/.local/bin` (one of the places the
 * runtime looks on Windows too; the real host's %LOCALAPPDATA% is left
 * alone).
 */
export const agyInstallerDir = (home: string): string =>
  join(home, ".local", "bin");

/**
 * A stand-in for Google's Antigravity CLI installer (no network), run by
 * Settings > Install through HANDOFF_AGY_INSTALLER: it prints progress, fails
 * the first time (the install guide fallback shows), then puts the signed-out
 * `agy` stand-in where the real installer does.
 */
const writeAgyInstaller = (out: string, home: string): string => {
  const staging = join(out, "agy-release");
  installAgyStub(staging, false);
  const dest = agyInstallerDir(home);
  const failedOnce = join(out, "agy-installer-failed-once");
  if (IS_WINDOWS) {
    const script = join(out, "install-agy.ps1");
    writeFileSync(
      script,
      [
        'Write-Output "Downloading the Antigravity CLI (e2e)..."',
        `if (-not (Test-Path '${failedOnce}')) {`,
        "  Start-Sleep -Seconds 6",
        `  New-Item -ItemType File -Path '${failedOnce}' | Out-Null`,
        `  [Console]::Error.WriteLine("Error: couldn't reach the download server (e2e)")`,
        "  exit 1",
        "}",
        `New-Item -ItemType Directory -Force -Path '${dest}' | Out-Null`,
        `Copy-Item -Path '${staging}\\*' -Destination '${dest}' -Force`,
        `Write-Output "Installed agy to ${dest}"`,
        "",
      ].join("\r\n")
    );
    return script;
  }
  const script = join(out, "install-agy.sh");
  writeFileSync(
    script,
    [
      "#!/bin/sh",
      'echo "Downloading the Antigravity CLI (e2e)..."',
      `if [ ! -f '${failedOnce}' ]; then`,
      "  sleep 6",
      `  touch '${failedOnce}'`,
      `  echo "Error: couldn't reach the download server (e2e)" >&2`,
      "  exit 1",
      "fi",
      `mkdir -p '${dest}'`,
      `cp '${staging}/agy' '${dest}/agy'`,
      `echo "Installed agy to ${dest}"`,
      "",
    ].join("\n")
  );
  chmodSync(script, 0o755);
  return script;
};

/** Gemini CLI's Google login (`gemini` sign-in) in the fake home. */
const writeGeminiLogin = (home: string): void => {
  mkdirSync(join(home, ".gemini"), { recursive: true });
  writeFileSync(
    join(home, ".gemini", "oauth_creds.json"),
    JSON.stringify({
      access_token: "ya29.e2e-fake-access-token-not-real",
      refresh_token: "1//e2e-fake-refresh-token-not-real",
      token_type: "Bearer",
      expiry_date: Date.now() + DAY_MS,
    })
  );
  writeFileSync(
    join(home, ".gemini", "google_accounts.json"),
    JSON.stringify({ active: "e2e@example.com", old: [] })
  );
};

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** A git repository at `path` (branch main, one commit with a README). */
export const makeGitRepo = (path: string, readme: string): string => {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  writeFileSync(join(path, "README.md"), readme);
  git(path, "add", ".");
  git(
    path,
    "-c",
    "user.name=E2E",
    "-c",
    "user.email=e2e@example.com",
    "commit",
    "-qm",
    "init"
  );
  return path;
};

/** A plain folder (no git) at `path` with one file. */
export const makePlainFolder = (
  path: string,
  file: string,
  text: string
): string => {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, file), text);
  return path;
};

const NODE_FILES = IS_WINDOWS ? ["node.exe", "node.cmd"] : ["node"];
/** Kept even when `node` is in the same folder: the runtime needs them. */
const GIT_FILES = IS_WINDOWS ? ["git.exe", "sh.exe"] : ["git", "sh"];

/**
 * `path` without the folders that hold `node` (unless git is there too):
 * like most users' computers, which have no Node. The desktop app ships
 * Bun, and every run must still work (its MCP config is written with it).
 */
const withoutNode = (path: string): string => {
  const holds = (dir: string, files: string[]): boolean =>
    files.some((file) => existsSync(join(dir, file)));
  return path
    .split(delimiter)
    .filter((dir) => !dir || holds(dir, GIT_FILES) || !holds(dir, NODE_FILES))
    .join(delimiter);
};

/** Programs Git for Windows (or MSYS2, Cygwin) brings to a Windows PATH. */
const POSIX_FILES = [
  "git.exe",
  "sh.exe",
  "bash.exe",
  "true.exe",
  "env.exe",
  "mkdir.exe",
];
const SYSTEM_DIR = /[\\/]windows[\\/]system32[\\/]?$/iu;

/**
 * `E2E_NO_GIT=1` (Windows): `path` without any folder that holds Git or
 * POSIX tools, like a computer that never had Git for Windows (System32
 * stays: its `bash.exe` is WSL's launcher, which the runtime must skip).
 */
const withoutPosixTools = (path: string): string =>
  path
    .split(delimiter)
    .filter(
      (dir) =>
        !dir ||
        SYSTEM_DIR.test(dir) ||
        !POSIX_FILES.some((file) => existsSync(join(dir, file)))
    )
    .join(delimiter);

/** An npm global shim, as `npm install -g` writes it on Windows. */
const npmShim = (script: string): string =>
  [
    "@ECHO off",
    "GOTO start",
    ":find_dp0",
    "SET dp0=%~dp0",
    "EXIT /b",
    ":start",
    "SETLOCAL",
    "CALL :find_dp0",
    'SET "_prog=node"',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${script}" %*`,
    "",
  ].join("\r\n");

export interface FakeComputer {
  /** Where the stand-in CLIs (and stub-claude.log) are. */
  bin: string;
  dataDir: string;
  home: string;
  /** The host's environment: the fake home, and `bin` on PATH for "path". */
  hostEnvironment: () => Record<string, string | undefined>;
}

/**
 * Sets up the fake computer under `out`. Where the stand-in `claude` lives
 * (`cliSource`):
 * - "path": on the computer's PATH, like a CLI the user installed
 *   themselves, with nothing pre-installed in <dataDir>/tools. The runtime
 *   must use it (and install nothing: codex/copilot stand-ins are on PATH
 *   too). On Windows it's an npm-style `claude.cmd` shim.
 * - "pinned": the pinned CLIs count as installed in <dataDir>/tools and
 *   `claude` is a native claude.exe there (a real `claude` on PATH would
 *   win over it, as on a user's computer: run this one without one).
 */
export const makeFakeComputer = (
  out: string,
  cliSource: string
): FakeComputer => {
  const home = join(out, "home");
  const dataDir = join(out, "data");
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(
    join(home, ".claude", ".credentials.json"),
    JSON.stringify({
      claudeAiOauth: {
        accessToken: "sk-ant-oat01-e2e-fake-access-token-not-real",
        refreshToken: "sk-ant-ort01-e2e-fake-refresh",
        expiresAt: Date.now() + DAY_MS,
        scopes: ["user:inference"],
        subscriptionType: "max",
      },
    })
  );
  writeFileSync(
    join(home, ".claude.json"),
    JSON.stringify({ oauthAccount: { emailAddress: "e2e@example.com" } })
  );
  writeGeminiLogin(home);
  const bin =
    cliSource === "pinned"
      ? join(dataDir, "tools", "node_modules", ".bin")
      : join(out, "user-bin");
  mkdirSync(bin, { recursive: true });
  if (cliSource === "pinned") {
    writeFileSync(
      join(dataDir, "tools", "installed.json"),
      JSON.stringify(PINNED_CLIS)
    );
    if (IS_WINDOWS) {
      // Like the real install: a native claude.exe, not a .cmd wrapper.
      execFileSync(process.execPath, [
        "build",
        "--compile",
        STUB,
        "--outfile",
        join(bin, "claude.exe"),
      ]);
    } else {
      copyFileSync(STUB, join(bin, "claude"));
      chmodSync(join(bin, "claude"), 0o755);
    }
    installGoogleStub(bin, "gemini");
    // Antigravity is never pinned: here it is where its installer puts it,
    // off PATH, already signed in (as by the Antigravity app).
    installAgyStub(agyInstallerDir(home), true);
  } else {
    copyFileSync(STUB, join(bin, "stub-claude.mjs"));
    for (const name of ["claude", "codex", "copilot"]) {
      if (IS_WINDOWS) {
        writeFileSync(join(bin, `${name}.cmd`), npmShim("stub-claude.mjs"));
      } else {
        copyFileSync(STUB, join(bin, name));
        chmodSync(join(bin, name), 0o755);
      }
    }
    // `agy` isn't installed at first: Settings > Install runs the stand-in
    // installer (writeAgyInstaller), then signs it in (google.ts).
    installGoogleStub(bin, "gemini");
  }
  const agyInstaller = writeAgyInstaller(out, home);
  const hostEnvironment = (): Record<string, string | undefined> => {
    const env: Record<string, string | undefined> = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      HANDOFF_AGY_INSTALLER: agyInstaller,
      // No desktop session: the folder dialog can't open (and can't hang).
      // No one clicks a dialog here (Windows and macOS always have one).
      HANDOFF_FOLDER_DIALOG: "off",
      DISPLAY: "",
      WAYLAND_DISPLAY: "",
    };
    // Windows spells it `Path`: keep one key.
    const key =
      Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
    const noGit = IS_WINDOWS && process.env.E2E_NO_GIT === "1";
    const withTools = withoutNode(env[key] ?? "");
    const path = noGit ? withoutPosixTools(withTools) : withTools;
    env[key] = cliSource === "pinned" ? path : [bin, path].join(delimiter);
    return env;
  };
  return { bin, dataDir, home, hostEnvironment };
};
