import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

// Removes GitHub installations and repositories (separate module so
// workspaces.ts doesn't import repositories.ts).

const MAX_ROWS = 500;
const MAX_SECRETS = 100;
const MAX_PREPS = 200;

/**
 * A repository, its encrypted secrets and prep history; its R2 snapshots are
 * deleted by the runtime Worker afterwards (scheduled, best effort).
 */
export const deleteRepository = async (
  ctx: MutationCtx,
  repositoryId: Id<"repositories">
) => {
  const repository = await ctx.db.get("repositories", repositoryId);
  if (!repository) {
    return;
  }
  const preps = await ctx.db
    .query("repositoryPreps")
    .withIndex("by_repositoryId", (q) => q.eq("repositoryId", repositoryId))
    .take(MAX_PREPS);
  await Promise.all(
    preps.map((row) => ctx.db.delete("repositoryPreps", row._id))
  );
  if (repository.prep || repository.snapshot) {
    await ctx.scheduler.runAfter(0, internal.repoPrep.deleteSnapshots, {
      organizationId: repository.organizationId,
      userId: repository.addedBy,
      repositoryId,
    });
  }
  const secrets = await ctx.db
    .query("repositorySecrets")
    .withIndex("by_repositoryId_and_name", (q) =>
      q.eq("repositoryId", repositoryId)
    )
    .take(MAX_SECRETS);
  await Promise.all(
    secrets.map((row) => ctx.db.delete("repositorySecrets", row._id))
  );
  await ctx.db.delete("repositories", repositoryId);
};

export const deleteInstallationRepositories = async (
  ctx: MutationCtx,
  installationId: Id<"githubInstallations">
) => {
  const repositories = await ctx.db
    .query("repositories")
    .withIndex("by_installationId", (q) =>
      q.eq("installationId", installationId)
    )
    .take(MAX_ROWS);
  await Promise.all(repositories.map((row) => deleteRepository(ctx, row._id)));
};

/** Workspace deletion: every installation link and repository of the workspace (local folders included). */
export const deleteWorkspaceGithub = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  const installations = await ctx.db
    .query("githubInstallations")
    .withIndex("by_organizationId_and_installationId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_ROWS);
  await Promise.all(
    installations.map(async (row) => {
      await deleteInstallationRepositories(ctx, row._id);
      await ctx.db.delete("githubInstallations", row._id);
    })
  );
  // Local folders (desktop app) have no installation: forgotten here (the
  // folders themselves are never touched).
  const local = await ctx.db
    .query("repositories")
    .withIndex("by_organizationId_and_githubRepoId", (q) =>
      q.eq("organizationId", organizationId).eq("githubRepoId", undefined)
    )
    .take(MAX_ROWS);
  await Promise.all(local.map((row) => deleteRepository(ctx, row._id)));
};
