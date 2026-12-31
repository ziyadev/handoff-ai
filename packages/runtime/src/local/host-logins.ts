/**
 * Agents' sign-ins on the desktop app (`HOST_LOGINS`), and the CLIs they run.
 *
 * One sign-in per AI account, made in Handoff (Settings > AI accounts) with
 * pi-ai's own OAuth and kept in Handoff's one store (`<dataDir>/llm/auth.json`,
 * llm-gateway.ts). The orchestrator's gateway and every agent run read that
 * same credential (`signedIn`):
 *
 * - Claude Code runs get the Claude access token as `CLAUDE_CODE_OAUTH_TOKEN`
 *   (renewed by pi-ai before a run when it would expire during one).
 * - GitHub Copilot runs get the GitHub token as `COPILOT_GITHUB_TOKEN`.
 * - Codex runs get a `CODEX_HOME` Handoff owns, with an `auth.json` written
 *   from the same sign-in before each turn (no refresh token: only pi-ai
 *   renews it, so two copies never race to rotate it).
 *
 * The logins of the CLIs on the computer (`~/.claude`, `~/.codex`, `gh`)
 * are read only once, by cli-login-import.ts, to carry an existing user
 * over (`detectClaude`, `detectCodex`, `detectCopilot` below).
 *
 * Google is the exception, because Google lets only its own apps sign in to
 * a Google AI plan: the Antigravity CLI (`agy`) and Gemini CLI keep their
 * own Google sign-in, started from the same Settings page (`agy login`,
 * Gemini CLI's ACP sign-in), and runs get its files:
 *
 * - Antigravity (`agy`): `agy login --status` (the login lives in the OS
 *   keyring, or in `~/.gemini/antigravity-cli/` where there is none). Runs
 *   get its marker and token files (ANTIGRAVITY_LOGIN_FILES) plus the
 *   keyring's session variables. The sign-in only counts when `agy login
 *   --status` also passes in such a run-like home: what Settings shows is
 *   what agents get.
 * - Gemini CLI: `~/.gemini/oauth_creds.json` (copied into the run's home for
 *   each turn and deleted after it), else a Gemini API key saved in Settings,
 *   `GEMINI_API_KEY`, or Vertex AI variables from the user's environment.
 *
 * Never logs a secret.
 */
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { ANTIGRAVITY_LOGIN_FILES } from "../mcp.ts";
import { isSignInPrompt, plainLines } from "../run-failure.ts";
import { checkGitHubToken } from "../token-probe.ts";
import type {
  Account,
  HarnessId,
  HostLoginStatus,
  HostLogins,
  HostRunCredential,
  RunHarnessId,
} from "../types.ts";
import type { CliLogin, CliLoginSpec } from "./google-cli-login.ts";
import {
  GEMINI_ACP_LOGIN,
  geminiAcpOutcome,
  startCliInstall,
  startCliLogin,
} from "./google-cli-login.ts";
import { antigravityCliDirs, hasAntigravityApp } from "./google-cli-paths.ts";
import type {
  CliResult,
  GoogleCliId,
  GoogleCliRunner,
  GoogleCliState,
} from "./google-cli-provider.ts";
import {
  parseAntigravityReply,
  parseGeminiReply,
} from "./google-cli-provider.ts";
import { PASSTHROUGH, resolveCommand } from "./platform/host-env.ts";
import type { Launch } from "./platform/pipe-exec.ts";
import { hostLaunch } from "./platform/pipe-exec.ts";

/**
 * A run (up to an hour) gets a token valid at least this long (pi-ai renews
 * it first): the CLI never renews a token it was handed.
 */
export const RUN_MIN_VALID_MS = 90 * 60 * 1000;
const COMMAND_TIMEOUT_MS = 20_000;
/** Spawned checks (`gh auth token`, `codex login status`) are cached this long. */
const COMMAND_CACHE_MS = 30_000;
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_TOKEN_SCAN_DEPTH = 6;

const SETUP_TOKEN = /^sk-ant-oat\d+-[A-Za-z0-9_-]{20,}$/u;
const COPILOT_TOKEN = /^(?:github_pat_|gho_|ghu_)[A-Za-z0-9_]{20,}$/u;
const CLASSIC_TOKEN = /^ghp_/u;
const WHITESPACE = /\s+/gu;

/** Credential variables the user's own CLI must not see during a refresh. */
const CREDENTIAL_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
];

export interface CommandResult {
  code: number;
  stdout: string;
}

export type RunHostCommand = (
  program: string,
  args: string[],
  options: {
    env: Record<string, string>;
    timeoutMs: number;
    /** A Windows cmd.exe command line, passed as is (`hostLaunch`). */
    verbatim?: boolean;
  }
) => Promise<CommandResult>;

export interface HostFiles {
  isProgram: (file: string) => boolean;
  read: (file: string) => string;
}

export interface HostLoginOptions {
  /**
   * The `CODEX_HOME` Codex runs get (Handoff's own; default: a folder in the
   * system temp directory). Its `auth.json` is written from the sign-in.
   */
  codexHome?: string;
  /** The user's environment (default `process.env`). */
  env?: Record<string, string | undefined>;
  /** Tests, a simulated computer: what is a program, a file's text. */
  files?: HostFiles;
  /** Looks up a GitHub account for a token (default: api.github.com). */
  githubAccount?: (token: string) => Promise<Account | undefined>;
  /** The user's home directory (default `os.homedir()`). */
  home?: string;
  log?: (message: string) => void;
  /** Directories after the user's PATH (fallback shims). */
  pathAfter?: string[];
  /** Directories before the user's PATH (the managed CLIs). */
  pathBefore?: string[];
  platform?: NodeJS.Platform;
  /** Runs a host command (tests replace it). */
  run?: RunHostCommand;
  /**
   * The one sign-in made in Handoff for a pi-ai provider (llm-gateway.ts
   * `signedIn`): fresh for at least `minValidMs`, undefined when none or
   * expired.
   */
  signedIn?: (
    providerId: string,
    minValidMs?: number
  ) => Promise<SignedInCredential | undefined>;
  /**
   * Whether the provider's sign-in expired and can't be renewed
   * (llm-gateway.ts `signInExpired`): "Sign in again", not "Sign in".
   */
  signInExpired?: (providerId: string) => Promise<boolean>;
  /** Spawns a Google CLI's sign-in and runs (tests replace it). */
  spawn?: CliLoginSpec["spawn"];
  /** An API key saved in Settings > AI accounts, per gateway provider. */
  storedApiKey?: (providerId: string) => string | undefined;
}

/** A pi-ai OAuth credential (`{ access, refresh, expires, ...extra }`). */
export interface SignedInCredential {
  access: string;
  expires: number;
  refresh: string;
  [key: string]: unknown;
}

/** The pi-ai provider each CLI's account signs in with. */
export const PROVIDER_OF_HARNESS = {
  "claude-code": "anthropic",
  codex: "openai-codex",
  "github-copilot": "github-copilot",
} as const satisfies Partial<Record<RunHarnessId, string>>;

type SignedInHarness = keyof typeof PROVIDER_OF_HARNESS;

const isSignedInHarness = (harnessId: string): harnessId is SignedInHarness =>
  harnessId in PROVIDER_OF_HARNESS;

