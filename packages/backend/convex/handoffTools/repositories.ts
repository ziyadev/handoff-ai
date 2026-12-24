import { z } from "zod";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { cancelPrep, startPrep } from "../repoPrep";
import {
  checkAllowedRoles,
  toSetupView,
  updateRepositorySettings,
} from "../repositories";
import { activeRoles } from "../teamModel";
import { handoffError } from "./actor";
import { actionTool, readTool, targetId, writeTool } from "./define";
import { resolveRepository, resolveRoles, workspaceRepos } from "./refs";
import { repoRef, roleRef } from "./schemas";
import type { ToolScope } from "./types";

// Workspace repositories: setup, which roles may work on them, sandbox prep.
// Secrets are never read or written here (names only).

const MAX_SECRETS = 100;

const repoSecretNames = async (
  ctx: QueryCtx,
  repositoryId: Id<"repositories">
) =>
  (
    await ctx.db
      .query("repositorySecrets")
      .withIndex("by_repositoryId_and_name", (q) =>
        q.eq("repositoryId", repositoryId)
      )
      .take(MAX_SECRETS)
  ).map((row) => row.name);

const roleSlugs = async (ctx: QueryCtx, organizationId: string) =>
  new Map(
    (await activeRoles(ctx, organizationId)).map((role) => [
      role._id,
      role.slug,
    ])
  );

const allowedLabel = (
  repo: Doc<"repositories">,
  slugs: Map<Id<"agentRoles">, string>
): string[] | "any" => {
  const ids = repo.allowedRoleIds ?? [];
  return ids.length === 0
    ? "any"
    : ids.flatMap((id) => {
        const slug = slugs.get(id);
        return slug ? [slug] : [];
      });
};

const repoSummary = (
  repo: Doc<"repositories">,
  slugs: Map<Id<"agentRoles">, string>
) => ({
  fullName: repo.fullName,
  defaultBranch: repo.defaultBranch,
  private: repo.private,
  installCommand: repo.installCommand ?? null,
  testCommand: repo.testCommand ?? null,
  sandboxSize: repo.sandboxSize,
  allowedRoles: allowedLabel(repo, slugs),
  prep: repo.prep?.status ?? null,
});

export const reposList = readTool({
  name: "repos_list",
  area: "repos",
  title: "List repositories",
  description:
    "Repositories of the workspace: setup commands, sandbox size, which roles may work on each, prep status.",
  capability: "member",
  input: z.object({}),
  read: async (ctx, scope) => {
    const [repos, slugs] = await Promise.all([
      workspaceRepos(ctx, scope.organizationId),
      roleSlugs(ctx, scope.organizationId),
    ]);
    return {
      repositories: repos
        .sort((a, b) => a.fullName.localeCompare(b.fullName))
        .map((repo) => repoSummary(repo, slugs)),
    };
  },
});

export const reposGet = readTool({
  name: "repos_get",
  area: "repos",
  title: "Get a repository",
  description:
    "One repository: setup, allowed roles, sandbox snapshot state and the names (never values) of its secrets.",
  capability: "member",
  input: z.object({ repo: repoRef }),
  read: async (ctx, scope, input) => {
    const repo = await resolveRepository(ctx, scope.organizationId, input.repo);
    const [slugs, secretRows] = await Promise.all([
      roleSlugs(ctx, scope.organizationId),
      ctx.db
        .query("repositorySecrets")
        .withIndex("by_repositoryId_and_name", (q) =>
          q.eq("repositoryId", repo._id)
        )
        .take(MAX_SECRETS),
    ]);
    const setup = toSetupView(repo, secretRows);
    return {
      ...repoSummary(repo, slugs),
      description: repo.description ?? null,
      htmlUrl: repo.htmlUrl,
      // A folder on the desktop app's computer: no GitHub, PRs or CI.
      ...(repo.kind === "local"
        ? { kind: "local", localPath: repo.localPath ?? null }
        : {}),
      setup: {
        state: setup.state,
        error: setup.error,
        snapshotReadyAt: setup.snapshot?.readyAt ?? null,
      },
      secretNames: secretRows.map((row) => row.name).sort(),
      revision: repo.updatedAt,
    };
  },
});

const accessInput = z.object({
  repo: repoRef,
  mode: z
    .enum(["add", "remove", "set", "any"])
    .describe(
      "add/remove roles, set the exact list, or any = every role may work on it."
    ),
  roles: z.array(roleRef).max(50).optional(),
});

/** The new `allowedRoleIds` (empty = any role) and the labels for the diff. */
const accessChange = async (
  ctx: QueryCtx,
  scope: ToolScope,
  input: z.output<typeof accessInput>
) => {
  const repo = await resolveRepository(ctx, scope.organizationId, input.repo);
  const roles = await resolveRoles(
    ctx,
    scope.organizationId,
    input.roles ?? []
  );
  if (input.mode !== "any" && roles.length === 0) {
    throw handoffError("invalid", `Name the roles to ${input.mode}.`);
  }
  const current = repo.allowedRoleIds ?? [];
  const ids = roles.map((role) => role._id);
  let next: Id<"agentRoles">[];
  if (input.mode === "any") {
    next = [];
  } else if (input.mode === "set") {
    next = ids;
  } else if (input.mode === "add") {
    // Adding to "any" would narrow it: the new list is exactly these roles.
    next = [...new Set([...current, ...ids])];
  } else {
    if (current.length === 0) {
      throw handoffError(
        "invalid",
        `Every role may work on ${repo.fullName}. Use mode "set" with the roles that should.`
      );
    }
    next = current.filter((id) => !ids.includes(id));
    if (next.length === 0) {
      throw handoffError(
        "invalid",
        `That would leave no role restriction (any role). Use mode "any" to allow every role.`
      );
    }
  }
  const allowed = await checkAllowedRoles(ctx, scope.organizationId, next);
  const slugs = await roleSlugs(ctx, scope.organizationId);
  return {
    repo,
    allowed,
    before: allowedLabel(repo, slugs),
    after: allowedLabel({ ...repo, allowedRoleIds: allowed }, slugs),
  };
};

