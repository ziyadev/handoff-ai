import { v } from "convex/values";

// Shared shapes and pure helpers for harness auth (docs/harness-auth-plan.md, "Interfaces"):
// validators for the tables, parsing of Worker responses and callbacks, the
// Claude paste-code check and the bearer comparison. No Convex function
// exports, no env reads, so it is unit-testable outside Convex.

/**
 * Every harness id a stored row may carry. `codex`, `antigravity` (Google
 * Antigravity CLI) and `gemini-cli` run only on the desktop app (on the
 * logins on the user's computer); in the cloud they stay parked
 * (harnessFallback.isRunnableHarnessId).
 */
export const HARNESS_IDS = [
  "claude-code",
  "codex",
  "github-copilot",
  "cursor",
  "antigravity",
  "gemini-cli",
] as const;
export type HarnessId = (typeof HARNESS_IDS)[number];

/**
 * Harnesses a role can pick and a run can use: in the cloud each is
 * connected with one static token (single-token model,
 * docs/harness-auth-plan.md; Claude can also sign in in-app). `codex` runs
 * only on the desktop app, which uses the logins on the user's computer
 * for every harness (harnessFallback.isRunnableHarnessId).
 */
export const LIVE_HARNESS_IDS = [
  "claude-code",
  "github-copilot",
  "cursor",
  "codex",
  "antigravity",
  "gemini-cli",
] as const;
export type LiveHarnessId = (typeof LIVE_HARNESS_IDS)[number];

export const isLiveHarnessId = (id: string): id is LiveHarnessId =>
  (LIVE_HARNESS_IDS as readonly string[]).includes(id);

/** Harnesses that only run on the desktop app's host logins. */
export const DESKTOP_ONLY_HARNESS_IDS: readonly LiveHarnessId[] = [
  "codex",
  "antigravity",
  "gemini-cli",
];

export const isDesktopOnlyHarnessId = (id: string): boolean =>
  (DESKTOP_ONLY_HARNESS_IDS as readonly string[]).includes(id);

export const ATTEMPT_STATUSES = [
  "starting",
  "awaiting-user",
  "verifying",
  "connected",
  "error",
  "expired",
  "cancelled",
] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const TERMINAL_STATUSES: ReadonlySet<AttemptStatus> = new Set([
  "connected",
  "error",
  "expired",
  "cancelled",
]);

/** Stored rows (includes the parked `codex`). */
export const harnessIdValidator = v.union(
  v.literal("claude-code"),
  v.literal("codex"),
  v.literal("github-copilot"),
  v.literal("cursor"),
  v.literal("antigravity"),
  v.literal("gemini-cli")
);

/** Public function arguments: only harnesses that can run. */
export const liveHarnessIdValidator = v.union(
  v.literal("claude-code"),
  v.literal("github-copilot"),
  v.literal("cursor"),
  v.literal("codex"),
  v.literal("antigravity"),
  v.literal("gemini-cli")
);

export const attemptStatusValidator = v.union(
  v.literal("starting"),
  v.literal("awaiting-user"),
  v.literal("verifying"),
  v.literal("connected"),
  v.literal("error"),
  v.literal("expired"),
  v.literal("cancelled")
);

export const connectionStatusValidator = v.union(
  v.literal("connected"),
  v.literal("disconnected"),
  v.literal("error")
);

export const connectionHealthValidator = v.union(
  v.literal("ok"),
  v.literal("degraded"),
  v.literal("failing")
);

export const attemptErrorValidator = v.object({
  code: v.string(),
  message: v.string(),
});

export const accountValidator = v.object({
  email: v.optional(v.string()),
  /** Remote Control login only: refresh token expiry (ms), when known. */
  expiresAt: v.optional(v.number()),
  /** Account name when there is no email (GitHub login). */
  label: v.optional(v.string()),
  plan: v.optional(v.string()),
});

export interface Account {
  email?: string;
  expiresAt?: number;
  label?: string;
  plan?: string;
}

/**
 * Claude sign-in flavours: absent = `claude setup-token` (the worker token);
 * `remote-control` = the full claude.ai login "Continue in Claude" needs.
 */
export const loginModeValidator = v.literal("remote-control");
export type LoginMode = "remote-control";

/** The Worker's `Attempt` (minus attemptId, which is passed separately). */
export const workerAttemptFields = {
  harnessId: harnessIdValidator,
  mode: v.optional(loginModeValidator),
  status: attemptStatusValidator,
  expiresAt: v.number(),
  verificationUrl: v.optional(v.string()),
  userCode: v.optional(v.string()),
  authorizeUrl: v.optional(v.string()),
  account: v.optional(accountValidator),
  error: v.optional(attemptErrorValidator),
};