export interface ClaudeHostLogin {
  accessToken: string;
  account?: Account;
  expiresAt?: number;
  /** Where the login was found (for messages; never a secret). */
  source: "env" | "file" | "keychain";
}

export interface CodexHostLogin {
  account?: Account;
  codexHome: string;
}

export interface CopilotHostLogin {
  token: string;
}

export interface GeminiHostLogin {
  account?: Account;
  env: Record<string, string>;
  files: { content: string; path: string }[];
  /** Google sign-in (`oauth_creds.json`) or an API key / Vertex AI. */
  method: "google" | "api_key";
  /** The key was saved in Settings (Handoff's own store). */
  saved?: boolean;
}

/** The gateway provider Gemini CLI's saved API key is stored under. */
export const GEMINI_KEY_PROVIDER = "google-gemini-cli";

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON: nothing usable.
  }
};

const readJsonFile = (path: string): unknown => {
  try {
    if (!existsSync(path)) {
      return;
    }
    const text = readFileSync(path, "utf8");
    return text.length > MAX_CONFIG_BYTES ? undefined : parseJson(text);
  } catch {
    // Unreadable: treated as missing.
  }
};

const stringEnv = (
  env: Record<string, string | undefined>
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
};

/** Spawns a host program, never through a shell (see `hostLaunch`). */
export const runHostCommand: RunHostCommand = (program, args, options) =>
  new Promise((resolve) => {
    let stdout = "";
    let settled = false;
    const finish = (code: number): void => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout });
      }
    };
    const child = spawn(program, args, {
      cwd: tmpdir(),
      env: options.env,
      stdio: ["ignore", "pipe", "ignore"],
      windowsVerbatimArguments: options.verbatim ?? false,
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      finish(-1);
    }, options.timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_CONFIG_BYTES) {
        stdout += chunk.toString("utf8");
      }
    });
    child.once("error", () => finish(-1));
    child.once("close", (code) => finish(code ?? -1));
  });

interface Context {
  env: Record<string, string | undefined>;
  files?: HostFiles;
  home: string;
  pathAfter: string[];
  pathBefore: string[];
  platform: NodeJS.Platform;
  run: RunHostCommand;
  spawn?: CliLoginSpec["spawn"];
  storedApiKey: (providerId: string) => string | undefined;
}

const contextOf = (options: HostLoginOptions): Context => ({
  env: options.env ?? process.env,
  home: options.home ?? homedir(),
  pathAfter: options.pathAfter ?? [],
  pathBefore: options.pathBefore ?? [],
  platform: options.platform ?? process.platform,
  run: options.run ?? runHostCommand,
  storedApiKey: options.storedApiKey ?? (() => undefined),
  ...(options.spawn ? { spawn: options.spawn } : {}),
  ...(options.files ? { files: options.files } : {}),
});

/**
 * The user's PATH with the managed CLIs first, then where Google's CLI
 * installers put `agy` (often not on a desktop app's PATH).
 */
const searchPath = (ctx: Context): string =>
  [
    ...ctx.pathBefore,
    ctx.env.PATH ?? ctx.env.Path ?? "",
    ...ctx.pathAfter,
    ...antigravityCliDirs(ctx),
  ]
    .filter(Boolean)
    .join((ctx.platform === "win32" ? win32 : posix).delimiter);

/** The CLI's absolute path, or undefined when it isn't installed. */
const findCli = (ctx: Context, program: string): string | undefined => {
  const resolved = resolveOn(ctx, program, searchPath(ctx));
  return resolved === program ? undefined : resolved;
};

/** `program`'s absolute path on `path`, on the user's computer. */
const resolveOn = (ctx: Context, program: string, path: string): string =>
  resolveCommand(program, path, {
    platform: ctx.platform,
    ...(ctx.files ? { isProgram: ctx.files.isProgram } : {}),
  });

/**
 * How to spawn the user's `program` (resolved) without a shell: a Windows
 * npm `.cmd` shim runs its script with node or the bundled Bun (`hostLaunch`).
 */
const launchOn = (
  ctx: Context,
  program: string,
  args: string[],
  env: Record<string, string>
): Launch =>
  hostLaunch(resolveOn(ctx, program, env.PATH), args, env, {
    platform: ctx.platform,
    ...(ctx.files ? { read: ctx.files.read } : {}),
  });

/**
 * The user's own environment for their own CLI: real HOME, their PATH with
 * the managed CLIs, without credential variables that would win over the
 * login on disk.
 */
const userEnv = (ctx: Context): Record<string, string> => {
  const env = stringEnv(ctx.env);
  for (const name of Object.keys(env)) {
    // Windows names it `Path`: one PATH variable only.
    if (CREDENTIAL_VARS.includes(name) || name.toUpperCase() === "PATH") {
      delete env[name];
    }
  }
  env.PATH = searchPath(ctx);
  env.HOME = ctx.home;
  if (ctx.platform === "win32" && !("USERPROFILE" in env)) {
    env.USERPROFILE = ctx.home;
  }
  return env;
};

const runUserCommand = async (
  ctx: Context,
  program: string,
  args: string[],
  timeoutMs = COMMAND_TIMEOUT_MS
): Promise<CommandResult> => {
  const env = userEnv(ctx);
  const launch = launchOn(ctx, program, args, env);
  return await ctx.run(launch.program, launch.args, {
    env,
    timeoutMs,
    verbatim: launch.verbatim,
  });
};

// ---- Claude Code ----------------------------------------------------------------

/** Claude's config dir: `$CLAUDE_CONFIG_DIR`, else `~/.claude`. */
const claudeConfigDir = (ctx: Context): string =>
  ctx.env.CLAUDE_CONFIG_DIR ?? join(ctx.home, ".claude");

/** `{ claudeAiOauth: { accessToken, expiresAt, subscriptionType } }`. */
export const parseClaudeCredentials = (
  value: unknown
): { accessToken: string; expiresAt?: number; plan?: string } | undefined => {
  const json = typeof value === "string" ? parseJson(value) : value;
  const oauth = isRecord(json) ? json.claudeAiOauth : undefined;
  if (!isRecord(oauth)) {
    return;
  }
  const accessToken = asString(oauth.accessToken);
  if (!accessToken) {
    return;
  }
  const plan = asString(oauth.subscriptionType);
  return {
    accessToken,
    ...(typeof oauth.expiresAt === "number" && Number.isFinite(oauth.expiresAt)
      ? { expiresAt: oauth.expiresAt }
      : {}),
    ...(plan ? { plan } : {}),
  };
};

/** The account email Claude Code keeps in `.claude.json`. */
const claudeEmail = (ctx: Context): string | undefined => {
  const candidates = ctx.env.CLAUDE_CONFIG_DIR
    ? [join(ctx.env.CLAUDE_CONFIG_DIR, ".claude.json")]
    : [];
  candidates.push(
    join(ctx.home, ".claude.json"),
    join(ctx.home, ".claude", ".claude.json")
  );
  for (const path of candidates) {
    const json = readJsonFile(path);
    const account = isRecord(json) ? json.oauthAccount : undefined;
    const email = isRecord(account) ? asString(account.emailAddress) : "";
    if (email) {
      return email;
    }
  }
};

