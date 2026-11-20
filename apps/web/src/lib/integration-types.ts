import type { IntegrationId } from "#/components/brand-icons/brand-icon.tsx";

// Types shared by the integration catalog, the client (mock or Convex) and the
// UI. Integrations are MCP servers that agents can call as tools. Hooks live in
// integrations.ts; static facts in integration-catalog.ts.

export type IntegrationCategory =
  | "observability"
  | "dev-tools"
  | "project-management"
  | "communication"
  | "data"
  | "design"
  | "cloud"
  | "productivity"
  | "crm-support";

export const INTEGRATION_CATEGORIES: readonly IntegrationCategory[] = [
  "observability",
  "dev-tools",
  "project-management",
  "communication",
  "data",
  "design",
  "cloud",
  "productivity",
  "crm-support",
];

export const categoryLabel: Record<IntegrationCategory, string> = {
  observability: "Observability",
  "dev-tools": "Dev tools",
  "project-management": "Project management",
  communication: "Communication",
  data: "Data & databases",
  design: "Design",
  cloud: "Cloud & infra",
  productivity: "Productivity",
  "crm-support": "CRM & support",
};

/**
 * - `oauth`: the vendor's sign-in window; tokens are stored and refreshed.
 * - `api-key`: a token or connection string, validated before it is saved.
 * - `none`: public or local servers that need no credentials.
 */
export type IntegrationAuth = "oauth" | "api-key" | "none";

/**
 * `remote`: streamable HTTP endpoint. `stdio`: runs on the Handoff runner.
 * `both`: the vendor ships a remote endpoint and a local server.
 */
export type IntegrationTransport = "remote" | "stdio" | "both";

/** Whether a server can be reached over a given transport (filters). */
export const supportsTransport = (
  transport: IntegrationTransport,
  wanted: IntegrationTransport
) => transport === wanted || transport === "both";

const URL_PATTERN = /^https?:/u; //u;

/** `serverUrl` is a URL (remote) or a shell command (local). */
export const isServerUrl = (serverUrl: string) => URL_PATTERN.test(serverUrl);

export const authLabel: Record<IntegrationAuth, string> = {
  oauth: "OAuth",
  "api-key": "API key",
  none: "No sign-in",
};

export const transportLabel: Record<IntegrationTransport, string> = {
  remote: "Remote HTTP",
  stdio: "Local (stdio)",
  both: "Remote or local",
};

export type IntegrationAvailability = "available" | "coming-soon";

/** Where a tool's read-only flag came from: an MCP annotation, or the docs. */
export type ToolReadOnlySource = "annotation" | "inferred";

/** One MCP tool, as the server publishes it (integration-tools.data.json). */
export interface IntegrationTool {
  description: string;
  /** Toolset or category, for grouping big servers. */
  group?: string;
  name: string;
  readOnly: boolean;
  readOnlySource: ToolReadOnlySource;
}

/** The full, lazily loaded tool list for one integration. */
export interface IntegrationToolList {
  /** One short user-facing caveat about the list, if any. */
  caveat?: string;
  /** ISO date the list was last checked against the source. */
  lastVerified: string;
  /** Raw research notes; not shown in full. */
  notes: string;
  /** False when the vendor publishes no fixed tool list. */
  published: boolean;
  sourceUrl: string | null;
  tools: readonly IntegrationTool[];
  verified: boolean;
}

/** Counts the cards need, generated with the data (integration-tool-summary.ts). */
export interface IntegrationToolSummary {
  readOnlyCount: number;
  /** A few real tools for the preview gallery. */
  sampleTools: readonly { name: string; readOnly: boolean }[];
  /** Null when the vendor publishes no fixed tool list. */
  toolCount: number | null;
}

