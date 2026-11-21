/** Shared shapes from `docs/harness-auth-plan.md` ("Interfaces"). Keep them in sync. */

/** Every harness the runtime knows (`codex` is parked: disconnect only). */
export const HARNESS_IDS = [
  "claude-code",
  "codex",
  "github-copilot",
  "cursor",
] as const;
export type HarnessId = (typeof HARNESS_IDS)[number];

/** Harnesses connected with one static token, injected per task container. */
export const TOKEN_HARNESS_IDS = [
  "claude-code",
  "github-copilot",
  "cursor",
] as const;
export type TokenHarnessId = (typeof TOKEN_HARNESS_IDS)[number];

export const isTokenHarnessId = (id: string): id is TokenHarnessId =>
  (TOKEN_HARNESS_IDS as readonly string[]).includes(id);

export type AttemptStatus =
  | "starting"
  | "awaiting-user"
  | "verifying"
  | "connected"
  | "error"
  | "expired"
  | "cancelled";

export const TERMINAL_STATUSES: readonly AttemptStatus[] = [
  "connected",
  "error",
  "expired",
  "cancelled",
];

export type ErrorCode =
  | "bad_request"
  | "busy"
  | "device_code_disabled"
  | "forbidden"
  | "internal"
  | "invalid_code"
  | "invalid_state"
  | "invalid_token"
  | "not_found"
  | "not_logged_in"
  | "parked"
  | "rate_limited"
  | "timeout"
  | "unauthorized";

export interface ApiError {
  code: ErrorCode;
  message: string;
}

export interface Account {
  email?: string;
  /** Account name when the vendor has no email for us (GitHub login). */
  label?: string;
  plan?: string;
}

export interface Attempt {
  account?: Account;
  attemptId: string;
  authorizeUrl?: string;
  error?: ApiError;
  expiresAt: number;
  harnessId: HarnessId;
  status: AttemptStatus;
  userCode?: string;
  verificationUrl?: string;
}

/** `POST /connection/test`: a tiny real prompt through the user's login. */
export interface ConnectionTest {
  account?: Account;
  durationMs: number;
  error?: ApiError;
  ok: boolean;
  reply?: string;
}

/**
 * `POST /connection/token`: the token is validated with a real prompt and
 * stored only when that passes (or the plan's limit was hit, which proves
 * the token works). Never contains the token.
 */
export interface TokenConnect {
  account?: Account;
  connected: boolean;
  test: ConnectionTest;
}

/** Who a request acts for; derived server-side by Convex. */
export interface Owner {
  organizationId: string;
  userId: string;
}

/** Durable Object RPC results: errors cross the RPC boundary as data. */
export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; error: ApiError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });

export const fail = <T>(
  status: number,
  code: ErrorCode,
  message: string
): Result<T> => ({ ok: false, status, error: { code, message } });

export const isTerminal = (status: AttemptStatus): boolean =>
  TERMINAL_STATUSES.includes(status);

/** `UserVault` Durable Object name for a user. */
export const userKey = ({ organizationId, userId }: Owner): string =>
  `${organizationId}:${userId}`;

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
