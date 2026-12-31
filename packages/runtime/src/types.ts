/** Shared shapes from `docs/harness-auth-plan.md` ("Interfaces"). Keep them in sync. */

/** Every harness the runtime knows (`codex` is parked: disconnect only). */
export const HARNESS_IDS = [
  "claude-code",
  "codex",
  "github-copilot",
  "cursor",
  "antigravity",
  "gemini-cli",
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
 * Harnesses that run only on a login already on the user's computer (the
 * local runtime, `HOST_LOGINS`): Codex, and Google's Antigravity CLI (`agy`)
 * and Gemini CLI (`gemini`). The Cloudflare Worker refuses their runs.
 */
export const HOST_ONLY_HARNESS_IDS = [
  "codex",
  "antigravity",
  "gemini-cli",
] as const;
export type HostOnlyHarnessId = (typeof HOST_ONLY_HARNESS_IDS)[number];

export const isHostOnlyHarnessId = (id: string): id is HostOnlyHarnessId =>
  (HOST_ONLY_HARNESS_IDS as readonly string[]).includes(id);

/**
 * Harnesses a session can run on: the token harnesses, plus the host-only
 * ones where the runtime runs on the computer's own logins.
 */
export const RUN_HARNESS_IDS = [
  ...TOKEN_HARNESS_IDS,
  ...HOST_ONLY_HARNESS_IDS,
] as const;
export type RunHarnessId = (typeof RUN_HARNESS_IDS)[number];

export const isRunHarnessId = (id: string): id is RunHarnessId =>
  (RUN_HARNESS_IDS as readonly string[]).includes(id);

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
  /**
   * Workspace identity only: the member whose credential
   * `POST /connection/adopt` moved here. Cleared by any new connect.
   */
  sourceUserId?: string;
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
 * Reserved user id of the workspace identity (vault `${orgId}:workspace`):
 * the one connection per harness every run in a workspace uses. It holds
 * an ordinary subscription login (Claude full login / setup-token, Copilot
 * PAT, Cursor key); API keys are refused everywhere (tokens.ts).
 */
export const WORKSPACE_USER_ID = "workspace";

export const isWorkspaceOwner = (owner: Owner): boolean =>
  owner.userId === WORKSPACE_USER_ID;

/** Which kind of credential `POST /connection/adopt` moved. */
export type AdoptedKind = "full" | "legacy" | "token";

/**
 * `POST /connection/adopt` response: `adopted: false` = nothing was left
 * at the source and the workspace already holds the credential (a repeat).
 */
export interface Adopted {
  /** Never carries `sourceUserId` (that is the top-level field). */
  account?: Account;
  adopted: boolean;
  kind?: AdoptedKind;
  /** `adopted: true`: `fromUserId`; else the member the workspace's credential was adopted from, if it was. */
  sourceUserId?: string;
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

export const errorMessage = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return String(error);
  }
  // An AbortError nobody asked for (a pipe closed early, a request cut
  // off) says only "The operation was aborted": add what it came from.
  if (error.name === "AbortError") {
    const cause = error.cause instanceof Error ? error.cause.message : "";
    return cause
      ? `${error.message} (${cause})`
      : `${error.message} (a command or request stopped unexpectedly)`;
  }
  return error.message;
};

/** A harness login found on the user's own computer (`HOST_LOGINS`). */
export interface HostLoginStatus {
  account?: Account;
  connected: boolean;
  /**
   * Not connected because the sign-in stopped working (it expired and can't
   * be renewed, or a run was refused): Settings > AI accounts says "Sign in
   * again". Absent when the account was simply never signed in, or signed
   * out on purpose.
   */
  expired?: boolean;
}

/**
 * What a run on a host login gets: the token for its CLI's token variable
 * (TOKEN_ENV; "" for Codex) and extra environment (Codex: `CODEX_HOME`).
 * Never a refresh token.
 */
export interface HostRunCredential {
  env: Record<string, string>;
  /**
   * Login files the CLI reads from its home, written into the run's home
   * (mode 600) before every turn and deleted after it. Paths are relative
   * to the agent's home (Gemini CLI: `.gemini/oauth_creds.json`).
   */
  files?: { content: string; path: string }[];
  token: string;
}

/**
 * The local runtime's access to the harness logins already on the user's
 * computer (`local/host-logins.ts`): the desktop app uses those instead of
 * connecting harnesses itself.
 */
export interface HostLogins {
  /**
   * A run on this harness failed on its sign-in (a Google CLI asked to sign
   * in again): it counts as signed out, for Settings and new runs, until
   * the person signs in again in Handoff (or a check verifies it). Runs
   * never start a sign-in themselves.
   */
  markRejected?: (harnessId: RunHarnessId) => void;
  /** Throws an Error with a user-facing message when there is no login. */
  runCredential: (harnessId: RunHarnessId) => Promise<HostRunCredential>;
  status: (harnessId: HarnessId) => Promise<HostLoginStatus>;
}