const listLabel = (value: string[] | "any") =>
  value === "any" ? "any role" : value.join(", ");

export const reposSetRoleAccess = writeTool({
  name: "repos_set_role_access",
  area: "repos",
  title: "Set which roles may work on a repository",
  description:
    'Allow or disallow agent roles on a repository: add, remove, set the exact list, or "any" (no restriction).',
  capability: "integration:manage",
  backs: ["repositories:updateSettings"],
  idempotent: true,
  input: accessInput,
  preview: async (ctx, scope, input) => {
    const change = await accessChange(ctx, scope, input);
    return {
      target: {
        kind: "repository",
        ref: change.repo.fullName,
        label: change.repo.fullName,
      },
      summary: `Let ${listLabel(change.after)} work on ${change.repo.fullName}`,
      before: { allowedRoles: change.before },
      after: { allowedRoles: change.after },
      revision: change.repo.updatedAt,
    };
  },
  apply: async (ctx, scope, input) => {
    const change = await accessChange(ctx, scope, input);
    await updateRepositorySettings(ctx, change.repo, {
      allowedRoleIds: change.allowed,
    });
    return { repo: change.repo.fullName, allowedRoles: change.after };
  },
});

const setupInput = z.object({
  repo: repoRef,
  installCommand: z
    .string()
    .max(500)
    .nullable()
    .optional()
    .describe("null clears it."),
  testCommand: z.string().max(500).nullable().optional(),
  sandboxSize: z.enum(["small", "medium", "large"]).optional(),
});

export const reposUpdateSetup = writeTool({
  name: "repos_update_setup",
  area: "repos",
  title: "Change a repository's sandbox setup",
  description:
    "Set the install command, test command or sandbox size agent runs use for a repository. Re-run repos_prepare after.",
  capability: "integration:manage",
  backs: ["repositories:updateSettings"],
  idempotent: true,
  input: setupInput,
  preview: async (ctx, scope, input) => {
    const repo = await resolveRepository(ctx, scope.organizationId, input.repo);
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const fields = {
      installCommand: input.installCommand,
      testCommand: input.testCommand,
      sandboxSize: input.sandboxSize,
    };
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) {
        before[key] = (repo as Record<string, unknown>)[key] ?? null;
        after[key] = value;
      }
    }
    if (Object.keys(after).length === 0) {
      throw handoffError(
        "invalid",
        "Pass installCommand, testCommand or sandboxSize."
      );
    }
    return {
      target: { kind: "repository", ref: repo.fullName, label: repo.fullName },
      summary: `Change ${Object.keys(after).join(", ")} of ${repo.fullName}`,
      before,
      after,
      revision: repo.updatedAt,
    };
  },
  apply: async (ctx, scope, input) => {
    const repo = await resolveRepository(ctx, scope.organizationId, input.repo);
    await updateRepositorySettings(ctx, repo, {
      installCommand: input.installCommand,
      testCommand: input.testCommand,
      sandboxSize: input.sandboxSize,
    });
    return { repo: repo.fullName };
  },
});

const prepTarget = async (
  ctx: QueryCtx,
  scope: ToolScope,
  repoName: string
) => {
  const repo = await resolveRepository(ctx, scope.organizationId, repoName);
  const secrets = await repoSecretNames(ctx, repo._id);
  return { repo, secrets };
};

export const reposPrepare = actionTool({
  name: "repos_prepare",
  area: "repos",
  title: "Prepare a repository's sandbox",
  description:
    "Build (or rebuild) the repository's sandbox snapshot: clone, run the install command, save it so runs start fast.",
  capability: "integration:manage",
  backs: ["repoPrep:prepare"],
  input: z.object({ repo: repoRef }),
  preview: async (ctx, scope, input) => {
    const { repo } = await prepTarget(ctx, scope, input.repo);
    return {
      target: {
        kind: "repository",
        ref: repo.fullName,
        label: repo.fullName,
        id: repo._id,
      },
      summary: `Build the sandbox snapshot of ${repo.fullName}`,
      before: { prep: repo.prep?.status ?? null },
      after: { prep: "building" },
    };
  },
  run: async (ctx, scope, _input, preview) =>
    await startPrep(ctx, scope, targetId(preview, "repositories")),
});

export const reposCancelPrep = actionTool({
  name: "repos_cancel_prep",
  area: "repos",
  title: "Stop a repository's sandbox prep",
  description:
    "Stop the repository's running sandbox prep (no-op when none runs).",
  capability: "integration:manage",
  backs: ["repoPrep:cancel"],
  idempotent: true,
  input: z.object({ repo: repoRef }),
  preview: async (ctx, scope, input) => {
    const { repo } = await prepTarget(ctx, scope, input.repo);
    return {
      target: {
        kind: "repository",
        ref: repo.fullName,
        label: repo.fullName,
        id: repo._id,
      },
      summary: `Stop the sandbox prep of ${repo.fullName}`,
      before: { prep: repo.prep?.status ?? null },
      after: {
        prep:
          repo.prep?.status === "building"
            ? "cancelled"
            : (repo.prep?.status ?? null),
      },
    };
  },
  run: async (ctx, scope, _input, preview) => ({
    stopped: await cancelPrep(ctx, scope, targetId(preview, "repositories")),
  }),
});

export const REPO_TOOLS = [
  reposList,
  reposGet,
  reposSetRoleAccess,
  reposUpdateSetup,
  reposPrepare,
  reposCancelPrep,
];
