import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { action, env } from "./_generated/server";
import type { GithubAppConfig, GithubInstallation, GithubRepo } from "./github";
import {
  exchangeUserCode,
  fetchInstallation,
  fetchTokenUserAvatar,
  findUserInstallation,
  GithubApiError,
  githubAppConfig,
  installationManageUrl,
  installationToken,
  installUrl,
  listInstallationRepos,
  requireGithubAppConfig,
  revokeUserToken,
} from "./github";
import { githubAccountTypeValidator } from "./githubModel";
import { randomToken } from "./integrationCrypto";

/** The desktop app's host serves the GitHub App manifest flow here. */
const DESKTOP_GITHUB_SETUP_URL = "http://127.0.0.1:14337/desktop/github/setup";

// Connecting GitHub (App install + verified setup callback) and picking
// repositories. Data lives in repositories.ts.
//
// Install flow: startInstall stores a one-shot `state` for (workspace, user)
// and returns GitHub's install URL. With "Request user authorization during
// installation" on, GitHub sends the browser to GET /github/setup with
// `installation_id`, `code` and our `state`. We exchange the code for a user
// token and only link the installation if that user can actually access it
// (GET /user/installations), so nobody can bind someone else's installation
// by guessing its id.

export const GITHUB_SETUP_PATH = "/github/setup";
const MAX_ADD = 50;

interface Viewer {
  canManage: boolean;
  organizationId: string;
  userId: string;
}

interface WorkspaceState {
  addedRepoIds: number[];
  installations: Array<{
    _id: Id<"githubInstallations">;
    accountAvatarUrl: string | null;
    accountLogin: string;
    accountType: "User" | "Organization";
    installationId: number;
    suspended: boolean;
  }>;
}

const requireManager = async (ctx: ActionCtx): Promise<Viewer> => {
  const viewer: Viewer | null = await ctx.runQuery(
    internal.repositories.viewer,
    {}
  );
  if (!viewer) {
    throw new ConvexError("No active workspace.");
  }
  if (!viewer.canManage) {
    throw new ConvexError("You don't have permission to manage repositories.");
  }
  return viewer;
};

const githubErrorMessage = (error: unknown, accountLogin: string) => {
  if (error instanceof GithubApiError) {
    if (error.status === 404) {
      return `The Handoff app is no longer installed on ${accountLogin}. Disconnect it or install it again.`;
    }
    if (error.status === 403) {
      return `GitHub denied access to ${accountLogin} (the installation may be suspended).`;
    }
  }
  return `Couldn't load repositories from ${accountLogin}. Try again.`;
};

const accountFailure = (error: unknown, accountLogin: string) => {
  const failure = new ConvexError(githubErrorMessage(error, accountLogin));
  failure.cause = error;
  return failure;
};

/** Returns GitHub's install URL for the active workspace. */
export const startInstall = action({
  args: {},
  returns: v.object({
    /** Open in the system browser and stay here (desktop first-time setup). */
    external: v.optional(v.literal(true)),
    url: v.string(),
  }),
  handler: async (ctx) => {
    const viewer = await requireManager(ctx);
    if (env.HANDOFF_DESKTOP === "1" && !githubAppConfig()) {
      return { external: true as const, url: DESKTOP_GITHUB_SETUP_URL };
    }
    const config = requireGithubAppConfig();
    const state = randomToken();
    await ctx.runMutation(internal.repositories.createSetupRequest, {
      state,
      organizationId: viewer.organizationId,
      userId: viewer.userId,
    });
    return { url: installUrl(config, state) };
  },
});

const pickerRepo = v.object({
  githubRepoId: v.number(),
  fullName: v.string(),
  owner: v.string(),
  name: v.string(),
  description: v.union(v.string(), v.null()),
  private: v.boolean(),
  language: v.union(v.string(), v.null()),
  pushedAt: v.union(v.number(), v.null()),
  added: v.boolean(),
});

const syncInstallation = async (
  ctx: ActionCtx,
  config: GithubAppConfig,
  row: { _id: Id<"githubInstallations">; installationId: number }
) => {
  try {
    const fresh = await fetchInstallation(config, row.installationId);
    await ctx.runMutation(internal.repositories.refreshInstallation, {
      id: row._id,
      ...withoutUndefined(fresh),
    });
  } catch {
    // Metadata refresh is best-effort; the repo listing reports real errors.
  }
};

const withoutUndefined = (installation: GithubInstallation) => ({
  installationId: installation.installationId,
  accountLogin: installation.accountLogin,
  accountType: installation.accountType,
  repositorySelection: installation.repositorySelection,
  ...(installation.accountAvatarUrl
    ? { accountAvatarUrl: installation.accountAvatarUrl }
    : {}),
  ...(installation.suspendedAt === undefined
    ? {}
    : { suspendedAt: installation.suspendedAt }),
});