export interface AttemptError {
  code: string;
  message: string;
}

export interface WorkerAttempt {
  account?: Account;
  attemptId: string;
  authorizeUrl?: string;
  error?: AttemptError;
  expiresAt: number;
  harnessId: HarnessId;
  mode?: LoginMode;
  status: AttemptStatus;
  userCode?: string;
  verificationUrl?: string;
}

export interface CallbackBody {
  attempt: WorkerAttempt;
  organizationId: string;
  userId: string;
}

// ---- Limits -------------------------------------------------------------------

const MAX_ID_LENGTH = 128;
const MAX_URL_LENGTH = 4096;
const MAX_USER_CODE_LENGTH = 64;
const MAX_EMAIL_LENGTH = 320;
const MAX_PLAN_LENGTH = 64;
const MAX_ERROR_CODE_LENGTH = 64;
const MAX_ERROR_MESSAGE_LENGTH = 1000;
/** Callback bodies are tiny; anything bigger is refused before parsing. */
export const MAX_CALLBACK_BYTES = 16 * 1024;

// ---- Parsing ------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const boundedString = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.length > 0 && value.length <= max
    ? value
    : null;

/** Optional field: absent/null -> undefined, invalid -> null (reject). */
const optionalField = <T>(
  value: unknown,
  parse: (value: unknown) => T | null
): T | undefined | null => {
  if (value === undefined || value === null) {
    return;
  }
  return parse(value);
};

