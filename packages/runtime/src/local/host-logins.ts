/**
 * The harness logins already on the user's computer (desktop app,
 * `HOST_LOGINS`). Like other local agent tools, Handoff uses the Claude
 * Code, Codex and GitHub Copilot logins the user made in a terminal instead
 * of asking them to connect again:
 *
 * - Claude Code: `$CLAUDE_CONFIG_DIR` or `~/.claude/.credentials.json`
 *   (`claudeAiOauth`), on macOS the `Claude Code-credentials` keychain item,
 *   or a `CLAUDE_CODE_OAUTH_TOKEN` in the user's environment. Runs get only
 *   the access token (never the refresh token: a rotation in a sandbox
 *   would sign the user's own CLI out). Near expiry, the user's own login is
 *   refreshed in place by running the CLI once with their real home.
 * - Codex: `$CODEX_HOME` or `~/.codex/auth.json`; runs point `CODEX_HOME`
 *   at that directory (the CLI refreshes its own login there).
 * - GitHub Copilot: `COPILOT_GITHUB_TOKEN` / `GH_TOKEN` / `GITHUB_TOKEN`,
 *   then `gh auth token`, then a token in `~/.copilot/config.json`.
 *
 * Reads the real home directory and environment, never a sandbox's. Never
 * logs a secret.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { checkGitHubToken } from "../token-probe.ts";
import type {
  Account,
  HarnessId,
  HostLoginStatus,
  HostLogins,
  HostRunCredential,
  RunHarnessId,
} from "../types.ts";
import { resolveCommand } from "./platform/host-env.ts";

/** Below this the Claude access token is refreshed before a run. */
// Above pi-ai's own 5-minute refresh window, so the orchestrator's gateway
// never rotates the CLI's refresh token itself.
export const CLAUDE_REFRESH_BELOW_MS = 10 * 60 * 1000;
const REFRESH_TIMEOUT_MS = 120_000;
const COMMAND_TIMEOUT_MS = 20_000;
/** Spawned checks (`gh auth token`, `codex login status`) are cached this long. */
const COMMAND_CACHE_MS = 30_000;
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_TOKEN_SCAN_DEPTH = 6;

const IS_WINDOWS_SCRIPT = /\.(?:cmd|bat)$/iu;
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
  options: { env: Record<string, string>; timeoutMs: number }
) => Promise<CommandResult>;

export interface HostLoginOptions {
  /** The user's environment (default `process.env`). */
  env?: Record<string, string | undefined>;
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
}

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

/** Spawns a host program (no shell except for Windows scripts). */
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
      shell: process.platform === "win32" && IS_WINDOWS_SCRIPT.test(program),
      stdio: ["ignore", "pipe", "ignore"],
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
  home: string;
  pathAfter: string[];
  pathBefore: string[];
  platform: NodeJS.Platform;
  run: RunHostCommand;
}

const contextOf = (options: HostLoginOptions): Context => ({
  env: options.env ?? process.env,
  home: options.home ?? homedir(),
  pathAfter: options.pathAfter ?? [],
  pathBefore: options.pathBefore ?? [],
  platform: options.platform ?? process.platform,
  run: options.run ?? runHostCommand,
});

/** The user's PATH with the managed CLIs first. */
const searchPath = (ctx: Context): string =>
  [...ctx.pathBefore, ctx.env.PATH ?? ctx.env.Path ?? "", ...ctx.pathAfter]
    .filter(Boolean)
    .join(delimiter);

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
  const resolved = resolveCommand(program, env.PATH);
  return await ctx.run(resolved, args, { env, timeoutMs });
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

// ---- Provider -----------------------------------------------------------------------

/** Short-lived memo of spawned checks (they're slower than a file read). */
export type CommandCache = Map<string, { at: number; value: string }>;

