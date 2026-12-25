import type { ModelOption } from "#/lib/models.ts";

// Types shared by the harness catalog, the client (mock or Convex) and the UI.
// Hooks live in harnesses.ts; static facts in harness-catalog.ts.

/** Where the agent runs: on a machine with the Handoff runner, or in a sandbox. */
export type HarnessRuntime = "local" | "cloud";

/**
 * Live (backed by Convex + the harness runtime; single-token model, see
 * docs/harness-auth-plan.md): each harness is connected once with one static
 * token, stored encrypted and injected into every task container.
 * - `claude-paste`: a claude.ai sign-in runs in a Handoff container; the
 *   user signs in to Claude in a popup and pastes the code it shows back.
 *   It also powers "Continue in Claude".
 * - `token`: the user pastes the token (Claude `setup-token` output, a
 *   fine-grained GitHub PAT, a Cursor API key); it is validated with a real
 *   prompt before it is stored.
 * - `device-code`: Codex + ChatGPT device code (parked, coming soon).
 *
 * Declared for coming-soon harnesses only (no sign-in flow exists yet):
 * - `oauth`: subscription sign-in through the vendor (ChatGPT, Claude, Google).
 * - `api-key`: a vendor API key, validated server-side and stored encrypted.
 * - `cli`: the vendor CLI is already signed in; `handoff login` links it.
 * - `github`: a GitHub App installation (repo access + Copilot seat).
 */
export type AuthMethodKind =
  | "claude-paste"
  | "token"
  | "device-code"
  | "oauth"
  | "api-key"
  | "cli"
  | "github";

export type HarnessAvailability = "available" | "coming-soon";

export type HarnessFeatureId =
  | "sandbox"
  | "pull-requests"
  | "streaming-logs"
  | "local-files"
  | "mcp"
  | "web-search"
  | "reasoning";

export type HarnessPreviewKind =
  | "terminal"
  | "thread"
  | "diff"
  | "pull-request";

export interface HarnessAuthMethod {
  description: string;
  /** api-key: the env var the harness reads, e.g. `OPENAI_API_KEY`. */
  envVar?: string;
  /** api-key: expected prefix, used for the placeholder and a quick check. */
  keyPrefix?: string;
  /** api-key / token: where to create a key. */
  keyUrl?: string;
  /** token: label of the `keyUrl` button ("Create a token"). */
  keyUrlLabel?: string;
  kind: AuthMethodKind;
  label: string;
  /** oauth/github: the plan shown once connected ("ChatGPT Pro"). */
  plan?: string;
  /** Who you sign in with ("Claude", "ChatGPT", "GitHub"). */
  provider?: string;
  recommended?: boolean;
  /** token: short how-to steps shown above the input. */
  steps?: readonly string[];
}

export interface HarnessPermission {
  description: string;
  label: string;
}

export interface HarnessDefinition {
  authMethods: readonly HarnessAuthMethod[];
  availability: HarnessAvailability;
  /** One line for cards. */
  description: string;
  docsUrl: string;
  features: readonly HarnessFeatureId[];
  /** `HarnessIcon` id, or `provider:<id>` for a `ProviderIcon`. */
  icon: string;
  id: string;
  models: readonly ModelOption[];
  name: string;
  /** Paragraph for the detail sheet. */
  overview: string;
  /** AI SDK package that adapts this harness, when there is one. */
  packageName?: string;
  permissions: readonly HarnessPermission[];
  previews: readonly HarnessPreviewKind[];
  /** Whether connecting asks which GitHub repositories the agent may use. */
  repoAccess: boolean;
  requirements: readonly string[];
  runtimes: readonly HarnessRuntime[];
  /** Where the facts on this entry were checked. */
  sourceUrl: string;
  vendor: string;
}

export type HarnessHealth = "healthy" | "degraded" | "auth-expired" | "error";

