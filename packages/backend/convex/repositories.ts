import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  env,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { githubAppConfig, installationManageUrl } from "./github";
import {
  deleteInstallationRepositories,
  deleteRepository,
} from "./githubCleanup";
import {
  githubAccountTypeValidator,
  isDirectFolder,
  isLocalRepository,
  prepStepValidator,
  repositoryKindValidator,
  repositorySelectionValidator,
  sandboxSizeValidator,
  setupFingerprint,
} from "./githubModel";
import {
  attemptErrorOf,
  inspectLocalRepoRequest,
  openLocalFolderRequest,
  pickLocalFolderRequest,
  workerConfigured,
} from "./harnessWorker";
import { encryptSecret, INTEGRATION_KEY_VERSION } from "./integrationCrypto";
import { hasCapability } from "./permissions";
import { workspaceRepositories } from "./threadCore";
import { parseRepoUrl } from "./threadLinkParse";
import { requirePermission, resolveActive } from "./workspaces";

// Workspace repositories (GitHub). Reads are open to every member; connecting
// GitHub and adding/removing/editing repositories needs `integration:manage`.
// GitHub calls live in githubApp.ts (actions); this file is the data layer.

const MAX_INSTALLATIONS = 50;
/** GitHub signal sources per workspace (one is the norm; signalModel MAX_SOURCES caps all). */
const MAX_GITHUB_SOURCES = 50;
const MAX_REPOSITORIES = 500;
const MAX_COMMAND_LENGTH = 500;
const SETUP_REQUEST_TTL_MS = 15 * 60 * 1000;
const MANAGE: { integration: ["manage"] } = { integration: ["manage"] };
const MAX_ALLOWED_ROLES = 50;
const MAX_SECRETS_PER_REPO = 100;
const MAX_SECRET_ROWS = 4000;
const MAX_SECRET_NAME_LENGTH = 64;
const MAX_SECRET_VALUE_LENGTH = 16_384;
const SECRET_NAME = /^[A-Z_][A-Z0-9_]*$/u;
// Set by the sandbox itself (git auth, harness tokens, shell basics).
const RESERVED_SECRET_NAMES = new Set([
  "HOME",
  "PATH",
  "PWD",
  "SHELL",
  "USER",
  "WORKDIR",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
  "COPILOT_GITHUB_TOKEN",
  "CURSOR_API_KEY",
]);

// Sandbox prep state for the UI: "outdated" = the last good snapshot was built
// from a different setup (command, size, branch or secrets changed since).
const setupView = v.object({
  state: v.union(
    v.literal("needs-setup"),
    v.literal("building"),
    v.literal("ready"),
    v.literal("outdated"),
    v.literal("failed")
  ),
  step: v.union(prepStepValidator, v.null()),
  error: v.union(v.string(), v.null()),
  startedAt: v.union(v.number(), v.null()),
  snapshot: v.union(
    v.null(),
    v.object({
      commitSha: v.string(),
      sizeBytes: v.number(),
      readyAt: v.number(),
      outdated: v.boolean(),
    })
  ),
});

const setupState = (
  row: Doc<"repositories">,
  fingerprint: string
): "needs-setup" | "building" | "ready" | "outdated" | "failed" => {
  if (row.prep?.status === "building") {
    return "building";
  }
  if (row.prep?.status === "failed") {
    return "failed";
  }
  if (!row.snapshot) {
    return "needs-setup";
  }
  return row.snapshot.fingerprint === fingerprint ? "ready" : "outdated";
};

export const toSetupView = (
  row: Doc<"repositories">,
  secrets: Doc<"repositorySecrets">[]
) => {
  const fingerprint = setupFingerprint({ ...row, secrets });
  return {
    state: setupState(row, fingerprint),
    step: row.prep?.status === "building" ? (row.prep.step ?? null) : null,
    error: row.prep?.status === "failed" ? (row.prep.error ?? null) : null,
    startedAt: row.prep?.startedAt ?? null,
    snapshot: row.snapshot
      ? {
          commitSha: row.snapshot.commitSha,
          sizeBytes: row.snapshot.sizeBytes,
          readyAt: row.snapshot.readyAt,
          outdated: row.snapshot.fingerprint !== fingerprint,
        }
      : null,
  };
};

const minPermissionValidator = v.union(
  v.literal("read-only"),
  v.literal("edit-code"),
  v.literal("open-prs")
);

/** Lowest role permission a secret reaches when none was chosen. */
const DEFAULT_SECRET_MIN_PERMISSION = "edit-code";