const cached = async (
  cache: CommandCache | undefined,
  key: string,
  compute: () => Promise<string>
): Promise<string> => {
  const hit = cache?.get(key);
  if (hit && Date.now() - hit.at < COMMAND_CACHE_MS) {
    return hit.value;
  }
  const value = await compute();
  cache?.set(key, { at: Date.now(), value });
  return value;
};

const SIGN_IN_HINT: Record<RunHarnessId, string> = {
  "claude-code":
    "Claude Code isn't signed in on this computer. Run `claude` in a terminal, sign in, then try again.",
  codex:
    "Codex isn't signed in on this computer. Run `codex login` in a terminal, then try again.",
  "github-copilot":
    "GitHub Copilot has no GitHub login on this computer. Run `gh auth login` (or `copilot` and /login) in a terminal, then try again.",
  cursor:
    "Cursor isn't supported with the logins on this computer yet. Use Claude Code, Codex or GitHub Copilot.",
};

export const signInHint = (harnessId: RunHarnessId): string =>
  SIGN_IN_HINT[harnessId];

const isFresh = (login: ClaudeHostLogin, now: number): boolean =>
  login.expiresAt === undefined ||
  login.expiresAt - now >= CLAUDE_REFRESH_BELOW_MS;

/**
 * The logins on this computer as the runtime's `HOST_LOGIN_PROVIDER`
 * (`HostLogins`). One Claude refresh at a time.
 */
export interface GatewayCredential {
  access: string;
  expires: number;
  refresh: string;
  type: "oauth";
  [key: string]: unknown;
}

const HOUR_MS = 60 * 60 * 1000;
const MS_PER_S = 1000;

/** The Codex CLI's ChatGPT login as a pi-ai `openai-codex` credential. */
export const codexGatewayCredential = (
  codexHome: string
): GatewayCredential | undefined => {
  const auth = readJsonFile(join(codexHome, "auth.json"));
  const tokens = isRecord(auth) && isRecord(auth.tokens) ? auth.tokens : {};
  const access = asString(tokens.access_token);
  const refresh = asString(tokens.refresh_token);
  if (!(access && refresh)) {
    return;
  }
  const exp = jwtClaims(access)?.exp;
  const accountId = asString(tokens.account_id);
  return {
    type: "oauth",
    access,
    refresh,
    expires: typeof exp === "number" ? exp * MS_PER_S : Date.now() + HOUR_MS,
    ...(accountId ? { accountId } : {}),
  };
};

/** Writes a refreshed Codex login into `auth.json`, keeping its other fields. */
export const saveCodexTokens = (
  codexHome: string,
  credential: GatewayCredential
): void => {
  const path = join(codexHome, "auth.json");
  const auth = readJsonFile(path);
  if (!(isRecord(auth) && isRecord(auth.tokens))) {
    return;
  }
  const next = {
    ...auth,
    tokens: {
      ...auth.tokens,
      access_token: credential.access,
      refresh_token: credential.refresh,
    },
    last_refresh: new Date().toISOString(),
  };
  writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
};