const keychainItem = async (
  ctx: Context,
  account: string | undefined
): Promise<string | undefined> => {
  const args = [
    "find-generic-password",
    ...(account ? ["-a", account] : []),
    "-s",
    "Claude Code-credentials",
    "-w",
  ];
  const result = await ctx.run("/usr/bin/security", args, {
    env: stringEnv(ctx.env),
    timeoutMs: COMMAND_TIMEOUT_MS,
  });
  const text = result.stdout.trim();
  return result.code === 0 && text ? text : undefined;
};

/** macOS: the keychain item Claude Code keeps its login in. */
const keychainCredentials = async (
  ctx: Context
): Promise<string | undefined> => {
  if (ctx.platform !== "darwin") {
    return;
  }
  const own = ctx.env.USER ? await keychainItem(ctx, ctx.env.USER) : undefined;
  return own ?? (await keychainItem(ctx, undefined));
};

const accountOf = (email?: string, plan?: string): Account | undefined =>
  email || plan
    ? { ...(email ? { email } : {}), ...(plan ? { plan } : {}) }
    : undefined;

/** The Claude Code login on this computer, if there is one. */
const claudeLogin = async (
  ctx: Context
): Promise<ClaudeHostLogin | undefined> => {
  const email = claudeEmail(ctx);
  const envToken = ctx.env.CLAUDE_CODE_OAUTH_TOKEN?.replace(WHITESPACE, "");
  if (envToken && SETUP_TOKEN.test(envToken)) {
    const account = accountOf(email);
    return {
      accessToken: envToken,
      source: "env",
      ...(account ? { account } : {}),
    };
  }
  const fromFile = parseClaudeCredentials(
    readJsonFile(join(claudeConfigDir(ctx), ".credentials.json"))
  );
  const fromKeychain = fromFile
    ? undefined
    : parseClaudeCredentials(await keychainCredentials(ctx));
  const found = fromFile ?? fromKeychain;
  if (!found) {
    return;
  }
  const account = accountOf(email, found.plan);
  return {
    accessToken: found.accessToken,
    source: fromFile ? "file" : "keychain",
    ...(found.expiresAt === undefined ? {} : { expiresAt: found.expiresAt }),
    ...(account ? { account } : {}),
  };
};

// ---- Codex ----------------------------------------------------------------------

/** Codex's home: `$CODEX_HOME`, else `~/.codex`. */
const codexHomeDir = (ctx: Context): string =>
  ctx.env.CODEX_HOME ?? join(ctx.home, ".codex");

const BASE64_DASH = /-/gu;
const BASE64_UNDERSCORE = /_/gu;

/** The claims of a JWT (no signature check: display only). */
const jwtClaims = (token: string | undefined): Json | undefined => {
  const payload = token?.split(".")[1];
  if (!payload) {
    return;
  }
  try {
    const base64 = payload
      .replace(BASE64_DASH, "+")
      .replace(BASE64_UNDERSCORE, "/");
    const json = parseJson(Buffer.from(base64, "base64").toString("utf8"));
    return isRecord(json) ? json : undefined;
  } catch {
    // Not a JWT: no claims.
  }
};

/**
 * Whether a Codex `auth.json` holds a login (ChatGPT tokens or an API key)
 * and the account it names (email and plan from the ChatGPT id token).
 */
export const parseCodexAuth = (
  value: unknown
): { account?: Account } | undefined => {
  if (!isRecord(value)) {
    return;
  }
  const tokens = isRecord(value.tokens) ? value.tokens : undefined;
  const hasTokens = Boolean(
    asString(tokens?.access_token) ?? asString(tokens?.refresh_token)
  );
  const apiKey = asString(value.OPENAI_API_KEY);
  if (!(hasTokens || apiKey)) {
    return;
  }
  const claims = jwtClaims(asString(tokens?.id_token));
  const auth = claims?.["https://api.openai.com/auth"];
  const plan = isRecord(auth) ? asString(auth.chatgpt_plan_type) : undefined;
  const account = accountOf(asString(claims?.email), plan);
  return account ? { account } : {};
};

/** The Codex login on this computer, if there is one. */
const codexLogin = async (
  ctx: Context,
  cache?: CommandCache
): Promise<CodexHostLogin | undefined> => {
  const codexHome = codexHomeDir(ctx);
  const parsed = parseCodexAuth(readJsonFile(join(codexHome, "auth.json")));
  if (parsed) {
    return {
      codexHome,
      ...(parsed.account ? { account: parsed.account } : {}),
    };
  }
  if (!existsSync(codexHome)) {
    return;
  }
  // No auth.json: the login may be in the OS keyring (`codex login status`).
  const loggedIn = await cached(cache, "codex-status", async () => {
    const result = await runUserCommand(ctx, "codex", ["login", "status"]);
    return result.code === 0 ? "yes" : "";
  });
  return loggedIn ? { codexHome } : undefined;
};

// ---- GitHub Copilot ----------------------------------------------------------------

/** The first Copilot-capable token anywhere in Copilot CLI's config. */
const findToken = (value: unknown, depth = 0): string | undefined => {
  if (typeof value === "string") {
    return COPILOT_TOKEN.test(value) ? value : undefined;
  }
  if (depth > MAX_TOKEN_SCAN_DEPTH) {
    return;
  }
  let children: unknown[] = [];
  if (Array.isArray(value)) {
    children = value;
  } else if (isRecord(value)) {
    children = Object.values(value);
  }
  for (const child of children) {
    const token = findToken(child, depth + 1);
    if (token) {
      return token;
    }
  }
};

const copilotConfigLogin = (ctx: Context): string | undefined => {
  const dir = ctx.env.XDG_CONFIG_HOME
    ? join(ctx.env.XDG_CONFIG_HOME, ".copilot")
    : join(ctx.home, ".copilot");
  return findToken(readJsonFile(join(dir, "config.json")));
};

const usableCopilotToken = (raw: string | undefined): string | undefined => {
  const token = raw?.replace(WHITESPACE, "");
  // Classic PATs don't work with Copilot CLI.
  return token && !CLASSIC_TOKEN.test(token) ? token : undefined;
};

/** The GitHub login Copilot CLI can run on, if there is one. */
const copilotLogin = async (
  ctx: Context,
  cache?: CommandCache
): Promise<CopilotHostLogin | undefined> => {
  for (const name of ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"]) {
    const token = usableCopilotToken(ctx.env[name]);
    if (token) {
      return { token };
    }
  }
  const fromGh = await cached(cache, "gh-token", async () => {
    const result = await runUserCommand(ctx, "gh", ["auth", "token"]);
    return result.code === 0 ? (usableCopilotToken(result.stdout) ?? "") : "";
  });
  if (fromGh) {
    return { token: fromGh };
  }
  const fromConfig = copilotConfigLogin(ctx);
  return fromConfig ? { token: fromConfig } : undefined;
};

// ---- Google: Antigravity CLI and Gemini CLI ------------------------------------

/** Gemini CLI's home: `$GEMINI_CLI_HOME`, else the home directory. */
const geminiHomeDir = (ctx: Context): string =>
  join(ctx.env.GEMINI_CLI_HOME ?? ctx.home, ".gemini");