const secretView = v.object({
  _id: v.id("repositorySecrets"),
  name: v.string(),
  updatedAt: v.number(),
  minPermission: v.optional(minPermissionValidator),
});

const installationView = v.object({
  _id: v.id("githubInstallations"),
  accountLogin: v.string(),
  accountType: githubAccountTypeValidator,
  accountAvatarUrl: v.union(v.string(), v.null()),
  repositorySelection: repositorySelectionValidator,
  suspended: v.boolean(),
  manageUrl: v.string(),
  connectedAt: v.number(),
});

const repositoryView = v.object({
  _id: v.id("repositories"),
  kind: repositoryKindValidator,
  /** A local folder's path on the computer; null for GitHub repositories. */
  localPath: v.union(v.string(), v.null()),
  /** A local folder without git (changed in place: no branches or merges). */
  plainFolder: v.boolean(),
  installationId: v.union(v.id("githubInstallations"), v.null()),
  githubRepoId: v.union(v.number(), v.null()),
  owner: v.string(),
  name: v.string(),
  fullName: v.string(),
  description: v.union(v.string(), v.null()),
  defaultBranch: v.string(),
  private: v.boolean(),
  language: v.union(v.string(), v.null()),
  htmlUrl: v.string(),
  pushedAt: v.union(v.number(), v.null()),
  addedAt: v.number(),
  installCommand: v.union(v.string(), v.null()),
  testCommand: v.union(v.string(), v.null()),
  sandboxSize: sandboxSizeValidator,
  allowedRoleIds: v.array(v.id("agentRoles")),
  secrets: v.array(secretView),
  setup: setupView,
});

const toInstallationView = (row: Doc<"githubInstallations">) => ({
  _id: row._id,
  accountLogin: row.accountLogin,
  accountType: row.accountType,
  accountAvatarUrl: row.accountAvatarUrl ?? null,
  repositorySelection: row.repositorySelection,
  suspended: row.suspendedAt !== undefined,
  manageUrl: installationManageUrl(row),
  connectedAt: row.connectedAt,
});

const toRepositoryView = (
  row: Doc<"repositories">,
  secrets: Doc<"repositorySecrets">[]
) => ({
  _id: row._id,
  kind: row.kind ?? "github",
  localPath: row.localPath ?? null,
  plainFolder: isDirectFolder(row),
  installationId: row.installationId ?? null,
  githubRepoId: row.githubRepoId ?? null,
  owner: row.owner,
  name: row.name,
  fullName: row.fullName,
  description: row.description ?? null,
  defaultBranch: row.defaultBranch,
  private: row.private,
  language: row.language ?? null,
  htmlUrl: row.htmlUrl,
  pushedAt: row.pushedAt ?? null,
  addedAt: row.addedAt,
  installCommand: row.installCommand ?? null,
  testCommand: row.testCommand ?? null,
  sandboxSize: row.sandboxSize,
  allowedRoleIds: row.allowedRoleIds ?? [],
  secrets: secrets
    .map((secret) => ({
      _id: secret._id,
      name: secret.name,
      updatedAt: secret.updatedAt,
      minPermission: secret.minPermission,
    }))
    .sort((a, b) => a.name.localeCompare(b.name)),
  setup: toSetupView(row, secrets),
});

/** Everything the Repositories page needs, or null without an active workspace. */
export const overview = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      configured: v.boolean(),
      runtimeConfigured: v.boolean(),
      canManage: v.boolean(),
      installations: v.array(installationView),
      repositories: v.array(repositoryView),
    })
  ),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return null;
    }
    const organizationId = current.access.organization.id;
    const installations = await ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_INSTALLATIONS);
    const repositories = await ctx.db
      .query("repositories")
      .withIndex("by_organizationId_and_githubRepoId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_REPOSITORIES);
    const secretRows = await ctx.db
      .query("repositorySecrets")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_SECRET_ROWS);
    const secretsByRepo = new Map<
      Id<"repositories">,
      Doc<"repositorySecrets">[]
    >();
    for (const row of secretRows) {
      const list = secretsByRepo.get(row.repositoryId) ?? [];
      list.push(row);
      secretsByRepo.set(row.repositoryId, list);
    }
    return {
      configured: githubAppConfig() !== null,
      runtimeConfigured: workerConfigured(),
      canManage: hasCapability(current.permissions, "integration:manage"),
      installations: installations
        .sort((a, b) => a.connectedAt - b.connectedAt)
        .map(toInstallationView),
      repositories: repositories
        .sort((a, b) => a.fullName.localeCompare(b.fullName))
        .map((row) => toRepositoryView(row, secretsByRepo.get(row._id) ?? [])),
    };
  },
});