export const createHostLogins = (
  options: HostLoginOptions = {}
): HostLogins & {
  gatewayCredential: (
    providerId: string
  ) => Promise<GatewayCredential | undefined>;
  saveGatewayCredential: (
    providerId: string,
    credential: GatewayCredential
  ) => void;
} => {
  const ctx = contextOf(options);
  const log = options.log ?? (() => undefined);
  const cache: CommandCache = new Map();
  const githubAccounts = new Map<string, Account | undefined>();
  const lookupGithub =
    options.githubAccount ??
    (async (token: string): Promise<Account | undefined> => {
      const check = await checkGitHubToken(token);
      return check.kind === "ok" ? check.account : undefined;
    });
  let refreshing: Promise<void> | undefined;

  const githubAccount = async (token: string): Promise<Account | undefined> => {
    if (!githubAccounts.has(token)) {
      githubAccounts.set(
        token,
        await lookupGithub(token).catch(() => undefined)
      );
    }
    return githubAccounts.get(token);
  };

  /** Lets the user's own Claude CLI refresh its login in place. */
  const refreshClaude = (): Promise<void> => {
    refreshing ??= (async () => {
      log("host logins: refreshing the Claude Code login on this computer");
      const result = await runUserCommand(
        ctx,
        "claude",
        ["-p", "Reply with OK", "--max-turns", "1"],
        REFRESH_TIMEOUT_MS
      );
      if (result.code !== 0) {
        log(`host logins: claude refresh exited with ${result.code}`);
      }
    })().finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  };

  const claudeToken = async (): Promise<string> => {
    let login = await claudeLogin(ctx);
    if (!login) {
      throw new Error(signInHint("claude-code"));
    }
    if (!isFresh(login, Date.now()) && login.source !== "env") {
      await refreshClaude();
      login = await claudeLogin(ctx);
    }
    if (!(login && isFresh(login, Date.now()))) {
      throw new Error(
        "The Claude Code login on this computer has expired. Run `claude` in a terminal to sign in again, then try again."
      );
    }
    return login.accessToken;
  };

  const connectedAs = (account: Account | undefined): HostLoginStatus => ({
    connected: true,
    ...(account ? { account } : {}),
  });

  const copilotStatus = async (): Promise<HostLoginStatus> => {
    const login = await copilotLogin(ctx, cache);
    return login
      ? connectedAs(await githubAccount(login.token))
      : { connected: false };
  };

  const status = async (harnessId: HarnessId): Promise<HostLoginStatus> => {
    if (harnessId === "github-copilot") {
      return await copilotStatus();
    }
    let login: { account?: Account } | undefined;
    if (harnessId === "claude-code") {
      login = await claudeLogin(ctx);
    } else if (harnessId === "codex") {
      login = await codexLogin(ctx, cache);
    }
    return login ? connectedAs(login.account) : { connected: false };
  };

  const runCredential = async (
    harnessId: RunHarnessId
  ): Promise<HostRunCredential> => {
    if (harnessId === "claude-code") {
      return { token: await claudeToken(), env: {} };
    }
    if (harnessId === "codex") {
      const login = await codexLogin(ctx, cache);
      if (!login) {
        throw new Error(signInHint("codex"));
      }
      return { token: "", env: { CODEX_HOME: login.codexHome } };
    }
    if (harnessId === "github-copilot") {
      const login = await copilotLogin(ctx, cache);
      if (!login) {
        throw new Error(signInHint("github-copilot"));
      }
      return { token: login.token, env: {} };
    }
    throw new Error(signInHint(harnessId));
  };

  /**
   * A pi-ai credential for the orchestrator's gateway from this computer's
   * logins: Claude (kept fresh by the user's own CLI, never refreshed here)
   * and Codex (`~/.codex/auth.json`; a refresh is written back there).
   */
  const gatewayCredential = async (
    providerId: string
  ): Promise<GatewayCredential | undefined> => {
    if (providerId === "anthropic") {
      const login = await claudeLogin(ctx);
      if (!login) {
        return;
      }
      const access = await claudeToken().catch(() => undefined);
      if (!access) {
        return;
      }
      const fresh = await claudeLogin(ctx);
      return {
        type: "oauth",
        access,
        refresh: "",
        expires: fresh?.expiresAt ?? Date.now() + HOUR_MS,
      };
    }
    if (providerId === "openai-codex") {
      return codexGatewayCredential(codexHomeDir(ctx));
    }
  };

  /** Saves a refreshed Codex login back where the Codex CLI reads it. */
  const saveGatewayCredential = (
    providerId: string,
    credential: GatewayCredential
  ): void => {
    if (providerId === "openai-codex") {
      saveCodexTokens(codexHomeDir(ctx), credential);
    }
  };

  return { status, runCredential, gatewayCredential, saveGatewayCredential };
};
