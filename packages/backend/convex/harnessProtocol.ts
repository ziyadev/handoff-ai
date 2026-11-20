import { v } from "convex/values";

// Shared shapes and pure helpers for harness auth (docs/harness-auth-contract.md):
// validators for the tables, parsing of Worker responses and callbacks, the
// Claude paste-code check and the bearer comparison. No Convex function
// exports, no env reads, so it is unit-testable outside Convex.

export const HARNESS_IDS = ["claude-code", "codex"] as const;
export type HarnessId = (typeof HARNESS_IDS)[number];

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

export const harnessIdValidator = v.union(
  v.literal("claude-code"),
  v.literal("codex")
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
  plan: v.optional(v.string()),
});

/** The Worker's `Attempt` (minus attemptId, which is passed separately). */
export const workerAttemptFields = {
  harnessId: harnessIdValidator,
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
  account?: { email?: string; plan?: string };
  attemptId: string;
  authorizeUrl?: string;
  error?: AttemptError;
  expiresAt: number;
  harnessId: HarnessId;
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

const accountOf = (
  value: unknown
): { email?: string; plan?: string } | null => {
  if (!isRecord(value)) {
    return null;
  }
  const email = optionalField(value.email, (raw) =>
    boundedString(raw, MAX_EMAIL_LENGTH)
  );
  const plan = optionalField(value.plan, (raw) =>
    boundedString(raw, MAX_PLAN_LENGTH)
  );
  if (email === null || plan === null) {
    return null;
  }
  return { email, plan };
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
  if (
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
  account?: { email?: string; plan?: string };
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

/**
 * How a test result updates the connection row: a pass is healthy, a lost
 * login is failing (the user must reconnect), anything else (rate limit,
 * timeout, runtime error) keeps the login but marks it degraded.
 */
export const healthOfTest = (
  result: Pick<ConnectionTestResult, "ok" | "error">
): { connected: boolean; health: ConnectionHealth } => {
  if (result.ok) {
    return { connected: true, health: "ok" };
  }
  if (result.error?.code === "not_logged_in") {
    return { connected: false, health: "failing" };
  }
  return { connected: true, health: "degraded" };
};

// ---- Reconciling with the Worker ------------------------------------------------

export type ConnectionStatus = "connected" | "disconnected" | "error";

export interface CheckOutcome {
  account?: { email?: string; plan?: string };
  /** False = the Worker says the CLI is not logged in. */
  connected: boolean;
  /** With `connected`: "degraded" = inconclusive check (status kept). */
  health?: ConnectionHealth;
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
export const checkWrite = (
  existing: { status: ConnectionStatus } | null,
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
      status: existing.status === "connected" ? "error" : existing.status,
      health: "failing",
    },
  };
};

/** Connection rows worth re-checking with the Worker (not checked lately). */
export const connectionsToRefresh = <
  T extends { lastCheckedAt: number; status: ConnectionStatus },
>(
  rows: readonly T[],
  now: number,
  minAgeMs: number
): T[] =>
  rows.filter(
    (row) =>
      row.status !== "disconnected" && now - row.lastCheckedAt >= minAgeMs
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