/**
 * What a pasted GitHub repository URL (or `owner/name`) is to this
 * workspace. `not_connected` with `installed`: the App is on that account,
 * so the repository can be added from the picker (githubApp.listAvailable),
 * and `installUrl` is GitHub's page to give the App access to it. Without
 * `installed` there is no URL to hand out here (null): installing needs a
 * one-shot state, which githubApp.startInstall creates. Never says whether
 * a repository exists on GitHub.
 */
export const resolveUrl = query({
  args: { url: v.string() },
  returns: v.union(
    v.object({
      status: v.literal("connected"),
      repositoryId: v.id("repositories"),
    }),
    v.object({
      status: v.literal("not_connected"),
      owner: v.string(),
      name: v.string(),
      installed: v.boolean(),
      installUrl: v.union(v.string(), v.null()),
    }),
    v.object({ status: v.literal("invalid") })
  ),
  handler: async (ctx, { url }) => {
    const current = await resolveActive(ctx);
    const parsed = parseRepoUrl(url);
    if (!(current?.access && parsed)) {
      return { status: "invalid" as const };
    }
    const organizationId = current.access.organization.id;
    const fullName = `${parsed.owner}/${parsed.name}`.toLowerCase();
    const repository = (await workspaceRepositories(ctx, organizationId)).find(
      (row) => row.fullName.toLowerCase() === fullName
    );
    if (repository) {
      return { status: "connected" as const, repositoryId: repository._id };
    }
    const installations = await ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_INSTALLATIONS);
    const installation = installations.find(
      (row) => row.accountLogin.toLowerCase() === parsed.owner.toLowerCase()
    );
    return {
      status: "not_connected" as const,
      ...parsed,
      installed: installation !== undefined,
      installUrl: installation ? installationManageUrl(installation) : null,
    };
  },
});

const requireRepository = async (
  ctx: MutationCtx,
  repositoryId: Id<"repositories">
) => {
  const current = await requirePermission(ctx, MANAGE);
  const row = await ctx.db.get("repositories", repositoryId);
  if (!row || row.organizationId !== current.access.organization.id) {
    throw new ConvexError("Repository not found.");
  }
  return row;
};

const cleanCommand = (value: string | null) => {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length > MAX_COMMAND_LENGTH) {
    throw new ConvexError(
      `Commands can be at most ${MAX_COMMAND_LENGTH} characters.`
    );
  }
  return trimmed === "" ? undefined : trimmed;
};

export interface RepositorySettingsPatch {
  // Empty = any agent role may work on the repository.
  allowedRoleIds?: Id<"agentRoles">[];
  installCommand?: string | null;
  sandboxSize?: Doc<"repositories">["sandboxSize"];
  testCommand?: string | null;
}

/** Checks role ids for `allowedRoleIds` (unique, capped, active roles of the workspace). */
export const checkAllowedRoles = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  ids: readonly Id<"agentRoles">[]
): Promise<Id<"agentRoles">[]> => {
  const allowedRoleIds = [...new Set(ids)];
  if (allowedRoleIds.length > MAX_ALLOWED_ROLES) {
    throw new ConvexError(`Pick at most ${MAX_ALLOWED_ROLES} roles.`);
  }
  const roles = await Promise.all(
    allowedRoleIds.map((id) => ctx.db.get("agentRoles", id))
  );
  for (const role of roles) {
    if (
      !role ||
      role.organizationId !== organizationId ||
      role.archivedAt !== undefined
    ) {
      throw new ConvexError("One of the selected roles no longer exists.");
    }
  }
  return allowedRoleIds;
};

/**
 * Applies a partial settings patch (omitted = unchanged). Shared by
 * `updateSettings` and the Handoff tools; the caller checked access.
 */
export const updateRepositorySettings = async (
  ctx: MutationCtx,
  row: Doc<"repositories">,
  patch: RepositorySettingsPatch
): Promise<void> => {
  const fields: Partial<Doc<"repositories">> = { updatedAt: Date.now() };
  if (patch.installCommand !== undefined) {
    fields.installCommand = cleanCommand(patch.installCommand);
  }
  if (patch.testCommand !== undefined) {
    fields.testCommand = cleanCommand(patch.testCommand);
  }
  if (patch.sandboxSize !== undefined) {
    fields.sandboxSize = patch.sandboxSize;
  }
  if (patch.allowedRoleIds !== undefined) {
    const allowed = await checkAllowedRoles(
      ctx,
      row.organizationId,
      patch.allowedRoleIds
    );
    fields.allowedRoleIds = allowed.length > 0 ? allowed : undefined;
  }
  await ctx.db.patch("repositories", row._id, fields);
};

