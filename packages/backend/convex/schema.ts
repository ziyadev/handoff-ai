import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  githubInstallationFields,
  githubSetupRequestFields,
  repositoryFields,
  repositoryPrepFields,
  repositorySecretFields,
} from "./githubModel";
import {
  attemptErrorValidator,
  attemptStatusValidator,
  connectionHealthValidator,
  connectionStatusValidator,
  harnessIdValidator,
} from "./harnessProtocol";
import {
  authFailureReasonValidator,
  integrationScopeValidator,
} from "./integrationProviders";
import { storedPreferenceFields } from "./preferenceFields";
import {
  signalEventFields,
  signalFields,
  signalSourceFields,
  signalSourceSecretFields,
} from "./signalModel";
import {
  agentRoleFields,
  orchestratorFields,
  orchestratorRuleFields,
} from "./teamModel";

// App tables. Better Auth's tables (user, session, organization, member,
// invitation, organizationRole, ...) live in the local betterAuth component
// (convex/betterAuth/schema.ts). Ids of those records are stored here as
// strings (`userId`, `organizationId`).
export default defineSchema({
  // Placeholder: the product data model isn't defined yet.
  threads: defineTable({
    title: v.string(),
    status: v.string(),
    createdAt: v.number(),
  }),
  // Profile pictures uploaded to Convex file storage, one row per user.
  // `userId` is the Better Auth user id (component `user._id`). Rows and files
  // are removed when the avatar is replaced/removed and when the user is
  // deleted (user.onDelete trigger in auth.ts).
  userAvatars: defineTable({
    userId: v.string(),
    storageId: v.id("_storage"),
  }).index("by_userId", ["userId"]),
  // Workspace icons (Convex file storage), one row per workspace. Removed
  // with the icon and when the workspace is deleted (auth.ts hooks).
  workspaceIcons: defineTable({
    organizationId: v.string(),
    storageId: v.id("_storage"),
  }).index("by_organizationId", ["organizationId"]),
  // Per-user preferences + appearance (server source of truth; the web app
  // caches appearance in localStorage only for a flash-free first paint).
  userPreferences: defineTable({
    userId: v.string(),
    ...storedPreferenceFields,
    updatedAt: v.number(),
  }).index("by_userId", ["userId"]),
  // Integrations (remote MCP servers) connected in a workspace. `workspace`
  // connections are shared with every member (one per integration);
  // `personal` ones belong to `ownerUserId` (one per user and integration).
  // Safe to return to clients; secrets live in integrationCredentials.
  integrationConnections: defineTable({
    organizationId: v.string(),
    integrationId: v.string(),
    scope: integrationScopeValidator,
    ownerUserId: v.optional(v.string()),
    connectedBy: v.string(),
    account: v.object({ name: v.string(), email: v.optional(v.string()) }),
    authKind: v.union(v.literal("oauth"), v.literal("api-key")),
    disabledTools: v.array(v.string()),
    health: v.union(v.literal("healthy"), v.literal("auth-expired")),
    connectedAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    // From the last tool discovery (integrationToolCache); absent until then.
    toolCount: v.optional(v.number()),
    readOnlyCount: v.optional(v.number()),
    // "Start read-only": turn off every write tool once the real list is known.
    applyReadOnly: v.optional(v.boolean()),
    // Why the last tool discovery failed (cleared when one succeeds).
    toolsError: v.optional(v.string()),
  })
    .index("by_organizationId_and_scope_and_integrationId", [
      "organizationId",
      "scope",
      "integrationId",
    ])
    .index("by_organizationId_and_ownerUserId_and_integrationId", [
      "organizationId",
      "ownerUserId",
      "integrationId",
    ]),
  // Encrypted tokens for a connection (integrationCrypto.ts, "v1:iv:ct").
  // Never read by public queries.
  integrationCredentials: defineTable({
    connectionId: v.id("integrationConnections"),
    accessTokenEnc: v.string(),
    refreshTokenEnc: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    // RFC 8707 resource indicator the tokens were issued for.
    resource: v.string(),
    // Authorization server (issuer) and client the tokens were issued to.
    issuer: v.optional(v.string()),
    oauthClientId: v.optional(v.string()),
    keyVersion: v.number(),
  }).index("by_connectionId", ["connectionId"]),
  // Dynamic Client Registration results, reused per authorization server.
  integrationOAuthClients: defineTable({
    issuer: v.string(),
    redirectUri: v.string(),
    clientId: v.string(),
    clientSecretEnc: v.optional(v.string()),
    clientSecretExpiresAt: v.optional(v.number()),
    tokenEndpointAuthMethod: v.optional(v.string()),
    registeredAt: v.number(),
  }).index("by_issuer_and_redirectUri", ["issuer", "redirectUri"]),
  // In-flight OAuth sign-ins (state + PKCE verifier), short-lived.
  integrationAuthRequests: defineTable({
    state: v.string(),
    codeVerifierEnc: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    integrationId: v.string(),
    scope: integrationScopeValidator,
    disabledTools: v.array(v.string()),
    accountName: v.string(),
    readOnly: v.optional(v.boolean()),
    issuer: v.string(),
    // Protected resource metadata `resource` (absent when the server has none).
    resource: v.optional(v.string()),
    clientId: v.string(),
    redirectUri: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("done"),
      v.literal("error")
    ),
    error: v.optional(v.string()),
    // Why it ended in "error" (the UI picks its state from this).
    reason: v.optional(authFailureReasonValidator),
    connectionId: v.optional(v.id("integrationConnections")),
    expiresAt: v.number(),
  }).index("by_state", ["state"]),
  // Tools a connection's server actually lists (tools/list), refreshed by
  // integrationTools.verifyConnection. One row per connection.
  integrationToolCache: defineTable({
    connectionId: v.id("integrationConnections"),
    tools: v.array(
      v.object({
        name: v.string(),
        title: v.optional(v.string()),
        description: v.optional(v.string()),
        // MCP annotations.readOnlyHint (absent when the server doesn't say).
        readOnly: v.optional(v.boolean()),
      })
    ),
    fetchedAt: v.number(),
  }).index("by_connectionId", ["connectionId"]),
  // Coding harness connections (Claude, GitHub Copilot, Cursor; Codex is
  // parked), one per user + workspace + harness. Metadata only: the token is
  // encrypted in the runtime Worker's UserVault (packages/runtime), never in
  // Convex.
  harnessConnections: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    harnessId: harnessIdValidator,
    status: connectionStatusValidator,
    accountEmail: v.optional(v.string()),
    // Account name when there is no email (e.g. the GitHub login).
    accountLabel: v.optional(v.string()),
    plan: v.optional(v.string()),
    connectedAt: v.number(),
    lastCheckedAt: v.number(),
    health: connectionHealthValidator,
  }).index("by_organizationId_and_userId_and_harnessId", [
    "organizationId",
    "userId",
    "harnessId",
  ]),
  // In-flight Claude `setup-token` sign-ins driven by the Worker's LoginSession DO (the
  // document id is the Worker's attemptId). Short-lived: expired by a
  // scheduled function and deleted an hour after they end.
  harnessLoginAttempts: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    harnessId: harnessIdValidator,
    status: attemptStatusValidator,
    verificationUrl: v.optional(v.string()),
    userCode: v.optional(v.string()),
    authorizeUrl: v.optional(v.string()),
    expiresAt: v.number(),
    error: v.optional(attemptErrorValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_userId_and_harnessId", [
    "organizationId",
    "userId",
    "harnessId",
  ]),
  // The team (docs/team-data-model.md): one lead orchestrator per workspace
  // plus specialists, each with its agent roles and routing rules. Field
  // validators live in teamModel.ts.
  orchestrators: defineTable(orchestratorFields)
    .index("by_organizationId_and_slug", ["organizationId", "slug"])
    .index("by_organizationId_and_archivedAt_and_position", [
      "organizationId",
      "archivedAt",
      "position",
    ])
    .index("by_organizationId_and_isLead", ["organizationId", "isLead"]),
  agentRoles: defineTable(agentRoleFields)
    .index("by_organizationId_and_slug", ["organizationId", "slug"])
    .index("by_organizationId_and_archivedAt", ["organizationId", "archivedAt"])
    .index("by_orchestratorId_and_archivedAt", [
      "orchestratorId",
      "archivedAt",
    ]),
  orchestratorRules: defineTable(orchestratorRuleFields)
    .index("by_orchestratorId_and_position", ["orchestratorId", "position"])
    .index("by_organizationId_and_source_and_enabled", [
      "organizationId",
      "source",
      "enabled",
    ])
    .index("by_routeToOrchestratorId", ["routeToOrchestratorId"])
    .index("by_assignRoleId", ["assignRoleId"]),
  // GitHub App installations, setup state and workspace repositories (githubModel.ts).
  githubInstallations: defineTable(githubInstallationFields)
    .index("by_organizationId_and_installationId", [
      "organizationId",
      "installationId",
    ])
    // GitHub App webhook deliveries name the installation (/signals/github).
    .index("by_installationId", ["installationId"]),
  githubSetupRequests: defineTable(githubSetupRequestFields).index("by_state", [
    "state",
  ]),
  repositories: defineTable(repositoryFields)
    .index("by_organizationId_and_githubRepoId", [
      "organizationId",
      "githubRepoId",
    ])
    .index("by_installationId", ["installationId"]),
  repositorySecrets: defineTable(repositorySecretFields)
    .index("by_repositoryId_and_name", ["repositoryId", "name"])
    .index("by_organizationId", ["organizationId"]),
  repositoryPreps: defineTable(repositoryPrepFields)
    .index("by_repositoryId", ["repositoryId"])
    .index("by_prepId", ["prepId"]),
  // Signals (docs/signals-design.md, signalModel.ts): sources that deliver
  // events (webhooks, vendors), their encrypted secrets, the append-only
  // delivery log (7 days) and the grouped signals routing decides on.
  signalSources: defineTable(signalSourceFields)
    .index("by_publicId", ["publicId"])
    .index("by_organizationId_and_kind", ["organizationId", "kind"]),
  signalSourceSecrets: defineTable(signalSourceSecretFields).index(
    "by_sourceId",
    ["sourceId"]
  ),
  signalEvents: defineTable(signalEventFields)
    .index("by_sourceId_and_deliveryId", ["sourceId", "deliveryId"])
    .index("by_signalId_and_receivedAt", ["signalId", "receivedAt"])
    .index("by_receivedAt", ["receivedAt"]),
  signals: defineTable(signalFields)
    .index("by_sourceId_and_fingerprint", ["sourceId", "fingerprint"])
    .index("by_organizationId_and_lastSeenAt", ["organizationId", "lastSeenAt"])
    .index("by_organizationId_and_status_and_lastSeenAt", [
      "organizationId",
      "status",
      "lastSeenAt",
    ])
    .index("by_organizationId_and_source_and_lastSeenAt", [
      "organizationId",
      "source",
      "lastSeenAt",
    ])
    .index("by_organizationId_and_dispatch", ["organizationId", "dispatch"])
    // Retention sweeps closed (resolved/ignored) signals by age.
    .index("by_status_and_lastSeenAt", ["status", "lastSeenAt"]),
});
