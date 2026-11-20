/** Shared shapes from `docs/harness-auth-contract.md`. Keep them in sync. */

export const HARNESS_IDS = ["claude-code", "codex"] as const;
export type HarnessId = (typeof HARNESS_IDS)[number];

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
  | "internal"
  | "invalid_code"
  | "invalid_state"
  | "not_found"
  | "not_logged_in"
  | "rate_limited"
  | "timeout"
  | "unauthorized";

export interface ApiError {
  code: ErrorCode;
  message: string;
}

export interface Account {
  email?: string;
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

/** `UserVault` / `ClaudeHome` Durable Object name for a user. */
export const userKey = ({ organizationId, userId }: Owner): string =>
  `${organizationId}:${userId}`;

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