/** Sandbox setup used when an agent run clones this repository. */
export const updateSettings = mutation({
  args: {
    repositoryId: v.id("repositories"),
    installCommand: v.union(v.string(), v.null()),
    testCommand: v.union(v.string(), v.null()),
    sandboxSize: sandboxSizeValidator,
    // Empty = any agent role may work on the repository.
    allowedRoleIds: v.array(v.id("agentRoles")),
  },
  returns: v.null(),
  handler: async (ctx, { repositoryId, ...patch }) => {
    const row = await requireRepository(ctx, repositoryId);
    await updateRepositorySettings(ctx, row, patch);
    return null;
  },
});

// ---- Local folders (desktop app) ------------------------------------------------------

/** Owner part of a local folder's `fullName` (`local/<folder>`). */
export const LOCAL_OWNER = "local";
const MAX_LOCAL_NAME_LENGTH = 100;
const UNSAFE_NAME_CHARS = /[^A-Za-z0-9_.-]+/gu;
const EDGE_DOTS_DASHES = /^[.-]+|[.-]+$/gu;

/** `[A-Za-z0-9_.-]` name from a folder name: `My App (v2)` -> `My-App-v2`. */
export const localRepoSlug = (folderName: string): string => {
  const slug = folderName
    .replace(UNSAFE_NAME_CHARS, "-")
    .replace(EDGE_DOTS_DASHES, "")
    .slice(0, MAX_LOCAL_NAME_LENGTH);
  return slug === "" ? "repository" : slug;
};

const WINDOWS_DRIVE_PATH = /^[A-Za-z]:\//u;

/** Windows paths are case-insensitive: `C:/Users/Me` is `c:/users/me`. */
const samePath = (a: string, b: string): boolean =>
  WINDOWS_DRIVE_PATH.test(a) ? a.toLowerCase() === b.toLowerCase() : a === b;

const addLocalResult = v.union(
  v.object({
    ok: v.literal(true),
    repositoryId: v.id("repositories"),
    alreadyAdded: v.boolean(),
  }),
  v.object({
    ok: v.literal(false),
    /** `not_a_repo`: offer to retry with `initGit` (git init + first commit). */
    code: v.string(),
    message: v.string(),
  })
);

/**
 * Adds a git folder on this computer as a repository (desktop app only).
 * The local runtime checks the path (absolute, a git work tree with a
 * commit and a checked-out branch); with `initGit` a plain folder gets
 * `git init` and a first commit. Agents clone it through its file:// URL
 * and push their `handoff/` branches back into it. Never changes files
 * otherwise.
 */
export const addLocal = action({
  args: { path: v.string(), initGit: v.optional(v.boolean()) },
  returns: addLocalResult,
  handler: async (ctx, { path, initGit }) => {
    if (env.HANDOFF_DESKTOP !== "1") {
      throw new ConvexError(
        "Local folders are only available in the desktop app."
      );
    }
    const viewer: {
      canManage: boolean;
      organizationId: string;
      userId: string;
    } | null = await ctx.runQuery(internal.repositories.viewer, {});
    if (!viewer) {
      throw new ConvexError("No active workspace.");
    }
    if (!viewer.canManage) {
      throw new ConvexError(
        "You don't have permission to manage repositories."
      );
    }
    if (!workerConfigured()) {
      throw new ConvexError(
        "The local runtime isn't running yet. Try again in a moment."
      );
    }
    let inspected: Awaited<ReturnType<typeof inspectLocalRepoRequest>>;
    try {
      inspected = await inspectLocalRepoRequest({
        path,
        initGit: initGit === true,
      });
    } catch (error) {
      // The runtime didn't answer: say why, as a result the dialog shows.
      return {
        ok: false as const,
        code: "unavailable",
        message: attemptErrorOf(error).message,
      };
    }
    if (!inspected.ok) {
      return inspected;
    }
    const added: { alreadyAdded: boolean; repositoryId: Id<"repositories"> } =
      await ctx.runMutation(internal.repositories.insertLocalRepository, {
        organizationId: viewer.organizationId,
        userId: viewer.userId,
        path: inspected.path,
        branch: inspected.branch,
        folderName: inspected.name,
        cloneUrl: inspected.cloneUrl,
        direct: inspected.direct,
      });
    return { ok: true as const, ...added };
  },
});

const pickLocalFolderResult = v.union(
  v.object({ ok: v.literal(true), path: v.string() }),
  v.object({
    ok: v.literal(false),
    /** `cancelled` (closed the dialog) or `unavailable` (type the path). */
    code: v.string(),
    message: v.string(),
  })
);