export interface IntegrationDefinition extends IntegrationToolSummary {
  /** What connecting lets agents do, shown before sign-in. */
  access: readonly string[];
  /** ISO date the server was added to the catalog. */
  addedAt: string;
  auth: IntegrationAuth;
  availability: IntegrationAvailability;
  /** Brand hex for subtle accents (card hover glow, sheet header wash). */
  brandColor: string;
  categories: readonly IntegrationCategory[];
  /** One or two lines for cards. */
  description: string;
  docsUrl: string;
  featured?: boolean;
  /** Vendored brand logo (DESIGN.md 6); typed so every entry has a real one. */
  icon: IntegrationId;
  id: string;
  /** api-key: what the credential is called ("Personal access token"). */
  keyLabel?: string;
  /** api-key: expected prefix, used for the placeholder and a quick check. */
  keyPrefix?: string;
  name: string;
  /** Published by the vendor itself (vs. community-maintained). */
  official: boolean;
  /** Paragraph for the detail sheet. */
  overview: string;
  privacyUrl: string;
  /** A prompt that shows off the server, used in the preview gallery. */
  prompt: string;
  /** Remote URL, or the stdio command for local servers. */
  serverUrl: string;
  supportUrl: string;
  /** Short tagline under the name in the detail sheet. */
  tagline: string;
  transport: IntegrationTransport;
  vendor: string;
  vendorUrl: string;
}

/** Hero palette: deep base gradient plus three soft mesh blobs. Hex only. */
export interface ShowcaseTheme {
  base: readonly [string, string];
  blobs: readonly [string, string, string];
  /** Halo behind the centre logo. */
  glow: string;
}

export interface IntegrationCollection {
  /** Short eyebrow, e.g. "Observability". */
  eyebrow: string;
  id: string;
  /** Catalog ids, in display order. */
  integrationIds: readonly string[];
  subtitle: string;
  theme: ShowcaseTheme;
  title: string;
}

/** Who can use the connection: every member's agents, or only yours. */
export type IntegrationScope = "workspace" | "personal";

export const scopeLabel: Record<IntegrationScope, string> = {
  workspace: "Workspace",
  personal: "Just me",
};

export type IntegrationHealth = "healthy" | "auth-expired";

export interface IntegrationAccount {
  email?: string;
  name: string;
}

export interface IntegrationConnection {
  account: IntegrationAccount;
  /** epoch ms */
  connectedAt: number;
  connectedBy: string;
  /** Tool names turned off for agents; everything else is enabled. */
  disabledTools: readonly string[];
  health: IntegrationHealth;
  integrationId: string;
  /** epoch ms of an agent's last tool call; absent if never used. */
  lastUsedAt?: number;
  scope: IntegrationScope;
}

export type IntegrationStatus = "connected" | "available" | "coming-soon";

export interface IntegrationWithConnection extends IntegrationDefinition {
  connection: IntegrationConnection | null;
  status: IntegrationStatus;
}

export type IntegrationErrorCode =
  | "cancelled"
  | "denied"
  | "invalid-key"
  | "network";

export class IntegrationError extends Error {
  readonly code: IntegrationErrorCode;
  constructor(code: IntegrationErrorCode, message: string) {
    super(message);
    this.name = "IntegrationError";
    this.code = code;
  }
}

export const isIntegrationError = (error: unknown): error is IntegrationError =>
  error instanceof IntegrationError;

export interface IntegrationAuthRequest {
  id: string;
  /** Open this in a popup. The mock draws its window in-app instead. */
  url: string;
}

export interface ConnectIntegrationInput {
  account: IntegrationAccount;
  connectedBy: string;
  disabledTools?: readonly string[];
  integrationId: string;
  scope: IntegrationScope;
}

/**
 * Everything the UI needs from a backend. Long-running calls take an
 * `AbortSignal` and reject with `IntegrationError("cancelled")` when aborted.
 */
export interface IntegrationClient {
  /** Starts the vendor's OAuth sign-in. */
  authorize: (
    integrationId: string,
    options: { loginHint?: string }
  ) => Promise<IntegrationAuthRequest>;
  connect: (input: ConnectIntegrationInput) => Promise<IntegrationConnection>;
  disconnect: (integrationId: string) => Promise<void>;
  getConnections: () => Readonly<Record<string, IntegrationConnection>>;
  /** Turns one or many tools on or off in a single write. */
  setToolsEnabled: (
    integrationId: string,
    tools: readonly string[],
    enabled: boolean
  ) => Promise<void>;
  subscribe: (onChange: () => void) => () => void;
  validateApiKey: (
    integrationId: string,
    key: string
  ) => Promise<IntegrationAccount>;
  /** Resolves once the user approves in the vendor window, rejects on cancel. */
  waitForAuthorization: (
    request: IntegrationAuthRequest,
    signal: AbortSignal
  ) => Promise<IntegrationAccount>;
}
