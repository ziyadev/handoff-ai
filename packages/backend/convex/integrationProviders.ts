import { v } from "convex/values";

// Remote MCP servers the backend can connect (OAuth 2.1 + PKCE). Pure module:
// no Convex functions. The web catalog (apps/web/src/lib/integration-catalog.ts)
// holds the UI copy for the same ids.
//
// Client strategies:
// - `dcr`: Dynamic Client Registration (RFC 7591), cached per authorization
//   server in `integrationOAuthClients`.
// - `static`: our own OAuth app, credentials from deployment env vars.

export const integrationScopeValidator = v.union(
  v.literal("workspace"),
  v.literal("personal")
);

/** Why a sign-in ended without a connection. */
export const authFailureReasonValidator = v.union(
  v.literal("cancelled"),
  v.literal("denied"),
  v.literal("expired"),
  v.literal("failed")
);

export const INTEGRATION_IDS = [
  "linear",
  "github",
  "posthog",
  "clickhouse",
  "sentry",
  "notion",
  "stripe",
] as const;
export type IntegrationProviderId = (typeof INTEGRATION_IDS)[number];

export type IntegrationClientStrategy =
  | { kind: "dcr" }
  | {
      kind: "static";
      clientIdEnv: "GITHUB_MCP_CLIENT_ID";
      clientSecretEnv: "GITHUB_MCP_CLIENT_SECRET";
    };

export interface IntegrationProvider {
  client: IntegrationClientStrategy;
  id: IntegrationProviderId;
  name: string;
  /** Requested scopes; default: the server's advertised `scopes_supported`. */
  scope?: string;
  /** Streamable HTTP MCP endpoint (the OAuth protected resource). */
  serverUrl: string;
}

const DCR = { kind: "dcr" } as const;

export const INTEGRATION_PROVIDERS: Readonly<
  Record<IntegrationProviderId, IntegrationProvider>
> = {
  linear: {
    id: "linear",
    name: "Linear",
    serverUrl: "https://mcp.linear.app/mcp",
    client: DCR,
  },
  github: {
    id: "github",
    name: "GitHub",
    serverUrl: "https://api.githubcopilot.com/mcp/",
    client: {
      kind: "static",
      clientIdEnv: "GITHUB_MCP_CLIENT_ID",
      clientSecretEnv: "GITHUB_MCP_CLIENT_SECRET",
    },
    scope: "repo read:org read:user",
  },
  posthog: {
    id: "posthog",
    name: "PostHog",
    serverUrl: "https://mcp.posthog.com/mcp",
    client: DCR,
  },
  clickhouse: {
    id: "clickhouse",
    name: "ClickHouse",
    serverUrl: "https://mcp.clickhouse.cloud/mcp",
    client: DCR,
  },
  sentry: {
    id: "sentry",
    name: "Sentry",
    serverUrl: "https://mcp.sentry.dev/mcp",
    client: DCR,
  },
  notion: {
    id: "notion",
    name: "Notion",
    serverUrl: "https://mcp.notion.com/mcp",
    client: DCR,
  },
  stripe: {
    id: "stripe",
    name: "Stripe",
    serverUrl: "https://mcp.stripe.com",
    client: DCR,
  },
};

export const getIntegrationProvider = (
  id: string
): IntegrationProvider | null =>
  (INTEGRATION_IDS as readonly string[]).includes(id)
    ? INTEGRATION_PROVIDERS[id as IntegrationProviderId]
    : null;