/**
 * Opens the native "choose a folder" dialog on this computer (desktop app
 * only) for Add a folder when the window has no picker of its own. Only
 * returns the path; addLocal adds it.
 */
export const pickLocalFolder = action({
  args: {},
  returns: pickLocalFolderResult,
  handler: async (ctx) => {
    if (env.HANDOFF_DESKTOP !== "1") {
      throw new ConvexError(
        "Local folders are only available in the desktop app."
      );
    }
    const viewer: { canManage: boolean } | null = await ctx.runQuery(
      internal.repositories.viewer,
      {}
    );
    if (!viewer) {
      throw new ConvexError("No active workspace.");
    }
    if (!viewer.canManage) {
      throw new ConvexError(
        "You don't have permission to manage repositories."
      );
    }
    if (!workerConfigured()) {
      throw new ConvexError(
        "The local runtime isn't running yet. Try again in a moment."
      );
    }
    try {
      return await pickLocalFolderRequest("Choose a project folder");
    } catch (error) {
      return {
        ok: false as const,
        code: "unavailable",
        message: `${attemptErrorOf(error).message} Type the folder's path instead.`,
      };
    }
  },
});

/** The folder on this computer behind a local repository, for the viewer. */
export const localFolderPath = internalQuery({
  args: { fullName: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, args) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return null;
    }
    const rows = await workspaceRepositories(
      ctx,
      current.access.organization.id
    );
    const row = rows.find(
      (item) =>
        isLocalRepository(item) &&
        item.fullName.toLowerCase() === args.fullName.toLowerCase()
    );
    return row?.localPath ?? null;
  },
});

/**
 * "Open folder" (desktop app only): shows a local repository's folder in the
 * computer's file manager. Any member may; it only opens a window.
 */
export const openLocalFolder = action({
  args: { fullName: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({ ok: v.literal(false), message: v.string() })
  ),
  handler: async (ctx, args) => {
    if (env.HANDOFF_DESKTOP !== "1") {
      throw new ConvexError(
        "Local folders are only available in the desktop app."
      );
    }
    const path: string | null = await ctx.runQuery(
      internal.repositories.localFolderPath,
      { fullName: args.fullName }
    );
    if (!path) {
      return { ok: false as const, message: "That folder isn't in Handoff." };
    }
    if (!workerConfigured()) {
      return {
        ok: false as const,
        message: "The local runtime isn't running yet. Try again in a moment.",
      };
    }
    try {
      const result = await openLocalFolderRequest(path);
      return result.ok
        ? { ok: true as const }
        : { ok: false as const, message: result.message };
    } catch (error) {
      return { ok: false as const, message: attemptErrorOf(error).message };
    }
  },
});

/** Inserts a checked local folder (once per path) with a unique `local/<name>`. */
export const insertLocalRepository = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    path: v.string(),
    branch: v.string(),
    folderName: v.string(),
    cloneUrl: v.string(),
    /** No git: agents work in the folder itself (no branches). */
    direct: v.optional(v.boolean()),
  },
  returns: v.object({
    repositoryId: v.id("repositories"),
    alreadyAdded: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const rows = await workspaceRepositories(ctx, args.organizationId);
    const existing = rows.find(
      (row) =>
        isLocalRepository(row) &&
        row.localPath !== undefined &&
        samePath(row.localPath, args.path)
    );
    const direct = args.direct === true;
    if (existing) {
      // The person set up git there since (or removed it): follow the folder.
      if (isDirectFolder(existing) !== direct) {
        await ctx.db.patch("repositories", existing._id, {
          localMode: direct ? "direct" : undefined,
          defaultBranch: args.branch,
          cloneUrl: args.cloneUrl,
          htmlUrl: args.cloneUrl,
          updatedAt: Date.now(),
        });
      }
      return { repositoryId: existing._id, alreadyAdded: true };
    }
    if (rows.length >= MAX_REPOSITORIES) {
      throw new ConvexError(
        `A workspace can have at most ${MAX_REPOSITORIES} repositories.`
      );
    }
    const taken = new Set(rows.map((row) => row.fullName.toLowerCase()));
    const slug = localRepoSlug(args.folderName);
    let name = slug;
    for (let n = 2; taken.has(`${LOCAL_OWNER}/${name}`.toLowerCase()); n += 1) {
      name = `${slug}-${n}`;
    }
    const now = Date.now();
    const repositoryId = await ctx.db.insert("repositories", {
      organizationId: args.organizationId,
      kind: "local",
      localPath: args.path,
      ...(direct ? { localMode: "direct" as const } : {}),
      owner: LOCAL_OWNER,
      name,
      fullName: `${LOCAL_OWNER}/${name}`,
      defaultBranch: args.branch,
      private: true,
      htmlUrl: args.cloneUrl,
      cloneUrl: args.cloneUrl,
      addedBy: args.userId,
      addedAt: now,
      updatedAt: now,
      sandboxSize: "medium",
    });
    return { repositoryId, alreadyAdded: false };
  },
});