/** The signed-in Google account both CLIs note in `google_accounts.json`. */
const googleAccount = (ctx: Context): Account | undefined => {
  const accounts = readJsonFile(
    join(geminiHomeDir(ctx), "google_accounts.json")
  );
  return accountOf(isRecord(accounts) ? asString(accounts.active) : undefined);
};

/** Keyring session variables `agy` needs (Linux Secret Service over D-Bus). */
const KEYRING_VARS = ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"];

/** Gemini CLI's Vertex AI / API-key variables, passed through when set. */
const GEMINI_KEY_VARS = [
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GOOGLE_API_KEY",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_LOCATION",
  "GOOGLE_APPLICATION_CREDENTIALS",
];

const pickEnv = (
  ctx: Context,
  names: readonly string[]
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const name of names) {
    const value = ctx.env[name];
    if (value) {
      out[name] = value;
    }
  }
  return out;
};

export interface AntigravityHostLogin {
  account?: Account;
}

const AGY_STATUS = "agy-status";
const AGY_RUN_STATUS = "agy-run-status";

/** Variables `agy` reads for its sign-in (keyring, ADC, an API key). */
const ANTIGRAVITY_VARS = [
  ...KEYRING_VARS,
  "AGY_ADC_AUTH",
  "AGY_CLI_FORCE_FILE_TOKEN_STORAGE",
  "GOOGLE_CLOUD_QUOTA_PROJECT",
  "GOOGLE_CLOUD_LOCATION",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GEMINI_API_KEY",
  "GOOGLE_GEMINI_BASE_URL",
];

const MAX_LOGIN_FILE_BYTES = 256 * 1024;

const readSmallFile = (path: string): string | undefined => {
  try {
    if (!existsSync(path)) {
      return;
    }
    const text = readFileSync(path, "utf8");
    return text.length > MAX_LOGIN_FILE_BYTES ? undefined : text;
  } catch {
    // Unreadable: treated as missing.
  }
};

/** `agy`'s login files from `geminiDir`, as run files (`.gemini/...`). */
export const antigravityRunFiles = (
  geminiDir: string
): { content: string; path: string }[] =>
  ANTIGRAVITY_LOGIN_FILES.flatMap((relative) => {
    const content = readSmallFile(join(geminiDir, ...relative.split("/")));
    return content === undefined
      ? []
      : [{ path: `.gemini/${relative}`, content }];
  });

/** What an Antigravity run gets: `agy`'s login files and variables. */
const antigravityRunCredential = (ctx: Context): HostRunCredential => ({
  token: "",
  env: pickEnv(ctx, ANTIGRAVITY_VARS),
  // `agy` reads `$HOME/.gemini` (not Gemini CLI's `GEMINI_CLI_HOME`).
  files: antigravityRunFiles(join(ctx.home, ".gemini")),
});

/**
 * The environment of a process in a run-like home: what a run's CLI gets
 * (host-env.ts's passthrough, its own HOME, the credential's variables),
 * never the user's real home.
 */
export const runLikeEnv = (
  ctx: { env: Record<string, string | undefined>; path: string },
  home: string,
  extra: Record<string, string>
): Record<string, string> => ({
  ...stringEnv(
    Object.fromEntries(PASSTHROUGH.map((name) => [name, ctx.env[name]]))
  ),
  HOME: home,
  USERPROFILE: home,
  TMPDIR: home,
  TEMP: home,
  TMP: home,
  PATH: ctx.path,
  ...extra,
});

/** Writes run files into a run-like home (mode 600). */
const writeRunFiles = (
  home: string,
  files: readonly { content: string; path: string }[]
): void => {
  for (const file of files) {
    const target = join(home, ...file.path.split("/"));
    mkdirSync(join(target, ".."), { recursive: true, mode: 0o700 });
    writeFileSync(target, file.content, { mode: 0o600 });
  }
};

/**
 * `agy login --status` the way an agent run sees it: in a fresh home with
 * only the run's files and variables. This is what decides whether agents
 * can use the sign-in, not the user's own terminal.
 */
