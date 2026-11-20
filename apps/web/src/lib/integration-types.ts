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

/** `remote`: streamable HTTP endpoint. `stdio`: runs on the Handoff runner. */
export type IntegrationTransport = "remote" | "stdio";

export const authLabel: Record<IntegrationAuth, string> = {
  oauth: "OAuth",
  "api-key": "API key",
  none: "No sign-in",
};

export const transportLabel: Record<IntegrationTransport, string> = {
  remote: "Remote HTTP",
  stdio: "Local (stdio)",
};

export type IntegrationAvailability = "available" | "coming-soon";

export interface IntegrationDefinition {
  /** What connecting lets agents do, shown before sign-in. */
  access: readonly string[];
  /** ISO date the server was added to the catalog. */
  addedAt: string;
  auth: IntegrationAuth;
  availability: IntegrationAvailability;
  categories: readonly IntegrationCategory[];
  /** One or two lines for cards. */
  description: string;
  docsUrl: string;
  featured?: boolean;
  /** `IntegrationIcon` name. */
  icon: string;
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
  /** MCP tool names, exactly as the server exposes them. */
  tools: readonly string[];
  transport: IntegrationTransport;
  vendor: string;
  vendorUrl: string;
}

export interface IntegrationCollection {
  id: string;
  /** Catalog ids, in display order. */
  integrationIds: readonly string[];
  subtitle: string;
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
  setToolEnabled: (
    integrationId: string,
    tool: string,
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

const SEPARATORS = /[-_.]+/gu;
const WORD_SPLIT = /[-_.]+/u;

const WRITE_WORDS = new Set([
  "add",
  "archive",
  "assign",
  "click",
  "comment",
  "create",
  "delete",
  "deploy",
  "drop",
  "execute",
  "fill",
  "insert",
  "merge",
  "navigate",
  "post",
  "publish",
  "push",
  "remove",
  "reply",
  "send",
  "set",
  "toggle",
  "trigger",
  "type",
  "update",
  "upload",
  "write",
]);

/** Whether a tool only reads (by MCP naming convention), for the R/W tag. */
export const isReadOnlyTool = (tool: string) =>
  !tool
    .toLowerCase()
    .split(WORD_SPLIT)
    .some((word) => WRITE_WORDS.has(word));

/** `search_issues` → "Search issues". */
export const humanizeTool = (tool: string) => {
  const words = tool.replace(SEPARATORS, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
