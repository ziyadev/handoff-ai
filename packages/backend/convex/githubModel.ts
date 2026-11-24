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

// ---------------------------------------------------------------------------
// Sandbox prep: the runtime Worker's RepoPrep Durable Object clones the
// repository in a container, runs the install command with the secrets and
// stores a zstd tarball snapshot in R2 (packages/runtime/src/repo-prep.ts).
// One row per prep run; the repository keeps the current run (`prep`) and the
// last good snapshot (`snapshot`), which survives a failed rebuild.

export const prepStatusValidator = v.union(
  v.literal("building"),
  v.literal("ready"),
  v.literal("failed"),
  v.literal("cancelled")
);

export const prepStepValidator = v.union(
  v.literal("starting"),
  v.literal("cloning"),
  v.literal("installing"),
  v.literal("snapshotting")
);

export const repositoryPrepFields = {
  organizationId: v.string(),
  repositoryId: v.id("repositories"),
  prepId: v.string(),
  status: prepStatusValidator,
  step: v.optional(prepStepValidator),
  // Setup fingerprint (install command, size, branch, secrets) at start.
  fingerprint: v.string(),
  commitSha: v.optional(v.string()),
  snapshotKey: v.optional(v.string()),
  sizeBytes: v.optional(v.number()),
  durationMs: v.optional(v.number()),
  error: v.optional(v.string()),
  logTail: v.optional(v.string()),
  requestedBy: v.string(),
  startedAt: v.number(),
  updatedAt: v.number(),
  finishedAt: v.optional(v.number()),
};

export const currentPrepValidator = v.object({
  prepId: v.string(),
  status: prepStatusValidator,
  step: v.optional(prepStepValidator),
  error: v.optional(v.string()),
  startedAt: v.number(),
  finishedAt: v.optional(v.number()),
});

export const readySnapshotValidator = v.object({
  prepId: v.string(),
  snapshotKey: v.string(),
  commitSha: v.string(),
  fingerprint: v.string(),
  sizeBytes: v.number(),
  readyAt: v.number(),
});

// Two independent polynomial rolling hashes (arithmetic only: Biome bans
// bitwise operators); collisions only cost a missed "out of date" hint.
const HASH_MODULI = [2_147_483_647, 1_000_000_007] as const;
const HASH_BASES = [257, 131] as const;

/** Fingerprint of everything that changes what a prep produces (hex). */
export const setupFingerprint = (input: {
  defaultBranch: string;
  installCommand?: string;
  sandboxSize: string;
  secrets: Array<{ name: string; updatedAt: number }>;
}) => {
  const secrets = [...input.secrets]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((secret) => `${secret.name}@${secret.updatedAt}`);
  const text = JSON.stringify([
    input.defaultBranch,
    input.installCommand ?? "",
    input.sandboxSize,
    secrets,
  ]);
  const hashes = HASH_MODULI.map((modulus, index) => {
    let hash = 0;
    for (const char of text) {
      hash = (hash * HASH_BASES[index] + (char.codePointAt(0) ?? 0)) % modulus;
    }
    return hash.toString(16).padStart(8, "0");
  });
  return hashes.join("");
};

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
  // Last time the added repositories' metadata (pushedAt, default branch, ...)
  // was re-read from GitHub (githubApp.refreshRepositories, throttled).
  reposSyncedAt: v.optional(v.number()),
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
  // Sandbox prep: the current/last run and the last good snapshot.
  prep: v.optional(currentPrepValidator),
  snapshot: v.optional(readySnapshotValidator),
  // CI checks learned from the repository's runs (merge gate, CI poll).
  ciProfile: v.optional(
    v.object({
      checkNames: v.array(v.string()),
      required: v.array(v.string()),
      hasCi: v.boolean(),
      learnedAt: v.number(),
    })
  ),
  // CI state of the default branch head (baseHealth.ts).
  baseHealth: v.optional(
    v.object({
      state: v.union(
        v.literal("green"),
        v.literal("red"),
        v.literal("unknown")
      ),
      headSha: v.optional(v.string()),
      failingChecks: v.array(v.string()),
      since: v.optional(v.number()),
      notifiedAt: v.optional(v.number()),
      checkedAt: v.number(),
    })
  ),
  // Merge policy while the base branch is red; unset = "ask".
  mergeWhenBaseRed: v.optional(
    v.union(v.literal("ask"), v.literal("block"), v.literal("allow_unrelated"))
  ),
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
  // Lowest role permission that receives the secret; unset = every role.
  minPermission: v.optional(
    v.union(
      v.literal("read-only"),
      v.literal("edit-code"),
      v.literal("open-prs")
    )
  ),
};