const agyRunSignedIn = async (ctx: Context): Promise<boolean> => {
  if (!findCli(ctx, "agy")) {
    return false;
  }
  const home = mkdtempSync(join(tmpdir(), "handoff-agy-"));
  try {
    const credential = antigravityRunCredential(ctx);
    writeRunFiles(home, credential.files ?? []);
    const env = runLikeEnv(
      { env: ctx.env, path: searchPath(ctx) },
      home,
      credential.env
    );
    const launch = launchOn(ctx, "agy", ["login", "--status"], env);
    const result = await ctx.run(launch.program, launch.args, {
      env,
      timeoutMs: COMMAND_TIMEOUT_MS,
      verbatim: launch.verbatim,
    });
    return result.code === 0;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};

/** `agy login --status`: exits 0 when signed in. */
const agySignedIn = async (ctx: Context): Promise<boolean> => {
  if (!findCli(ctx, "agy")) {
    return false;
  }
  const result = await runUserCommand(ctx, "agy", ["login", "--status"]);
  return result.code === 0;
};

/**
 * The Antigravity CLI login on this computer (`agy login --status`). Only a
 * signed-in answer is cached: a sign-in in the app or a terminal shows at
 * once.
 */
const antigravitySignIn = async (
  ctx: Context,
  cache?: CommandCache
): Promise<{ agentReady: boolean; signedIn: boolean }> => {
  const signedIn = await cached(
    cache,
    AGY_STATUS,
    async () => ((await agySignedIn(ctx)) ? "yes" : ""),
    false
  );
  if (!signedIn) {
    return { signedIn: false, agentReady: false };
  }
  const agentReady = await cached(
    cache,
    AGY_RUN_STATUS,
    async () => ((await agyRunSignedIn(ctx)) ? "yes" : ""),
    false
  );
  return { signedIn: true, agentReady: Boolean(agentReady) };
};

/**
 * The Antigravity login agents can run on: signed in on this computer AND
 * visible from a run's own home (see `agyRunSignedIn`).
 */
const antigravityLogin = async (
  ctx: Context,
  cache?: CommandCache
): Promise<AntigravityHostLogin | undefined> => {
  const { agentReady } = await antigravitySignIn(ctx, cache);
  if (!agentReady) {
    return;
  }
  const account = googleAccount(ctx);
  return account ? { account } : {};
};

/** `oauth_creds.json` with a refresh token: the CLI can renew it itself. */
export const parseGeminiOauth = (value: unknown): string | undefined =>
  isRecord(value) &&
  (asString(value.refresh_token) ?? asString(value.access_token))
    ? JSON.stringify(value)
    : undefined;

/** Which login Gemini CLI's own settings picked, if any. */
const geminiSelectedAuth = (ctx: Context): string | undefined => {
  const settings = readJsonFile(join(geminiHomeDir(ctx), "settings.json"));
  const security = isRecord(settings) ? settings.security : undefined;
  const auth = isRecord(security) ? security.auth : undefined;
  return isRecord(auth) ? asString(auth.selectedType) : undefined;
};

/**
 * The login Gemini CLI can run on, if there is one: a key saved in Settings
 * first (the user picked it in Handoff), then the CLI's own setup.
 */
const geminiLogin = (ctx: Context): GeminiHostLogin | undefined => {
  const savedKey = ctx.storedApiKey(GEMINI_KEY_PROVIDER)?.trim();
  if (savedKey) {
    return {
      env: { GEMINI_API_KEY: savedKey },
      files: [],
      method: "api_key",
      saved: true,
    };
  }
  const selected = geminiSelectedAuth(ctx);
  const apiKey = ctx.env.GEMINI_API_KEY?.trim();
  const vertex = ctx.env.GOOGLE_GENAI_USE_VERTEXAI === "true";
  const keyLogin = (): GeminiHostLogin | undefined => {
    if (apiKey) {
      return {
        env: { GEMINI_API_KEY: apiKey },
        files: [],
        method: "api_key",
      };
    }
    if (vertex) {
      return {
        env: pickEnv(ctx, GEMINI_KEY_VARS),
        files: [],
        method: "api_key",
      };
    }
  };
  if (selected === "gemini-api-key" || selected === "vertex-ai") {
    const login = keyLogin();
    if (login) {
      return login;
    }
  }
  const oauth = parseGeminiOauth(
    readJsonFile(join(geminiHomeDir(ctx), "oauth_creds.json"))
  );
  if (oauth) {
    const account = googleAccount(ctx);
    return {
      // Code Assist Standard / Enterprise names its Cloud project here.
      env: {
        GOOGLE_GENAI_USE_GCA: "true",
        ...pickEnv(ctx, ["GOOGLE_CLOUD_PROJECT"]),
      },
      files: [{ path: ".gemini/oauth_creds.json", content: oauth }],
      method: "google",
      ...(account ? { account } : {}),
    };
  }
  return keyLogin();
};

/** The Claude Code login on this computer, if there is one. */
export const detectClaude = (
  options: HostLoginOptions = {}
): Promise<ClaudeHostLogin | undefined> => claudeLogin(contextOf(options));

/** The Codex login on this computer, if there is one. */
export const detectCodex = (
  options: HostLoginOptions = {}
): Promise<CodexHostLogin | undefined> => codexLogin(contextOf(options));

/** The GitHub login Copilot CLI can run on, if there is one. */
export const detectCopilot = (
  options: HostLoginOptions = {}
): Promise<CopilotHostLogin | undefined> => copilotLogin(contextOf(options));

/** The Antigravity CLI login on this computer, if there is one. */
export const detectAntigravity = (
  options: HostLoginOptions = {}
): Promise<AntigravityHostLogin | undefined> =>
  antigravityLogin(contextOf(options));

/** The login Gemini CLI can run on, if there is one. */
export const detectGemini = (
  options: HostLoginOptions = {}
): GeminiHostLogin | undefined => geminiLogin(contextOf(options));

// ---- Google CLI sign-in (Settings > AI accounts) ---------------------------

/** Variables that make the CLIs skip the browser and ask for a pasted code. */
const NO_BROWSER_VARS = ["CI", "DEBIAN_FRONTEND", "NO_BROWSER"];

const CLI_PROGRAMS: Record<GoogleCliId, string> = {
  antigravity: "agy",
  "gemini-cli": "gemini",
};

/** Shown when the CLI is signed in, but not where agent runs look. */
export const AGENTS_CANT_SEE_SIGN_IN =
  "Signed in on this computer, but Handoff's agents can't use this sign-in yet. Sign in again here to fix it.";

/** Shown after an agent run found the CLI signed out. */
export const RUN_ASKED_TO_SIGN_IN =
  "An agent's run found this sign-in expired. Sign in again here to reconnect.";

/** Whether a Google CLI is installed and signed in on this computer. */
const googleCliState = async (
  ctx: Context,
  cache: CommandCache,
  cli: GoogleCliId
): Promise<GoogleCliState> => {
  const installed = Boolean(findCli(ctx, CLI_PROGRAMS[cli]));
  if (cli === "antigravity") {
    const sign = installed
      ? await antigravitySignIn(ctx, cache)
      : { signedIn: false, agentReady: false };
    const email = sign.agentReady ? googleAccount(ctx)?.email : undefined;
    return {
      installed,
      signedIn: sign.agentReady,
      appInstalled: hasAntigravityApp(ctx),
      ...(sign.agentReady ? { method: "google" as const } : {}),
      ...(email ? { account: email } : {}),
      // Signed in for the user's own terminal, but agents can't see it.
      ...(sign.signedIn && !sign.agentReady
        ? { problem: AGENTS_CANT_SEE_SIGN_IN }
        : {}),
    };
  }
  const login = geminiLogin(ctx);
  const email = login?.account?.email;
  return {
    installed,
    signedIn: Boolean(login),
    ...(login?.saved ? { keySaved: true } : {}),
    ...(login ? { method: login.method } : {}),
    ...(email ? { account: email } : {}),
  };
};

/** Starts the CLI's own Google sign-in (google-cli-login.ts). */
const googleCliLogin = (
  ctx: Context,
  cache: CommandCache,
  cli: GoogleCliId
): CliLogin => {
  const program = findCli(ctx, CLI_PROGRAMS[cli]);
  if (!program) {
    throw new Error(
      cli === "antigravity"
        ? "The Antigravity CLI isn't installed on this computer. Install it, then sign in."
        : "Gemini CLI isn't installed on this computer yet. Install it, then sign in."
    );
  }
  const env = userEnv(ctx);
  for (const name of NO_BROWSER_VARS) {
    delete env[name];
  }
  const cwd = mkdtempSync(join(tmpdir(), "handoff-login-"));
  const common = (args: string[]) => {
    const launch = launchOn(ctx, program, args, env);
    return {
      program: launch.program,
      args: launch.args,
      verbatim: launch.verbatim,
      env,
      cwd,
      platform: ctx.platform,
      ...(ctx.spawn ? { spawn: ctx.spawn } : {}),
    };
  };
  cache.delete(AGY_STATUS);
  cache.delete(AGY_RUN_STATUS);
  const login =
    cli === "antigravity"
      ? startCliLogin({
          ...common(["login"]),
          signedIn: () => agySignedIn(ctx),
        })
      : startCliLogin({
          ...common(["--acp"]),
          input: GEMINI_ACP_LOGIN,
          onLine: geminiAcpOutcome,
          signedIn: () =>
            Promise.resolve(geminiLogin(ctx)?.method === "google"),
        });
  login.finished
    .finally(() => {
      cache.delete(AGY_STATUS);
      cache.delete(AGY_RUN_STATUS);
      rmSync(cwd, { recursive: true, force: true });
    })
    .catch(() => undefined);
  return login;
};

/**
 * Signs a Google CLI out on this computer, the way the CLI does it: `agy
 * logout` (clears the keyring's sign-in, which the Antigravity app shares),
 * or Gemini CLI's `oauth_creds.json` removed and its account unset.
 */
const googleCliLogout = async (
  ctx: Context,
  cache: CommandCache,
  cli: GoogleCliId
): Promise<void> => {
  if (cli === "antigravity") {
    cache.delete(AGY_STATUS);
    cache.delete(AGY_RUN_STATUS);
    const result = await runUserCommand(ctx, "agy", ["logout"]);
    cache.delete(AGY_STATUS);
    cache.delete(AGY_RUN_STATUS);
    if (result.code !== 0) {
      throw new Error(`agy logout failed (exit ${result.code}).`);
    }
    return;
  }
  const dir = geminiHomeDir(ctx);
  rmSync(join(dir, "oauth_creds.json"), { force: true });
  const accountsPath = join(dir, "google_accounts.json");
  const accounts = readJsonFile(accountsPath);
  const active = isRecord(accounts) ? asString(accounts.active) : undefined;
  if (isRecord(accounts) && active) {
    const old = Array.isArray(accounts.old) ? accounts.old : [];
    writeFileSync(
      accountsPath,
      `${JSON.stringify({ ...accounts, active: null, old: [...old, active] }, null, 2)}\n`
    );
  }
};

/**
 * Gemini CLI on an API key in the user's real home: the key, and system
 * settings that select it over a Google sign-in picked in its own settings.
 */
const geminiKeyEnv =
  (ctx: Context) =>
  (cwd: string): Record<string, string> => {
    const login = geminiLogin(ctx);
    if (login?.method !== "api_key") {
      return {};
    }
    const path = join(cwd, "gemini-system-settings.json");
    const selectedType = login.env.GEMINI_API_KEY
      ? "gemini-api-key"
      : "vertex-ai";
    writeFileSync(
      path,
      JSON.stringify({ security: { auth: { selectedType } } }),
      { mode: 0o600 }
    );
    return { ...login.env, GEMINI_CLI_SYSTEM_SETTINGS_PATH: path };
  };

/** Google's official Antigravity CLI installers. */
export const AGY_INSTALLERS = {
  windows: "https://antigravity.google/cli/install.ps1",
  unix: "https://antigravity.google/cli/install.sh",
} as const;

const INSTALLER_TIMEOUT_MS = 60_000;

/** How the installer script runs (PowerShell on Windows, bash elsewhere). */
export const installerCommand = (
  platform: NodeJS.Platform,
  path: string,
  bash: string | undefined
): { args: string[]; program: string } =>
  platform === "win32"
    ? {
        program: "powershell.exe",
        args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path],
      }
    : // install.sh is a bash script (pipefail, [[ ]]); sh if there's no bash.
      { program: bash ?? "/bin/sh", args: [path] };