/** Removes a repository from the workspace (nothing changes on GitHub). */
export const remove = mutation({
  args: { repositoryId: v.id("repositories") },
  returns: v.null(),
  handler: async (ctx, { repositoryId }) => {
    const row = await requireRepository(ctx, repositoryId);
    await deleteRepository(ctx, row._id);
    return null;
  },
});

const validateSecretName = (raw: string) => {
  const name = raw.trim();
  if (!SECRET_NAME.test(name) || name.length > MAX_SECRET_NAME_LENGTH) {
    throw new ConvexError(
      "Use UPPER_SNAKE_CASE names: letters, digits and underscores, not starting with a digit."
    );
  }
  if (RESERVED_SECRET_NAMES.has(name) || name.startsWith("HANDOFF_")) {
    throw new ConvexError(
      `${name} is set by the sandbox and can't be overridden.`
    );
  }
  return name;
};

/**
 * Creates or replaces an environment secret for agent runs on a repository.
 * An action because encryption needs real randomness (integrationCrypto.ts).
 */
export const setSecret = action({
  args: {
    repositoryId: v.id("repositories"),
    name: v.string(),
    value: v.string(),
    minPermission: v.optional(minPermissionValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const name = validateSecretName(args.name);
    if (args.value.length === 0) {
      throw new ConvexError("Enter a value.");
    }
    if (args.value.length > MAX_SECRET_VALUE_LENGTH) {
      throw new ConvexError("That value is too long (16 KB max).");
    }
    const valueEnc = await encryptSecret(args.value);
    await ctx.runMutation(internal.repositories.saveSecret, {
      repositoryId: args.repositoryId,
      name,
      valueEnc,
      minPermission: args.minPermission,
    });
    return null;
  },
});

export const saveSecret = internalMutation({
  args: {
    repositoryId: v.id("repositories"),
    name: v.string(),
    valueEnc: v.string(),
    minPermission: v.optional(minPermissionValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await requireRepository(ctx, args.repositoryId);
    const current = await requirePermission(ctx, MANAGE);
    const now = Date.now();
    const existing = await ctx.db
      .query("repositorySecrets")
      .withIndex("by_repositoryId_and_name", (q) =>
        q.eq("repositoryId", row._id).eq("name", args.name)
      )
      .unique();
    if (existing) {
      await ctx.db.patch("repositorySecrets", existing._id, {
        valueEnc: args.valueEnc,
        keyVersion: INTEGRATION_KEY_VERSION,
        updatedBy: current.userId,
        updatedAt: now,
        // Omitted keeps the stored level (including "unset").
        ...(args.minPermission ? { minPermission: args.minPermission } : {}),
      });
      return null;
    }
    const count = await ctx.db
      .query("repositorySecrets")
      .withIndex("by_repositoryId_and_name", (q) =>
        q.eq("repositoryId", row._id)
      )
      .take(MAX_SECRETS_PER_REPO);
    if (count.length >= MAX_SECRETS_PER_REPO) {
      throw new ConvexError(
        `A repository can have at most ${MAX_SECRETS_PER_REPO} secrets.`
      );
    }
    await ctx.db.insert("repositorySecrets", {
      organizationId: row.organizationId,
      repositoryId: row._id,
      name: args.name,
      valueEnc: args.valueEnc,
      keyVersion: INTEGRATION_KEY_VERSION,
      updatedBy: current.userId,
      updatedAt: now,
      minPermission: args.minPermission ?? DEFAULT_SECRET_MIN_PERMISSION,
    });
    return null;
  },
});

export const removeSecret = mutation({
  args: { secretId: v.id("repositorySecrets") },
  returns: v.null(),
  handler: async (ctx, { secretId }) => {
    const current = await requirePermission(ctx, MANAGE);
    const row = await ctx.db.get("repositorySecrets", secretId);
    if (!row || row.organizationId !== current.access.organization.id) {
      throw new ConvexError("Secret not found.");
    }
    await ctx.db.delete("repositorySecrets", secretId);
    return null;
  },
});

/**
 * Unlinks a GitHub account from the workspace and removes its repositories.
 * The App stays installed on GitHub (uninstall it from manageUrl).
 */
export const disconnectInstallation = mutation({
  args: { installationId: v.id("githubInstallations") },
  returns: v.null(),
  handler: async (ctx, { installationId }) => {
    const current = await requirePermission(ctx, MANAGE);
    const row = await ctx.db.get("githubInstallations", installationId);
    if (!row || row.organizationId !== current.access.organization.id) {
      throw new ConvexError("GitHub account not found.");
    }
    await deleteInstallationRepositories(ctx, row._id);
    await ctx.db.delete("githubInstallations", row._id);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Internal: used by githubApp.ts actions and the /github/setup HTTP action.

export const viewer = internalQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      userId: v.string(),
      organizationId: v.string(),
      canManage: v.boolean(),
    })
  ),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return null;
    }
    return {
      userId: current.userId,
      organizationId: current.access.organization.id,
      canManage: hasCapability(current.permissions, "integration:manage"),
    };
  },
});

