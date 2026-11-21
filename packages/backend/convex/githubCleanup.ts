import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

// Removes GitHub installations and repositories (separate module so
// workspaces.ts doesn't import repositories.ts).

const MAX_ROWS = 500;
const MAX_SECRETS = 100;

/** A repository and its encrypted secrets. */
export const deleteRepository = async (
  ctx: MutationCtx,
  repositoryId: Id<"repositories">
) => {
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

/** Workspace deletion: every installation link and repository of the workspace. */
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
};