/**
 * Runs Google's official Antigravity CLI installer (Settings > Install):
 * it puts `agy` in ~/.local/bin or %LOCALAPPDATA%\agy\bin, where Handoff
 * looks for it. `HANDOFF_AGY_INSTALLER` names a local script to run instead
 * (tests; no network).
 */
const googleCliInstall = (ctx: Context, cli: GoogleCliId): CliLogin => {
  if (cli !== "antigravity") {
    throw new Error(
      "Handoff installs Gemini CLI by itself; install it yourself if that failed."
    );
  }
  const cwd = mkdtempSync(join(tmpdir(), "handoff-install-"));
  const env = userEnv(ctx);
  const override = ctx.env.HANDOFF_AGY_INSTALLER;
  const windows = ctx.platform === "win32";
  const script = async (): Promise<string> => {
    if (override) {
      return override;
    }
    const url = windows ? AGY_INSTALLERS.windows : AGY_INSTALLERS.unix;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(INSTALLER_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`${url} answered ${response.status}`);
    }
    const path = join(cwd, windows ? "install.ps1" : "install.sh");
    writeFileSync(path, await response.text(), { mode: 0o700 });
    return path;
  };
  const install = startCliInstall({
    script,
    command: (path) =>
      installerCommand(ctx.platform, path, findCli(ctx, "bash")),
    cwd,
    env,
    platform: ctx.platform,
    installed: () => Boolean(findCli(ctx, "agy")),
  });
  install.finished
    .finally(() => rmSync(cwd, { recursive: true, force: true }))
    .catch(() => undefined);
  return install;
};

// ---- Provider -----------------------------------------------------------------------

/** Short-lived memo of spawned checks (they're slower than a file read). */
export type CommandCache = Map<string, { at: number; value: string }>;

const cached = async (
  cache: CommandCache | undefined,
  key: string,
  compute: () => Promise<string>,
  /** Whether an empty (negative) answer is cached too. */
  keepEmpty = true
): Promise<string> => {
  const hit = cache?.get(key);
  if (hit && Date.now() - hit.at < COMMAND_CACHE_MS) {
    return hit.value;
  }
  const value = await compute();
  if (value || keepEmpty) {
    cache?.set(key, { at: Date.now(), value });
  }
  return value;
};

const SIGN_IN_HINT: Record<RunHarnessId, string> = {
  "claude-code":
    "Claude isn't signed in. Sign in to Claude in Settings > AI accounts, then try again.",
  codex:
    "ChatGPT isn't signed in. Sign in to ChatGPT in Settings > AI accounts, then try again.",
  "github-copilot":
    "GitHub Copilot isn't signed in. Sign in to GitHub Copilot in Settings > AI accounts, then try again.",
  cursor:
    "Cursor isn't supported on the desktop app yet. Use Claude Code, Codex or GitHub Copilot.",
  antigravity:
    "Google sign-in needed: the Antigravity CLI isn't signed in for Handoff's agents. Reconnect Google in Settings > AI accounts, then continue.",
  "gemini-cli":
    "Google sign-in needed: Gemini CLI isn't signed in for Handoff's agents. Reconnect Google in Settings > AI accounts (or save a Gemini API key there), then continue.",
};

export const signInHint = (harnessId: RunHarnessId): string =>
  SIGN_IN_HINT[harnessId];

/** A pi-ai OAuth credential, as the one-time import writes it. */
export interface GatewayCredential extends SignedInCredential {
  type: "oauth";
}

const HOUR_MS = 60 * 60 * 1000;
const MS_PER_S = 1000;

/** The ChatGPT account a Codex access token was issued for. */
const codexAccountId = (access: string): string | undefined => {
  const auth = jwtClaims(access)?.["https://api.openai.com/auth"];
  return isRecord(auth) ? asString(auth.chatgpt_account_id) : undefined;
};

/** The account email in a Codex (ChatGPT) access token. */
const codexEmail = (access: string): string | undefined => {
  const profile = jwtClaims(access)?.["https://api.openai.com/profile"];
  return isRecord(profile) ? asString(profile.email) : undefined;
};

/** The Codex CLI's ChatGPT login as a pi-ai `openai-codex` credential. */
export const codexGatewayCredential = (
  codexHome: string
): GatewayCredential | undefined => {
  const auth = readJsonFile(join(codexHome, "auth.json"));
  const tokens = isRecord(auth) && isRecord(auth.tokens) ? auth.tokens : {};
  const access = asString(tokens.access_token);
  if (!access) {
    return;
  }
  const exp = jwtClaims(access)?.exp;
  const accountId = asString(tokens.account_id) ?? codexAccountId(access);
  return {
    type: "oauth",
    access,
    refresh: asString(tokens.refresh_token) ?? "",
    expires: typeof exp === "number" ? exp * MS_PER_S : Date.now() + HOUR_MS,
    ...(accountId ? { accountId } : {}),
  };
};