/** Repositories every connected GitHub account exposes to the App, for the picker. */
export const listAvailable = action({
  args: {},
  returns: v.object({
    accounts: v.array(
      v.object({
        installationId: v.id("githubInstallations"),
        accountLogin: v.string(),
        accountType: githubAccountTypeValidator,
        accountAvatarUrl: v.union(v.string(), v.null()),
        manageUrl: v.string(),
        error: v.union(v.string(), v.null()),
        repos: v.array(pickerRepo),
      })
    ),
  }),
  handler: async (ctx) => {
    const config = requireGithubAppConfig();
    const viewer = await requireManager(ctx);
    const state: WorkspaceState = await ctx.runQuery(
      internal.repositories.workspaceState,
      {
        organizationId: viewer.organizationId,
      }
    );
    const added = new Set(state.addedRepoIds);
    const accounts = await Promise.all(
      state.installations.map(async (row) => {
        const base = {
          installationId: row._id,
          accountLogin: row.accountLogin,
          accountType: row.accountType,
          accountAvatarUrl: row.accountAvatarUrl,
          manageUrl: installationManageUrl(row),
        };
        try {
          const token = await installationToken(config, row.installationId);
          const repos = await listInstallationRepos(token);
          await syncInstallation(ctx, config, row);
          return {
            ...base,
            error: null,
            repos: repos.map((repo) => ({
              githubRepoId: repo.githubRepoId,
              fullName: repo.fullName,
              owner: repo.owner,
              name: repo.name,
              description: repo.description ?? null,
              private: repo.private,
              language: repo.language ?? null,
              pushedAt: repo.pushedAt ?? null,
              added: added.has(repo.githubRepoId),
            })),
          };
        } catch (error) {
          return {
            ...base,
            error: githubErrorMessage(error, row.accountLogin),
            repos: [],
          };
        }
      })
    );
    return { accounts };
  },
});

const repoFields = (repo: GithubRepo) => ({
  githubRepoId: repo.githubRepoId,
  owner: repo.owner,
  name: repo.name,
  fullName: repo.fullName,
  defaultBranch: repo.defaultBranch,
  private: repo.private,
  htmlUrl: repo.htmlUrl,
  cloneUrl: repo.cloneUrl,
  ...(repo.description ? { description: repo.description } : {}),
  ...(repo.language ? { language: repo.language } : {}),
  ...(repo.pushedAt === undefined ? {} : { pushedAt: repo.pushedAt }),
});

/**
 * Adds repositories to the workspace. Only ids are trusted from the client:
 * each must be reachable by that installation on GitHub, and the stored
 * metadata comes from GitHub, not the caller.
 */
export const addRepositories = action({
  args: {
    repos: v.array(
      v.object({
        installationId: v.id("githubInstallations"),
        githubRepoId: v.number(),
      })
    ),
  },
  returns: v.object({ added: v.number() }),
  handler: async (ctx, args) => {
    if (args.repos.length === 0) {
      return { added: 0 };
    }
    if (args.repos.length > MAX_ADD) {
      throw new ConvexError(`Add at most ${MAX_ADD} repositories at a time.`);
    }
    const config = requireGithubAppConfig();
    const viewer = await requireManager(ctx);
    const state: WorkspaceState = await ctx.runQuery(
      internal.repositories.workspaceState,
      {
        organizationId: viewer.organizationId,
      }
    );
    const byId = new Map(state.installations.map((row) => [row._id, row]));
    const wanted = new Map<Id<"githubInstallations">, Set<number>>();
    for (const { installationId, githubRepoId } of args.repos) {
      if (!byId.has(installationId)) {
        throw new ConvexError("GitHub account not found.");
      }
      const ids = wanted.get(installationId) ?? new Set<number>();
      ids.add(githubRepoId);
      wanted.set(installationId, ids);
    }
    const counts: number[] = await Promise.all(
      [...wanted].map(async ([installationId, ids]): Promise<number> => {
        const row = byId.get(installationId);
        if (!row) {
          return 0;
        }
        let reachable: GithubRepo[];
        try {
          reachable = await listInstallationRepos(
            await installationToken(config, row.installationId)
          );
        } catch (error) {
          throw accountFailure(error, row.accountLogin);
        }
        const repos = reachable.filter((repo) => ids.has(repo.githubRepoId));
        if (repos.length < ids.size) {
          throw new ConvexError(
            `Some repositories are no longer accessible from ${row.accountLogin}. Refresh and try again.`
          );
        }
        const added: number = await ctx.runMutation(
          internal.repositories.insertRepositories,
          {
            organizationId: viewer.organizationId,
            userId: viewer.userId,
            installationId,
            repos: repos.map(repoFields),
          }
        );
        return added;
      })
    );
    return { added: counts.reduce((sum, value) => sum + value, 0) };
  },
});

/** Minimum time between two GitHub metadata refreshes of one installation. */
const REPO_SYNC_INTERVAL_MS = 60_000;

