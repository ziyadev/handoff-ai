import type { ModelOption } from "#/lib/models.ts";

// Types shared by the harness catalog, the client (mock or Convex) and the UI.
// Hooks live in harnesses.ts; static facts in harness-catalog.ts.

/** Where the agent runs: on a machine with the Handoff runner, or in a sandbox. */
export type HarnessRuntime = "local" | "cloud";

/**
 * - `oauth`: subscription sign-in through the vendor (ChatGPT, Claude, Google).
 * - `api-key`: a vendor API key, validated server-side and stored encrypted.
 * - `cli`: the vendor CLI is already signed in; `handoff login` links it.
 * - `github`: a GitHub App installation (repo access + Copilot seat).
 */
export type AuthMethodKind = "oauth" | "api-key" | "cli" | "github";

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
  /** api-key: where to create a key. */
  keyUrl?: string;
  kind: AuthMethodKind;
  label: string;
  /** oauth/github: the plan shown once connected ("ChatGPT Pro"). */
  plan?: string;
  /** oauth/github: who you sign in with ("ChatGPT", "GitHub"). */
  provider?: string;
  recommended?: boolean;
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

export type HarnessHealth = "healthy" | "auth-expired" | "error";

export interface HarnessAccount {
  email?: string;
  name: string;
  plan: string;
}

export interface HarnessUsage {
  minutes7d: number;
  runs7d: number;
  spendUsd7d: number;
  /** 0–1 */
  successRate: number;
}

export interface HarnessConnection {
  account: HarnessAccount;
  authMethod: AuthMethodKind;
  /** epoch ms */
  connectedAt: number;
  connectedBy: string;
  defaultModelId?: string;
  harnessId: string;
  health: HarnessHealth;
  /** epoch ms */
  lastCheckedAt: number;
  /** `"all"` or the full names (`owner/repo`) the agent may use. */
  repositories: "all" | readonly string[];
  usage: HarnessUsage;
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

/** Scheme the mock client uses; such URLs are drawn in-app, not opened. */
export const MOCK_URL_PREFIX = "mock://authorize/";
export const isMockAuthorizationUrl = (url: string) =>
  url.startsWith(MOCK_URL_PREFIX);

export type HarnessErrorCode =
  | "invalid-key"
  | "cancelled"
  | "denied"
  | "timeout"
  | "network";

export class HarnessError extends Error {
  readonly code: HarnessErrorCode;
  constructor(code: HarnessErrorCode, message: string) {
    super(message);
    this.name = "HarnessError";
    this.code = code;
  }
}

export const isHarnessError = (error: unknown): error is HarnessError =>
  error instanceof HarnessError;

export interface ConnectInput {
  account: HarnessAccount;
  authMethod: AuthMethodKind;
  connectedBy: string;
  defaultModelId?: string;
  harnessId: string;
  repositories: "all" | readonly string[];
}

/**
 * Everything the UI needs from a backend. Long-running calls take an
 * `AbortSignal` and reject with `HarnessError("cancelled")` when aborted.
 */
export interface HarnessClient {
  /** Starts a vendor (oauth) or GitHub App sign-in. */
  authorize: (
    harnessId: string,
    kind: "oauth" | "github",
    options: { loginHint?: string }
  ) => Promise<AuthorizationRequest>;
  connect: (input: ConnectInput) => Promise<HarnessConnection>;
  disconnect: (harnessId: string) => Promise<void>;
  getConnections: () => Readonly<Record<string, HarnessConnection>>;
  listRepositories: (harnessId: string) => Promise<HarnessRepository[]>;
  setDefaultModel: (harnessId: string, modelId: string) => Promise<void>;
  startCliLogin: (harnessId: string) => Promise<CliLoginSession>;
  subscribe: (onChange: () => void) => () => void;
  testConnection: (harnessId: string) => Promise<{ latencyMs: number }>;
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
