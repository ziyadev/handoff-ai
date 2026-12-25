/**
 * The fake computer the desktop e2e tests run the host on: a home with a
 * Claude Code and Gemini CLI logins, the stand-in `claude` (and codex /
 * copilot) CLI from stub-claude.mjs, `gemini` / `agy` from stub-gemini.mjs, and helpers for git and plain folders.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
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
    // `agy` isn't installed at first: the e2e installs it on PATH, then
    // signs it in from Settings (google.ts).
    installGoogleStub(bin, "gemini");
  }
  const hostEnvironment = (): Record<string, string | undefined> => {
    const env: Record<string, string | undefined> = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      // No desktop session: the folder dialog can't open (and can't hang).
      // No one clicks a dialog here (Windows and macOS always have one).
      HANDOFF_FOLDER_DIALOG: "off",
      DISPLAY: "",
      WAYLAND_DISPLAY: "",
    };
    if (cliSource !== "pinned") {
      // Windows spells it `Path`: keep one key.
      const key = Object.keys(env).find(
        (name) => name.toUpperCase() === "PATH"
      );
      env[key ?? "PATH"] = [bin, env[key ?? "PATH"] ?? ""].join(delimiter);
    }
    return env;
  };
  return { bin, dataDir, home, hostEnvironment };
};
