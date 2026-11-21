import { v } from "convex/values";

// Data model for GitHub repositories. A workspace connects GitHub by
// installing the Handoff GitHub App on one or more GitHub accounts (users or
// organizations); each installation is a `githubInstallations` row. The
// workspace then picks which of the repositories those installations can reach
// agents may work on (`repositories`). No GitHub token is ever stored: an
// installation token (1 hour, scoped to the installation's repos) is minted on
// demand from the App's private key (see github.ts), for listing repos now and
// for cloning/pushing in the sandbox later.

export const githubAccountTypeValidator = v.union(
  v.literal("User"),
  v.literal("Organization")
);

export const repositorySelectionValidator = v.union(
  v.literal("all"),
  v.literal("selected")
);

export const sandboxSizeValidator = v.union(
  v.literal("small"),
  v.literal("medium"),
  v.literal("large")
);

export const githubInstallationFields = {
  organizationId: v.string(),
  // GitHub's numeric installation id (stable).
  installationId: v.number(),
  accountLogin: v.string(),
  accountType: githubAccountTypeValidator,
  accountAvatarUrl: v.optional(v.string()),
  repositorySelection: repositorySelectionValidator,
  suspendedAt: v.optional(v.number()),
  connectedBy: v.string(),
  connectedAt: v.number(),
  updatedAt: v.number(),
};

// Short-lived state for the install redirect (ties GitHub's callback back to
// the workspace and user that started it). Deleted when used or expired.
export const githubSetupRequestFields = {
  state: v.string(),
  organizationId: v.string(),
  userId: v.string(),
  expiresAt: v.number(),
};

export const repositoryFields = {
  organizationId: v.string(),
  installationId: v.id("githubInstallations"),
  // GitHub's numeric repository id: the identity (owner/name change on
  // rename or transfer and are refreshed from GitHub).
  githubRepoId: v.number(),
  owner: v.string(),
  name: v.string(),
  fullName: v.string(),
  description: v.optional(v.string()),
  defaultBranch: v.string(),
  private: v.boolean(),
  language: v.optional(v.string()),
  htmlUrl: v.string(),
  cloneUrl: v.string(),
  pushedAt: v.optional(v.number()),
  addedBy: v.string(),
  addedAt: v.number(),
  updatedAt: v.number(),
  // Sandbox setup used when an agent run clones this repository.
  installCommand: v.optional(v.string()),
  testCommand: v.optional(v.string()),
  sandboxSize: sandboxSizeValidator,
  // Agent roles allowed to work on this repository; unset or empty = any role.
  allowedRoleIds: v.optional(v.array(v.id("agentRoles"))),
};

// Environment secrets injected into the sandbox when an agent runs on the
// repository. Values are AES-256-GCM encrypted (INTEGRATIONS_ENC_KEY, see
// integrationCrypto.ts) and never returned to clients: write-only.
export const repositorySecretFields = {
  organizationId: v.string(),
  repositoryId: v.id("repositories"),
  name: v.string(),
  valueEnc: v.string(),
  keyVersion: v.number(),
  updatedBy: v.string(),
  updatedAt: v.number(),
};