/** The workspace's installations plus the GitHub repo ids it has already added. */
export const workspaceState = internalQuery({
  args: { organizationId: v.string() },
  returns: v.object({
    installations: v.array(
      v.object({
        _id: v.id("githubInstallations"),
        installationId: v.number(),
        accountLogin: v.string(),
        accountType: githubAccountTypeValidator,
        accountAvatarUrl: v.union(v.string(), v.null()),
        suspended: v.boolean(),
      })
    ),
    addedRepoIds: v.array(v.number()),
  }),
  handler: async (ctx, { organizationId }) => {
    const installations = await ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_INSTALLATIONS);
    const repositories = await ctx.db
      .query("repositories")
      .withIndex("by_organizationId_and_githubRepoId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_REPOSITORIES);
    return {
      installations: installations.map((row) => ({
        _id: row._id,
        installationId: row.installationId,
        accountLogin: row.accountLogin,
        accountType: row.accountType,
        accountAvatarUrl: row.accountAvatarUrl ?? null,
        suspended: row.suspendedAt !== undefined,
      })),
      addedRepoIds: repositories.flatMap((row) =>
        row.githubRepoId === undefined ? [] : [row.githubRepoId]
      ),
    };
  },
});

export const createSetupRequest = internalMutation({
  args: { state: v.string(), organizationId: v.string(), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const id = await ctx.db.insert("githubSetupRequests", {
      ...args,
      expiresAt: Date.now() + SETUP_REQUEST_TTL_MS,
    });
    await ctx.scheduler.runAfter(
      SETUP_REQUEST_TTL_MS,
      internal.repositories.expireSetupRequest,
      { id }
    );
    return null;
  },
});

/** One-shot: returns the request's workspace and user and deletes it (null if unknown or expired). */
export const consumeSetupRequest = internalMutation({
  args: { state: v.string() },
  returns: v.union(
    v.null(),
    v.object({ organizationId: v.string(), userId: v.string() })
  ),
  handler: async (ctx, { state }) => {
    const row = await ctx.db
      .query("githubSetupRequests")
      .withIndex("by_state", (q) => q.eq("state", state))
      .unique();
    if (!row) {
      return null;
    }
    await ctx.db.delete("githubSetupRequests", row._id);
    if (row.expiresAt < Date.now()) {
      return null;
    }
    return { organizationId: row.organizationId, userId: row.userId };
  },
});

export const expireSetupRequest = internalMutation({
  args: { id: v.id("githubSetupRequests") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get("githubSetupRequests", id);
    if (row) {
      await ctx.db.delete("githubSetupRequests", id);
    }
    return null;
  },
});

const installationFieldsArgs = {
  installationId: v.number(),
  accountLogin: v.string(),
  accountType: githubAccountTypeValidator,
  accountAvatarUrl: v.optional(v.string()),
  repositorySelection: repositorySelectionValidator,
  suspendedAt: v.optional(v.number()),
};

/** Links (or refreshes) a verified installation to a workspace. */
export const saveInstallation = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    ...installationFieldsArgs,
  },
  returns: v.id("githubInstallations"),
  handler: async (ctx, { organizationId, userId, ...fields }) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("installationId", fields.installationId)
      )
      .unique();
    if (existing) {
      await ctx.db.patch("githubInstallations", existing._id, {
        ...fields,
        updatedAt: now,
      });
      return existing._id;
    }
    const id = await ctx.db.insert("githubInstallations", {
      organizationId,
      ...fields,
      connectedBy: userId,
      connectedAt: now,
      updatedAt: now,
    });
    // GitHub signal sources added before the App was installed are set up now.
    const waiting = await ctx.db
      .query("signalSources")
      .withIndex("by_organizationId_and_kind", (q) =>
        q.eq("organizationId", organizationId).eq("kind", "github")
      )
      .take(MAX_GITHUB_SOURCES);
    await Promise.all(
      waiting
        .filter((source) => source.status === "needs-setup")
        .map((source) =>
          ctx.db.patch("signalSources", source._id, { status: "active" })
        )
    );
    return id;
  },
});