/**
 * Re-reads the added repositories' metadata (last push, default branch,
 * description, ...) from GitHub. Nothing else keeps it current (webhooks
 * don't touch it, and they don't reach a local dev backend), so the
 * Repositories page calls this when it opens. Open to every member: it only
 * refreshes public-to-the-workspace fields, throttled per installation.
 */
export const refreshRepositories = action({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const config = githubAppConfig();
    if (!config) {
      return null;
    }
    const viewer: Viewer | null = await ctx.runQuery(
      internal.repositories.viewer,
      {}
    );
    if (!viewer) {
      return null;
    }
    const due: Array<{
      _id: Id<"githubInstallations">;
      installationId: number;
    }> = await ctx.runMutation(internal.repositories.claimRepoSync, {
      organizationId: viewer.organizationId,
      minAgeMs: REPO_SYNC_INTERVAL_MS,
    });
    if (due.length === 0) {
      return null;
    }
    const state: WorkspaceState = await ctx.runQuery(
      internal.repositories.workspaceState,
      { organizationId: viewer.organizationId }
    );
    const added = new Set(state.addedRepoIds);
    await Promise.all(
      due.map(async (row) => {
        try {
          const repos = await listInstallationRepos(
            await installationToken(config, row.installationId)
          );
          await ctx.runMutation(internal.repositories.syncRepositoryMetadata, {
            organizationId: viewer.organizationId,
            installationId: row._id,
            repos: repos
              .filter((repo) => added.has(repo.githubRepoId))
              .map(repoFields),
          });
        } catch {
          // Best-effort: the page keeps the last known metadata.
        }
      })
    );
    return null;
  },
});

// ---------------------------------------------------------------------------
// GET /github/setup (HTTP action): GitHub's post-install redirect.

type SetupResult =
  | "connected"
  | "updated"
  | "cancelled"
  | "expired"
  | "denied"
  | "requested"
  | "failed";

const backToApp = (result: SetupResult) => {
  const url = new URL("/settings/connections", env.SITE_URL);
  if (result === "connected") {
    url.searchParams.set("github", "connected");
  } else if (result !== "updated") {
    url.searchParams.set("github", "error");
    url.searchParams.set("reason", result);
  }
  return new Response(null, {
    status: 302,
    headers: { Location: url.toString(), "Cache-Control": "no-store" },
  });
};

/**
 * Connecting GitHub is when we learn whose account and organization this is:
 * their pictures become the profile photo and workspace logo, unless someone
 * already chose one. Runs in the background; it never holds up connecting.
 */
const importPictures = async (
  ctx: ActionCtx,
  request: { organizationId: string; userId: string },
  installation: GithubInstallation,
  userToken: string
) => {
  const photo = await fetchTokenUserAvatar(userToken);
  if (photo) {
    await ctx.scheduler.runAfter(0, internal.avatars.importGithubPhoto, {
      userId: request.userId,
      url: photo,
    });
  }
  const { accountAvatarUrl, accountType } = installation;
  if (accountType === "Organization" && accountAvatarUrl) {
    await ctx.scheduler.runAfter(0, internal.workspaceLogo.discover, {
      organizationId: request.organizationId,
      githubAvatarUrl: accountAvatarUrl,
    });
  }
};

const linkInstallation = async (
  ctx: ActionCtx,
  config: GithubAppConfig,
  params: { code: string; installationId: number; state: string }
): Promise<SetupResult> => {
  const request = await ctx.runMutation(
    internal.repositories.consumeSetupRequest,
    { state: params.state }
  );
  if (!request) {
    return "expired";
  }
  const userToken = await exchangeUserCode(config, params.code);
  try {
    const installation = await findUserInstallation(
      userToken,
      params.installationId
    );
    if (!installation) {
      return "denied";
    }
    await ctx.runMutation(internal.repositories.saveInstallation, {
      organizationId: request.organizationId,
      userId: request.userId,
      ...withoutUndefined(installation),
    });
    await importPictures(ctx, request, installation, userToken);
    return "connected";
  } finally {
    await revokeUserToken(config, userToken);
  }
};

export const handleGithubSetup = async (ctx: ActionCtx, request: Request) => {
  const config = githubAppConfig();
  if (!config) {
    return backToApp("failed");
  }
  const params = new URL(request.url).searchParams;
  const setupAction = params.get("setup_action");
  const state = params.get("state");
  const code = params.get("code");
  const installationId = Number(params.get("installation_id"));
  if (setupAction === "request") {
    return backToApp("requested");
  }
  if (params.get("error") === "access_denied") {
    return backToApp("cancelled");
  }
  if (!(state && code && Number.isSafeInteger(installationId))) {
    // Changing repository access from GitHub's settings (setup_action=update)
    // arrives without our state; nothing to link, just go back to the app.
    return backToApp(setupAction === "update" ? "updated" : "failed");
  }
  try {
    return backToApp(
      await linkInstallation(ctx, config, { code, installationId, state })
    );
  } catch (error) {
    console.error("GitHub setup failed", error);
    return backToApp("failed");
  }
};