const httpsUrl = (value: unknown): string | null => {
  const raw = boundedString(value, MAX_URL_LENGTH);
  if (!raw) {
    return null;
  }
  try {
    return new URL(raw).protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
};

const harnessIdOf = (value: unknown): HarnessId | null =>
  HARNESS_IDS.find((id) => id === value) ?? null;

const statusOf = (value: unknown): AttemptStatus | null =>
  ATTEMPT_STATUSES.find((status) => status === value) ?? null;

const errorOf = (value: unknown): AttemptError | null => {
  if (!isRecord(value)) {
    return null;
  }
  const code = boundedString(value.code, MAX_ERROR_CODE_LENGTH);
  const message =
    typeof value.message === "string"
      ? value.message.slice(0, MAX_ERROR_MESSAGE_LENGTH)
      : null;
  return code && message !== null ? { code, message } : null;
};

const accountOf = (value: unknown): Account | null => {
  if (!isRecord(value)) {
    return null;
  }
  const email = optionalField(value.email, (raw) =>
    boundedString(raw, MAX_EMAIL_LENGTH)
  );
  const label = optionalField(value.label, (raw) =>
    boundedString(raw, MAX_EMAIL_LENGTH)
  );
  const plan = optionalField(value.plan, (raw) =>
    boundedString(raw, MAX_PLAN_LENGTH)
  );
  const expiresAt = optionalField(value.expiresAt, (raw) =>
    typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null
  );
  if (email === null || label === null || plan === null || expiresAt === null) {
    return null;
  }
  return {
    ...(email ? { email } : {}),
    ...(label ? { label } : {}),
    ...(plan ? { plan } : {}),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
};

/** Validates a Worker `Attempt` (response or callback payload); null if bad. */
export const parseAttempt = (value: unknown): WorkerAttempt | null => {
  if (!isRecord(value)) {
    return null;
  }
  const attemptId = boundedString(value.attemptId, MAX_ID_LENGTH);
  const harnessId = harnessIdOf(value.harnessId);
  const status = statusOf(value.status);
  const { expiresAt } = value;
  if (
    !(attemptId && harnessId && status) ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt)
  ) {
    return null;
  }
  const verificationUrl = optionalField(value.verificationUrl, httpsUrl);
  const authorizeUrl = optionalField(value.authorizeUrl, httpsUrl);
  const userCode = optionalField(value.userCode, (raw) =>
    boundedString(raw, MAX_USER_CODE_LENGTH)
  );
  const account = optionalField(value.account, accountOf);
  const error = optionalField(value.error, errorOf);
  const mode = optionalField(value.mode, (raw) =>
    raw === "remote-control" ? raw : null
  );
  if (
    mode === null ||
    verificationUrl === null ||
    authorizeUrl === null ||
    userCode === null ||
    account === null ||
    error === null
  ) {
    return null;
  }
  return {
    attemptId,
    harnessId,
    ...(mode ? { mode } : {}),
    status,
    expiresAt,
    verificationUrl,
    userCode,
    authorizeUrl,
    account,
    error,
  };
};

/** Validates the `/harness/callback` body `{ userId, organizationId, ...Attempt }`. */
export const parseCallbackBody = (value: unknown): CallbackBody | null => {
  if (!isRecord(value)) {
    return null;
  }
  const userId = boundedString(value.userId, MAX_ID_LENGTH);
  const organizationId = boundedString(value.organizationId, MAX_ID_LENGTH);
  const attempt = parseAttempt(value);
  if (!(userId && organizationId && attempt)) {
    return null;
  }
  return { userId, organizationId, attempt };
};

// ---- Connection test -----------------------------------------------------------

const MAX_REPLY_LENGTH = 500;
/** Far above the Worker's own probe budget; anything bigger is nonsense. */
const MAX_DURATION_MS = 60 * 60_000;

/** The Worker's `POST /connection/test` response. */
export interface ConnectionTestResult {
  account?: Account;
  durationMs: number;
  error?: AttemptError;
  ok: boolean;
  reply?: string;
}

/** Validates a `/connection/test` response; null if malformed. */
export const parseConnectionTest = (
  value: unknown
): ConnectionTestResult | null => {
  if (!isRecord(value) || typeof value.ok !== "boolean") {
    return null;
  }
  const { durationMs } = value;
  if (
    typeof durationMs !== "number" ||
    !Number.isFinite(durationMs) ||
    durationMs < 0 ||
    durationMs > MAX_DURATION_MS
  ) {
    return null;
  }
  const reply = optionalField(value.reply, (raw) =>
    typeof raw === "string" ? raw.slice(0, MAX_REPLY_LENGTH) : null
  );
  const account = optionalField(value.account, accountOf);
  const error = optionalField(value.error, errorOf);
  if (reply === null || account === null || error === null) {
    return null;
  }
  return {
    ok: value.ok,
    durationMs: Math.round(durationMs),
    ...(reply === undefined ? {} : { reply }),
    ...(account ? { account } : {}),
    ...(error ? { error } : {}),
  };
};

export type ConnectionHealth = "ok" | "degraded" | "failing";

/** Test error codes that mean the stored token is gone or rejected. */
const LOST_LOGIN_CODES = new Set(["not_logged_in", "invalid_token"]);

/**
 * How a test result updates the connection row: a pass is healthy, a lost
 * or rejected token needs a reconnect, an account without access
 * (`forbidden`, e.g. no subscription) is failing but still connected,
 * anything else (rate limit, timeout, runtime error) is degraded.
 */
export const healthOfTest = (
  result: Pick<ConnectionTestResult, "ok" | "error">
): { connected: boolean; health: ConnectionHealth } => {
  if (result.ok) {
    return { connected: true, health: "ok" };
  }
  const code = result.error?.code ?? "";
  if (LOST_LOGIN_CODES.has(code)) {
    return { connected: false, health: "failing" };
  }
  if (code === "forbidden") {
    return { connected: true, health: "failing" };
  }
  return { connected: true, health: "degraded" };
};

/** The Worker's `POST /connection/token` response (never holds the token). */
export interface TokenConnectResult {
  account?: Account;
  connected: boolean;
  test: ConnectionTestResult;
}

/** Validates a `/connection/token` response; null if malformed. */
export const parseTokenConnect = (
  value: unknown
): TokenConnectResult | null => {
  if (!isRecord(value) || typeof value.connected !== "boolean") {
    return null;
  }
  const test = parseConnectionTest(value.test);
  const account = optionalField(value.account, accountOf);
  if (!test || account === null) {
    return null;
  }
  return {
    connected: value.connected,
    test,
    ...(account ? { account } : {}),
  };
};

// ---- Reconciling with the Worker ------------------------------------------------

export type ConnectionStatus = "connected" | "disconnected" | "error";

export interface CheckOutcome {
  account?: Account;
  /** False = the Worker says the CLI is not logged in. */
  connected: boolean;
  /**
   * Not connected because the sign-in stopped working (the runtime says so
   * for logins on the user's computer): the person must sign in again.
   */
  expired?: boolean;
  /** With `connected`: "degraded" = inconclusive check (status kept). */
  health?: ConnectionHealth;
  /** `host`: the check read the login on the user's computer (desktop app). */
  source?: "host";
}

export type CheckWrite =
  | { kind: "none" }
  | {
      kind: "patch";
      fields: {
        health: ConnectionHealth;
        status?: ConnectionStatus;
      };
    }
  | {
      kind: "upsert";
      fields: {
        accountEmail?: string;
        accountLabel?: string;
        health: "ok";
        plan?: string;
        status: "connected";
      };
    };

/**
 * How a Worker check (`/connection/status` or `/connection/test`) updates
 * the viewer's connection row. A lost login turns a connected row into
 * `error` + `failing`, which the web shows as "Authorization expired" with
 * Reconnect; an inconclusive check only marks it degraded.
 */
/**
 * What a "not connected" check means for the row. `error` (a lost login,
 * which Settings and the sidebar flag for the person to fix) only when a
 * login that worked stopped working. A login on the user's computer
 * (`source: "host"`) that is simply gone was signed out there or never
 * finished, which Settings > AI accounts already shows as "Not signed in"
 * (or a Google CLI that isn't installed shows as such): it reads
 * `disconnected`, unless the runtime says it expired.
 */
const lostStatus = (
  existing: { source?: "host"; status: ConnectionStatus },
  outcome: CheckOutcome
): ConnectionStatus => {
  if (outcome.expired === true) {
    return "error";
  }
  // The check's own source counts too: a row from before host logins (no
  // source) is read from the computer now, like every desktop check.
  if (outcome.source === "host" || existing.source === "host") {
    return "disconnected";
  }
  return existing.status === "connected" ? "error" : existing.status;
};

export const checkWrite = (
  existing: { source?: "host"; status: ConnectionStatus } | null,
  outcome: CheckOutcome
): CheckWrite => {
  if (outcome.connected && outcome.health && outcome.health !== "ok") {
    return existing
      ? { kind: "patch", fields: { health: outcome.health } }
      : { kind: "none" };
  }
  if (outcome.connected) {
    const { account } = outcome;
    return {
      kind: "upsert",
      fields: {
        status: "connected",
        health: "ok",
        ...(account?.email ? { accountEmail: account.email } : {}),
        ...(account?.label ? { accountLabel: account.label } : {}),
        ...(account?.plan ? { plan: account.plan } : {}),
      },
    };
  }
  if (!existing) {
    return { kind: "none" };
  }
  return {
    kind: "patch",
    fields: {
      status: lostStatus(existing, outcome),
      health: "failing",
    },
  };
};

/**
 * Connection rows worth re-checking with the Worker: live harnesses, not
 * disconnected, not checked lately. (The caller drops harnesses that can't
 * run on this deployment, e.g. Codex in the cloud.)
 */
export const connectionsToRefresh = <
  T extends {
    harnessId: string;
    lastCheckedAt: number;
    status: ConnectionStatus;
  },
>(
  rows: readonly T[],
  now: number,
  minAgeMs: number
): T[] =>
  rows.filter(
    (row) =>
      isLiveHarnessId(row.harnessId) &&
      row.status !== "disconnected" &&
      now - row.lastCheckedAt >= minAgeMs
  );

/** The Worker's error body `{ error: { code, message } }`, if it is one. */
export const parseWorkerError = (value: unknown): AttemptError | null =>
  isRecord(value) ? errorOf(value.error) : null;

// ---- Claude paste code --------------------------------------------------------

export const MAX_CLAUDE_CODE_LENGTH = 512;
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/gu;
const WHITESPACE = /\s+/gu;
/** `<code>#<state>`: OAuth code and state are URL-safe tokens. */
const CLAUDE_CODE_PATTERN = /^[A-Za-z0-9._~+/=-]+#[A-Za-z0-9._~+/=-]+$/u;

export type ClaudeCodeResult =
  | { ok: true; code: string }
  | { ok: false; error: AttemptError };

const invalidCode = (message: string): ClaudeCodeResult => ({
  ok: false,
  error: { code: "invalid_code", message },
});

/**
 * Cleans a pasted Claude authorization code before it goes into the CLI's PTY:
 * trims, drops control characters (and the line breaks/spaces a wrapped paste
 * adds), requires `<code>#<state>` made of URL-safe characters, caps length.
 */
export const sanitizeClaudeCode = (raw: string): ClaudeCodeResult => {
  const code = raw.replace(CONTROL_CHARS, "").replace(WHITESPACE, "").trim();
  if (code.length === 0) {
    return invalidCode("Paste the code from the Claude sign-in page.");
  }
  if (code.length > MAX_CLAUDE_CODE_LENGTH) {
    return invalidCode("That code is too long. Copy it again and paste it.");
  }
  if (!CLAUDE_CODE_PATTERN.test(code)) {
    return invalidCode(
      "That doesn't look like the full code. Copy the whole code (it contains a #) and paste it."
    );
  }
  return { ok: true, code };
};

// ---- Harness tokens -------------------------------------------------------------

/** Same rules as the Worker (`packages/runtime/src/tokens.ts`); it re-checks. */
export const MAX_TOKEN_LENGTH = 512;
const CLAUDE_TOKEN = /^sk-ant-oat\d+-[A-Za-z0-9_-]{20,}$/u;
/** An Anthropic Console API key: refused (subscriptions only). */
const CLAUDE_API_KEY = /^sk-ant-api\d+-/u;
const GITHUB_FINE_GRAINED = /^github_pat_[A-Za-z0-9_]{20,}$/u;
const GITHUB_CLASSIC = /^ghp_/u;
const CURSOR_KEY = /^[A-Za-z0-9_-]{20,}$/u;
const OTHER_VENDOR = /^(?:sk-ant-|github_pat_|gh[opsur]_|sk-)/u;

export type TokenResult =
  | { ok: true; token: string }
  | { ok: false; error: AttemptError };

const invalidToken = (message: string): TokenResult => ({
  ok: false,
  error: { code: "invalid_token", message },
});

const TOKEN_SHAPE_MESSAGES: Record<LiveHarnessId, string> = {
  "claude-code":
    "That isn't a Claude token. Run `claude setup-token` and paste the token it prints (it starts with sk-ant-oat).",
  "github-copilot":
    "That isn't a fine-grained GitHub token. Create one with the Copilot Requests permission (it starts with github_pat_).",
  cursor:
    "That doesn't look like a Cursor API key. Create one in the Cursor dashboard under API Keys.",
  codex:
    "Codex doesn't connect with a token. It runs on the Codex login on your computer in the Handoff desktop app.",
  antigravity:
    "Google Antigravity doesn't connect with a token. It runs on the `agy` login on your computer in the Handoff desktop app.",
  "gemini-cli":
    "Gemini CLI doesn't connect with a token. It runs on the `gemini` login on your computer in the Handoff desktop app.",
};

/**
 * Cleans a pasted harness token (drops whitespace and control characters a
 * copy adds) and checks its shape. Error messages never echo the token.
 */
export const sanitizeToken = (
  harnessId: LiveHarnessId,
  raw: string
): TokenResult => {
  const token = raw.replace(CONTROL_CHARS, "").replace(WHITESPACE, "");
  if (token.length === 0) {
    return invalidToken("Paste a token to continue.");
  }
  if (token.length > MAX_TOKEN_LENGTH) {
    return invalidToken("That token is too long. Copy it again and paste it.");
  }
  if (harnessId === "claude-code" && CLAUDE_API_KEY.test(token)) {
    return invalidToken(
      "Anthropic API keys aren't supported. Run `claude setup-token` and paste the token it prints, or sign in."
    );
  }
  if (harnessId === "github-copilot" && GITHUB_CLASSIC.test(token)) {
    return invalidToken(
      "Classic tokens (ghp_) don't work with Copilot CLI. Create a fine-grained token with the Copilot Requests permission."
    );
  }
  const valid =
    (harnessId === "claude-code" && CLAUDE_TOKEN.test(token)) ||
    (harnessId === "github-copilot" && GITHUB_FINE_GRAINED.test(token)) ||
    (harnessId === "cursor" &&
      CURSOR_KEY.test(token) &&
      !OTHER_VENDOR.test(token));
  return valid
    ? { ok: true, token }
    : invalidToken(TOKEN_SHAPE_MESSAGES[harnessId]);
};

// ---- Bearer auth --------------------------------------------------------------

const BEARER_PREFIX = "Bearer ";

const sha256 = async (value: string): Promise<Uint8Array> =>
  new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
  );

/**
 * Constant-time string comparison. Both sides are hashed first so the
 * comparison is over fixed-length digests and leaks neither content nor length.
 */
export const timingSafeEqual = async (
  left: string,
  right: string
): Promise<boolean> => {
  const [a, b] = await Promise.all([sha256(left), sha256(right)]);
  let diff = 0;
  for (const [index, byte] of a.entries()) {
    // biome-ignore lint/suspicious/noBitwiseOperators: branch-free constant-time compare.
    diff |= byte ^ (b[index] ?? 0);
  }
  return diff === 0;
};

/** Whether an `Authorization` header carries `Bearer <secret>`. */
export const isAuthorizedBearer = async (
  header: string | null,
  secret: string | undefined
): Promise<boolean> => {
  if (!(secret && header?.startsWith(BEARER_PREFIX))) {
    return false;
  }
  return await timingSafeEqual(header.slice(BEARER_PREFIX.length), secret);
};