/** Refreshes account metadata / suspension seen while talking to GitHub. */
export const refreshInstallation = internalMutation({
  args: { id: v.id("githubInstallations"), ...installationFieldsArgs },
  returns: v.null(),
  handler: async (ctx, { id, ...fields }) => {
    const row = await ctx.db.get("githubInstallations", id);
    if (row) {
      await ctx.db.replace("githubInstallations", id, {
        ...row,
        ...fields,
        updatedAt: Date.now(),
      });
    }
    return null;
  },
});

const repoArgs = v.object({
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
});

/** Inserts repositories verified against GitHub; refreshes metadata of ones already added. */
export const insertRepositories = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    installationId: v.id("githubInstallations"),
    repos: v.array(repoArgs),
  },
  returns: v.number(),
  handler: async (ctx, { organizationId, userId, installationId, repos }) => {
    const installation = await ctx.db.get(
      "githubInstallations",
      installationId
    );
    if (!installation || installation.organizationId !== organizationId) {
      throw new ConvexError("GitHub account not found.");
    }
    const now = Date.now();
    const results = await Promise.all(
      repos.map(async (repo) => {
        const existing = await ctx.db
          .query("repositories")
          .withIndex("by_organizationId_and_githubRepoId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("githubRepoId", repo.githubRepoId)
          )
          .first();
        if (existing) {
          await ctx.db.patch("repositories", existing._id, {
            ...repo,
            installationId,
            updatedAt: now,
          });
          return 0;
        }
        await ctx.db.insert("repositories", {
          organizationId,
          installationId,
          ...repo,
          addedBy: userId,
          addedAt: now,
          updatedAt: now,
          sandboxSize: "medium",
        });
        return 1;
      })
    );
    return results.reduce<number>((sum, value) => sum + value, 0);
  },
});

/**
 * Picks the workspace's installations whose repo metadata is older than
 * `minAgeMs` and stamps them as synced now, so concurrent page opens don't
 * all call GitHub (githubApp.refreshRepositories).
 */
export const claimRepoSync = internalMutation({
  args: { organizationId: v.string(), minAgeMs: v.number() },
  returns: v.array(
    v.object({
      _id: v.id("githubInstallations"),
      installationId: v.number(),
    })
  ),
  handler: async (ctx, { organizationId, minAgeMs }) => {
    const now = Date.now();
    const installations = await ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_INSTALLATIONS);
    const due = installations.filter(
      (row) =>
        row.suspendedAt === undefined &&
        (row.reposSyncedAt === undefined || now - row.reposSyncedAt >= minAgeMs)
    );
    await Promise.all(
      due.map((row) =>
        ctx.db.patch("githubInstallations", row._id, { reposSyncedAt: now })
      )
    );
    return due.map((row) => ({
      _id: row._id,
      installationId: row.installationId,
    }));
  },
});

const metadataKeys = [
  "owner",
  "name",
  "fullName",
  "description",
  "defaultBranch",
  "private",
  "language",
  "htmlUrl",
  "cloneUrl",
  "pushedAt",
] as const;

/** Updates GitHub metadata of repositories the workspace already added (never inserts). */
export const syncRepositoryMetadata = internalMutation({
  args: {
    organizationId: v.string(),
    installationId: v.id("githubInstallations"),
    repos: v.array(repoArgs),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, installationId, repos }) => {
    await Promise.all(
      repos.map(async (repo) => {
        const existing = await ctx.db
          .query("repositories")
          .withIndex("by_organizationId_and_githubRepoId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("githubRepoId", repo.githubRepoId)
          )
          .first();
        if (!existing || existing.installationId !== installationId) {
          return;
        }
        const changed = metadataKeys.some((key) => existing[key] !== repo[key]);
        if (!changed) {
          return;
        }
        await ctx.db.patch("repositories", existing._id, {
          owner: repo.owner,
          name: repo.name,
          fullName: repo.fullName,
          description: repo.description,
          defaultBranch: repo.defaultBranch,
          private: repo.private,
          language: repo.language,
          htmlUrl: repo.htmlUrl,
          cloneUrl: repo.cloneUrl,
          pushedAt: repo.pushedAt,
        });
      })
    );
    return null;
  },
});