/**
 * Writes the sign-in into the `CODEX_HOME` Codex runs get, the way the
 * Codex CLI keeps a ChatGPT login (`auth.json`). The refresh token stays
 * with pi-ai: the CLI gets a token fresh for the whole turn and never
 * rotates it. The CLI reads plan and account from the id token, which
 * pi-ai doesn't keep; the access token carries the same claims.
 */
export const writeCodexHome = (
  codexHome: string,
  credential: SignedInCredential
): void => {
  mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  const accountId =
    asString(credential.accountId) ?? codexAccountId(credential.access);
  const auth = {
    OPENAI_API_KEY: null,
    tokens: {
      id_token: credential.access,
      access_token: credential.access,
      refresh_token: "",
      ...(accountId ? { account_id: accountId } : {}),
    },
    last_refresh: new Date().toISOString(),
  };
  writeFileSync(
    join(codexHome, "auth.json"),
    `${JSON.stringify(auth, null, 2)}\n`,
    { mode: 0o600 }
  );
};

/** An orchestrator request through a Google CLI never runs longer. */
const CLI_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_CLI_OUTPUT = 8 * 1024 * 1024;

/**
 * Runs the user's own CLI like their terminal would (real home, their
 * login), in an empty temporary folder, `stdin` piped in. Never throws.
 */
const runUserCli = (
  ctx: Context,
  program: string,
  args: string[],
  options: {
    /** Extra variables for this run, given its temporary folder. */
    extraEnv?: (cwd: string) => Record<string, string>;
    /**
     * Runs it like an agent run instead of as the user: the temporary
     * folder is its home, with only these files and variables.
     */
    runHome?: HostRunCredential;
    signal?: AbortSignal;
    stdin: string;
    timeoutMs?: number;
  }
): Promise<CliResult & { signInPrompt?: boolean }> =>
  new Promise((resolve) => {
    const cwd = mkdtempSync(join(tmpdir(), "handoff-llm-"));
    let env: Record<string, string>;
    if (options.runHome) {
      writeRunFiles(cwd, options.runHome.files ?? []);
      env = runLikeEnv(
        { env: ctx.env, path: searchPath(ctx) },
        cwd,
        options.runHome.env
      );
    } else {
      env = { ...userEnv(ctx), ...options.extraEnv?.(cwd) };
    }
    let stdout = "";
    let stderr = "";
    let signInPrompt = false;
    let settled = false;
    const finish = (code: number): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      rmSync(cwd, { recursive: true, force: true });
      resolve({
        code,
        stdout,
        stderr,
        ...(signInPrompt ? { signInPrompt } : {}),
      });
    };
    /** A run-like CLI that wants an interactive sign-in is stopped at once. */
    const watch = (text: string): void => {
      if (
        options.runHome &&
        !signInPrompt &&
        isSignInPrompt(plainLines(text))
      ) {
        signInPrompt = true;
        stop();
        // Not waiting for its output to close: whatever it started may hold it.
        finish(-1);
      }
    };
    const launch = launchOn(ctx, program, args, env);
    const child = (ctx.spawn ?? spawn)(launch.program, launch.args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: launch.verbatim,
    });
    const stop = (): void => {
      child.kill();
    };
    const timer = setTimeout(stop, options.timeoutMs ?? CLI_REQUEST_TIMEOUT_MS);
    options.signal?.addEventListener("abort", stop, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (stdout.length < MAX_CLI_OUTPUT) {
        stdout += text;
      }
      watch(text);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (stderr.length < MAX_CONFIG_BYTES) {
        stderr += text;
      }
      watch(text);
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(options.stdin);
    child.once("error", (error) => {
      stderr += error.message;
      finish(-1);
    });
    child.once("close", (code) => finish(code ?? -1));
  });

const LINES = /\r?\n/u;

export interface GoogleCliCheck {
  /** One plain sentence for the person. */
  message: string;
  ok: boolean;
}

const VERIFY_TIMEOUT_MS = 120_000;
const VERIFY_PROMPT = "Reply with the single word OK.";

/** What a failed check says: sign-in, or the CLI's own last words. */
const verifyFailure = (
  label: string,
  result: CliResult & { signInPrompt?: boolean },
  error: string | undefined
): GoogleCliCheck => {
  if (result.signInPrompt || isSignInPrompt(plainLines(result.stderr))) {
    return {
      ok: false,
      message: `${label} asked for a new Google sign-in. Sign in again here.`,
    };
  }
  const detail =
    error ?? result.stderr.trim().split(LINES).filter(Boolean).at(-1);
  return {
    ok: false,
    message: detail
      ? `${label} couldn't answer: ${detail.slice(0, 300)}`
      : `${label} couldn't answer (exit ${result.code}).`,
  };
};

/**
 * A real, tiny request through the CLI exactly as an agent run makes it
 * (its own home, the run's login files and variables, no terminal): only a
 * reply counts as "verified". A CLI that starts an interactive sign-in is
 * stopped and reported, never left waiting.
 */
const verifyGoogleCli = async (
  ctx: Context,
  cache: CommandCache,
  cli: GoogleCliId
): Promise<GoogleCliCheck> => {
  if (cli === "antigravity") {
    const label = "The Antigravity CLI";
    if (!findCli(ctx, "agy")) {
      return { ok: false, message: `${label} isn't installed.` };
    }
    const sign = await antigravitySignIn(ctx, cache);
    if (!sign.agentReady) {
      return {
        ok: false,
        message: sign.signedIn
          ? AGENTS_CANT_SEE_SIGN_IN
          : `${label} isn't signed in.`,
      };
    }
    const result = await runUserCli(
      ctx,
      "agy",
      [
        "--no-server",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--disable-slash-commands",
      ],
      {
        stdin: `${JSON.stringify({ event: "user", message: { content: VERIFY_PROMPT } })}\n`,
        runHome: {
          ...antigravityRunCredential(ctx),
          env: {
            ...antigravityRunCredential(ctx).env,
            AGY_CLI_OSC94: "off",
            AGY_CLI_GRAPHICS: "off",
          },
        },
        timeoutMs: VERIFY_TIMEOUT_MS,
      }
    );
    const outcome = parseAntigravityReply(result.stdout);
    return outcome.reply && !result.signInPrompt
      ? { ok: true, message: "Connected · verified" }
      : verifyFailure(label, result, outcome.error);
  }
  const label = "Gemini CLI";
  if (!findCli(ctx, "gemini")) {
    return { ok: false, message: `${label} isn't installed.` };
  }
  const login = geminiLogin(ctx);
  if (!login) {
    return { ok: false, message: `${label} isn't signed in.` };
  }
  const result = await runUserCli(ctx, "gemini", ["--output-format", "json"], {
    stdin: VERIFY_PROMPT,
    runHome: {
      token: "",
      env: { ...login.env, ...GEMINI_RUN_ENV },
      files: login.files,
    },
    timeoutMs: VERIFY_TIMEOUT_MS,
  });
  const outcome = parseGeminiReply(result.stdout);
  return outcome.reply && !result.signInPrompt
    ? { ok: true, message: "Connected · verified" }
    : verifyFailure(label, result, outcome.error);
};