export interface HarnessAccount {
  email?: string;
  /** Display label: the email when the vendor reports one. */
  name: string;
  plan?: string;
}

export interface HarnessUsage {
  minutes7d: number;
  runs7d: number;
  spendUsd7d: number;
  /** 0–1 */
  successRate: number;
}

/** The member who connected a workspace connection. */
export interface HarnessConnector {
  name: string;
  userId: string;
}

/** The workspace's connection for a harness (one per harness, shared by every run). */
export interface HarnessConnection {
  account: HarnessAccount;
  authMethod: AuthMethodKind;
  /** epoch ms */
  connectedAt: number;
  /** Who connected it; null for an older connection with no record of who. */
  connectedBy: HarnessConnector | null;
  defaultModelId?: string;
  harnessId: string;
  health: HarnessHealth;
  /** epoch ms */
  lastCheckedAt: number;
  /** `"all"` or the full names (`owner/repo`) the agent may use. */
  repositories: "all" | readonly string[];
  /** Only the preview client reports usage; live connections have none yet. */
  usage?: HarnessUsage;
}

export type HarnessStatus = "connected" | "available" | "coming-soon";

export interface HarnessWithConnection extends HarnessDefinition {
  connection: HarnessConnection | null;
  status: HarnessStatus;
}

export interface HarnessRepository {
  fullName: string;
  isPrivate: boolean;
  /** epoch ms */
  updatedAt: number;
}

export interface CliLoginSession {
  /** One-time code the CLI prints back, so the user can match the session. */
  code: string;
  command: string;
  /** epoch ms */
  expiresAt: number;
  id: string;
}

export interface AuthorizationRequest {
  id: string;
  /** Open this in a popup. `mock:` URLs are drawn in-app by the mock window. */
  url: string;
}

// ---- Live sign-in (docs/harness-auth-plan.md, "Interfaces") -----------

/** Harnesses that can run (Codex and Google: on the desktop app only). */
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

/** Harnesses that run only on the logins of the desktop app's computer. */
export const DESKTOP_ONLY_HARNESS_IDS: ReadonlySet<string> = new Set([
  "codex",
  "antigravity",
  "gemini-cli",
]);

export type LoginStatus =
  | "starting"
  | "awaiting-user"
  | "verifying"
  | "connected"
  | "error"
  | "expired"
  | "cancelled";

/** Error codes the runtime reports; anything else is shown as-is. */
export type LoginErrorCode =
  | "device_code_disabled"
  | "invalid_code"
  | "timeout"
  | "busy"
  | "internal";

export interface LoginAttempt {
  /** Claude: open this, sign in, paste the code it shows back. */
  authorizeUrl?: string;
  error?: { code: string; message: string };
  /** epoch ms */
  expiresAt: number;
  harnessId: string;
  id: string;
  status: LoginStatus;
  /** Codex: the one-time code to enter at `verificationUrl`. */
  userCode?: string;
  verificationUrl?: string;
}

export const isLoginFinished = (status: LoginStatus) =>
  status === "connected" ||
  status === "error" ||
  status === "expired" ||
  status === "cancelled";

export type HarnessErrorCode =
  | "invalid-key"
  | "invalid-code"
  | "cancelled"
  | "denied"
  | "timeout"
  | "expired"
  | "busy"
  | "device-code-disabled"
  | "network";

export class HarnessError extends Error {
  readonly code: HarnessErrorCode;
  constructor(
    code: HarnessErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "HarnessError";
    this.code = code;
  }
}

export const isHarnessError = (error: unknown): error is HarnessError =>
  error instanceof HarnessError;

export interface ConnectInput {
  account: HarnessAccount;
  authMethod: AuthMethodKind;
  defaultModelId?: string;
  harnessId: string;
  repositories: "all" | readonly string[];
}

