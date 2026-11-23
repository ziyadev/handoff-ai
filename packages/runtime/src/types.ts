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

/**
 * `UserVault` entry of the full-scope claude.ai login (`claude auth login`)
 * Remote Control needs. Separate from the `claude-code` setup-token that
 * `-p` workers use (that one is never touched by Remote Control).
 */
export const REMOTE_CONTROL_PROVIDER = "claude-remote-control";

/**
 * `UserVault` lock name of a running Remote Control (one per user): while
 * it is held, that run's CLI refreshes the Claude login, nobody else.
 */
export const RC_LEASE_KEY = "remote-control-lease";

/** What a `UserVault` credential row is keyed by. */
export type VaultProvider = HarnessId | typeof REMOTE_CONTROL_PROVIDER;

/** Login flavours: `setup-token` (default) or the full claude.ai login. */
export type LoginMode = "remote-control" | "setup-token";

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
  /** Claude: `full` = claude.ai login; absent = legacy setup-token. */
  credentialKind?: "full";
  email?: string;
  /** Remote Control login only: refresh token expiry (ms), when known. */
  expiresAt?: number;
  /** Account name when the vendor has no email for us (GitHub login). */
  label?: string;
  /** Claude: the login is dead (refresh failed, token expired). */
  needsReconnect?: boolean;
  plan?: string;
}

export interface Attempt {
  account?: Account;
  attemptId: string;
  authorizeUrl?: string;
  error?: ApiError;
  expiresAt: number;
  harnessId: HarnessId;
  /** Absent = `setup-token`; `remote-control` = full claude.ai login. */
  mode?: LoginMode;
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

/**
 * Reserved user id of a workspace's shared key (vault `${orgId}:workspace`,
 * docs/plans/team-launch.md 1.3). Takes only a Claude API key.
 */
export const WORKSPACE_USER_ID = "workspace";

export const isWorkspaceOwner = (owner: Owner): boolean =>
  owner.userId === WORKSPACE_USER_ID;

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