/** Variables every Gemini CLI run gets: never a browser, a trusted folder. */
export const GEMINI_RUN_ENV: Record<string, string> = {
  GEMINI_CLI_TRUST_WORKSPACE: "true",
  NO_BROWSER: "true",
};

/**
 * Codex conversations started before Handoff had its own `CODEX_HOME` live
 * in `~/.codex/sessions`: linked in once, so they resume where they were.
 */
const keepCodexConversations = (codexHome: string, userHome: string): void => {
  const sessions = join(codexHome, "sessions");
  const before = join(userHome, "sessions");
  if (existsSync(sessions) || !existsSync(before)) {
    return;
  }
  try {
    symlinkSync(before, sessions, "junction");
  } catch {
    // New conversations work regardless; only old ones start over.
  }
};

export const createHostLogins = (
  options: HostLoginOptions = {}
): HostLogins & {
  /** The Google CLIs for the orchestrator's gateway (google-cli-provider.ts). */
  googleCli: GoogleCliRunner;
} => {
  const ctx = contextOf(options);
  const codexHome = options.codexHome ?? join(tmpdir(), "handoff-codex-home");
  const cache: CommandCache = new Map();
  const githubAccounts = new Map<string, Account | undefined>();
  const lookupGithub =
    options.githubAccount ??
    (async (token: string): Promise<Account | undefined> => {
      const check = await checkGitHubToken(token);
      return check.kind === "ok" ? check.account : undefined;
    });

  const githubAccount = async (token: string): Promise<Account | undefined> => {
    if (!githubAccounts.has(token)) {
      githubAccounts.set(
        token,
        await lookupGithub(token).catch(() => undefined)
      );
    }
    return githubAccounts.get(token);
  };

  /** The one sign-in for the harness's account, or undefined. */
  const signedIn = async (
    harnessId: SignedInHarness,
    minValidMs?: number
  ): Promise<SignedInCredential | undefined> =>
    (await options
      .signedIn?.(PROVIDER_OF_HARNESS[harnessId], minValidMs)
      .catch(() => undefined)) ?? undefined;

  /** Google harnesses a run found signed out (see `HostLogins.markRejected`). */
  const rejected = new Set<GoogleCliId>();
  const rejectedCli = (harnessId: HarnessId): GoogleCliId | undefined =>
    harnessId === "antigravity" || harnessId === "gemini-cli"
      ? harnessId
      : undefined;
  const markRejected = (harnessId: RunHarnessId): void => {
    const cli = rejectedCli(harnessId);
    if (cli) {
      rejected.add(cli);
      cache.delete(AGY_STATUS);
      cache.delete(AGY_RUN_STATUS);
    }
  };

  const connectedAs = (account: Account | undefined): HostLoginStatus => ({
    connected: true,
    ...(account ? { account } : {}),
  });

  /** Who the sign-in belongs to, where the credential says. */
  const accountOfSignIn = async (
    harnessId: SignedInHarness,
    credential: SignedInCredential
  ): Promise<Account | undefined> => {
    if (harnessId === "github-copilot") {
      return await githubAccount(credential.refresh);
    }
    if (harnessId === "codex") {
      return accountOf(codexEmail(credential.access));
    }
    // Carried over from Claude Code's login (cli-login-import.ts).
    return accountOf(asString(credential.email), asString(credential.plan));
  };

  const status = async (harnessId: HarnessId): Promise<HostLoginStatus> => {
    if (isSignedInHarness(harnessId)) {
      const credential = await signedIn(harnessId);
      if (credential) {
        return connectedAs(await accountOfSignIn(harnessId, credential));
      }
      const expired = await (options
        .signInExpired?.(PROVIDER_OF_HARNESS[harnessId])
        .catch(() => false) ?? Promise.resolve(false));
      return expired ? { connected: false, expired } : { connected: false };
    }
    const cli = rejectedCli(harnessId);
    if (cli && rejected.has(cli)) {
      // A run was refused: Settings asks to sign in again.
      return { connected: false, expired: true };
    }
    let login: { account?: Account } | undefined;
    if (harnessId === "antigravity") {
      login = await antigravityLogin(ctx, cache);
    } else if (harnessId === "gemini-cli") {
      login = geminiLogin(ctx);
    }
    return login ? connectedAs(login.account) : { connected: false };
  };

  const required = <T>(login: T | undefined, harnessId: HarnessId): T => {
    if (!login) {
      throw new Error(signInHint(harnessId));
    }
    return login;
  };

  /** The sign-in, fresh for a whole run, or the "Sign in" message. */
  const runSignIn = async (
    harnessId: SignedInHarness
  ): Promise<SignedInCredential> =>
    required(await signedIn(harnessId, RUN_MIN_VALID_MS), harnessId);

  /** Per harness: what its CLI needs to run on the sign-in. */
  const RUN_CREDENTIALS: Partial<
    Record<RunHarnessId, () => Promise<HostRunCredential>>
  > = {
    "claude-code": async () => ({
      token: (await runSignIn("claude-code")).access,
      env: {},
    }),
    codex: async () => {
      writeCodexHome(codexHome, await runSignIn("codex"));
      keepCodexConversations(codexHome, codexHomeDir(ctx));
      return { token: "", env: { CODEX_HOME: codexHome } };
    },
    "github-copilot": async () => ({
      token: (await runSignIn("github-copilot")).refresh,
      env: {},
    }),
    antigravity: async () => {
      required(await antigravityLogin(ctx, cache), "antigravity");
      return antigravityRunCredential(ctx);
    },
    "gemini-cli": () => {
      const login = required(geminiLogin(ctx), "gemini-cli");
      return Promise.resolve({ token: "", env: login.env, files: login.files });
    },
  };

  const runCredential = async (
    harnessId: RunHarnessId
  ): Promise<HostRunCredential> => {
    const credential = RUN_CREDENTIALS[harnessId];
    const cli = rejectedCli(harnessId);
    if (!credential || (cli && rejected.has(cli))) {
      throw new Error(signInHint(harnessId));
    }
    return await credential();
  };

  const googleCli: GoogleCliRunner = {
    run: (program, args, runOptions) =>
      runUserCli(ctx, program, args, {
        ...runOptions,
        ...(program === "gemini" ? { extraEnv: geminiKeyEnv(ctx) } : {}),
      }),
    signedIn: async (cli) => (await status(cli)).connected,
    state: async (cli) => {
      const state = await googleCliState(ctx, cache, cli);
      return rejected.has(cli) && state.signedIn
        ? { ...state, signedIn: false, problem: RUN_ASKED_TO_SIGN_IN }
        : state;
    },
    login: (cli) => {
      const login = googleCliLogin(ctx, cache, cli);
      login.finished
        .then(() => {
          if (login.view().status === "done") {
            rejected.delete(cli);
          }
        })
        .catch(() => undefined);
      return login;
    },
    install: (cli) => googleCliInstall(ctx, cli),
    logout: (cli) => googleCliLogout(ctx, cache, cli),
    verify: async (cli) => {
      const check = await verifyGoogleCli(ctx, cache, cli);
      if (check.ok) {
        rejected.delete(cli);
      }
      return check;
    },
  };
  return { markRejected, status, runCredential, googleCli };
};