/** Outcome of "Test connection" (`api.harnesses.testConnection`). */
export interface ConnectionTestResult {
  account?: { email?: string; label?: string; plan?: string };
  durationMs?: number;
  /**
   * Why the prompt failed: `not_logged_in`, `invalid_token`, `forbidden`,
   * `rate_limited`, `timeout`, `internal`.
   */
  error?: { code: string; message: string };
  ok: boolean;
  /** What the harness replied (passes when it contains `HANDOFF_OK`). */
  reply?: string;
}

/** Outcome of pasting a token (`api.harnesses.connectWithToken`). */
export interface TokenConnectResult {
  account?: { email?: string; label?: string; plan?: string };
  /** False: the token was rejected; `test.error` says why. */
  connected: boolean;
  test: ConnectionTestResult;
}

/**
 * The live backend (Convex `api.harnesses.*`). Connections themselves are a
 * reactive query read by `useHarnesses`; this covers the calls.
 */
export interface HarnessClient {
  cancelLogin: (attemptId: string) => Promise<void>;
  /** Validates a pasted token with a real prompt; stores it if it works. */
  connectWithToken: (
    harnessId: string,
    token: string
  ) => Promise<TokenConnectResult>;
  disconnect: (harnessId: string) => Promise<void>;
  /** Starts Claude's in-app sign-in in a container; resolves to its id. */
  startLogin: (harnessId: string) => Promise<string>;
  /** Claude only: the `code#state` the user pasted. */
  submitClaudeCode: (attemptId: string, code: string) => Promise<void>;
  /** Sends a tiny real prompt through the user's own login. */
  testConnection: (harnessId: string) => Promise<ConnectionTestResult>;
  /**
   * Calls `onChange` with the attempt now and on every change (null once it
   * no longer exists), or `onError` if it can't be read. Returns unsubscribe.
   */
  watchLogin: (
    attemptId: string,
    onChange: (attempt: LoginAttempt | null) => void,
    onError: (error: HarnessError) => void
  ) => () => void;
}

/**
 * Sign-in methods without a backend yet (OAuth popup, API key, CLI link,
 * GitHub App). No available harness offers them in Phase 1; the steps stay so
 * they can be switched on per harness. Long-running calls take an
 * `AbortSignal` and reject with `HarnessError("cancelled")` when aborted.
 */
export interface PreviewHarnessClient {
  /** Starts a vendor (oauth) or GitHub App sign-in. */
  authorize: (
    harnessId: string,
    kind: "oauth" | "github",
    options: { loginHint?: string }
  ) => Promise<AuthorizationRequest>;
  connect: (input: ConnectInput) => Promise<HarnessConnection>;
  listRepositories: (harnessId: string) => Promise<HarnessRepository[]>;
  /** True when sign-in windows are drawn in-app (`mock://` URLs), not popups. */
  simulatesSignInWindow: boolean;
  startCliLogin: (harnessId: string) => Promise<CliLoginSession>;
  validateApiKey: (harnessId: string, key: string) => Promise<HarnessAccount>;
  /** Resolves once the user finished the popup (approve) or rejects (deny). */
  waitForAuthorization: (
    request: AuthorizationRequest,
    signal: AbortSignal
  ) => Promise<HarnessAccount>;
  /** Polls until the CLI reports back, the code expires or `signal` aborts. */
  waitForCli: (
    session: CliLoginSession,
    signal: AbortSignal
  ) => Promise<HarnessAccount>;
}

export const runtimeLabel: Record<HarnessRuntime, string> = {
  local: "Local CLI",
  cloud: "Cloud",
};

export const authMethodLabel: Record<AuthMethodKind, string> = {
  "claude-paste": "Claude sign-in",
  token: "Access token",
  "device-code": "ChatGPT device code",
  oauth: "Subscription sign-in",
  "api-key": "API key",
  cli: "CLI login",
  github: "GitHub App",
};

export const modelById = (
  harness: HarnessDefinition,
  modelId: string | undefined
): ModelOption | undefined =>
  harness.models.find((model) => model.id === modelId) ?? harness.models[0];
