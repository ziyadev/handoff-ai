import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { SkillTarget } from "./skillModel";
import { MAX_SKILLS_PER_TARGET, uniqueDirNames } from "./skillModel";

// Installed skills (skills.ts) as other modules read and clean them up:
// sessions, the orchestrator's prompt and skill_use, archiving and workspace
// deletion. No access checks here (kept out of skills.ts, which imports the
// workspace guards, so teamCleanup.ts can use it without an import cycle).

export const runSkillValidator = v.object({
  name: v.string(),
  description: v.string(),
  files: v.array(v.object({ path: v.string(), content: v.string() })),
});
export type RunSkill = typeof runSkillValidator.type;

/** A stored skill's files (`skillFiles`), or none if it has lost them. */
export const packageFiles = async (
  ctx: QueryCtx,
  packageId: Id<"skillPackages">
): Promise<Doc<"skillFiles">["files"]> =>
  (
    await ctx.db
      .query("skillFiles")
      .withIndex("by_packageId", (q) => q.eq("packageId", packageId))
      .first()
  )?.files ?? [];

/** Deletes a package and its files. */
export const deletePackage = async (
  ctx: MutationCtx,
  packageId: Id<"skillPackages">
) => {
  const files = await ctx.db
    .query("skillFiles")
    .withIndex("by_packageId", (q) => q.eq("packageId", packageId))
    .take(2);
  await Promise.all(files.map((row) => ctx.db.delete("skillFiles", row._id)));
  if (await ctx.db.get("skillPackages", packageId)) {
    await ctx.db.delete("skillPackages", packageId);
  }
};

export const installsOfTarget = async (
  ctx: QueryCtx,
  target: SkillTarget
): Promise<Doc<"skillInstalls">[]> =>
  target.kind === "role"
    ? await ctx.db
        .query("skillInstalls")
        .withIndex("by_roleId", (q) => q.eq("roleId", target.id))
        .take(MAX_SKILLS_PER_TARGET + 1)
    : await ctx.db
        .query("skillInstalls")
        .withIndex("by_orchestratorId", (q) =>
          q.eq("orchestratorId", target.id)
        )
        .take(MAX_SKILLS_PER_TARGET + 1);

const packagesFor = async (
  ctx: QueryCtx,
  target: SkillTarget
): Promise<Doc<"skillPackages">[]> => {
  const installs = await installsOfTarget(ctx, target);
  const packages = await Promise.all(
    installs
      .slice(0, MAX_SKILLS_PER_TARGET)
      .map((row) => ctx.db.get("skillPackages", row.packageId))
  );
  return packages
    .filter((pkg) => pkg !== null)
    .sort((a, b) => a.dirName.localeCompare(b.dirName));
};

/** A role's skills as `/run/start` carries them (runtime skills.ts). */
export const skillsForRole = async (
  ctx: QueryCtx,
  roleId: Id<"agentRoles">
): Promise<RunSkill[]> => {
  const packages = await packagesFor(ctx, { kind: "role", id: roleId });
  const names = uniqueDirNames(packages.map((pkg) => pkg.dirName));
  const files = await Promise.all(
    packages.map((pkg) => packageFiles(ctx, pkg._id))
  );
  return packages.map((pkg, index) => ({
    name: names[index] ?? pkg.dirName,
    description: pkg.description,
    files: (files[index] ?? []).map((file) => ({
      path: file.path,
      content: file.contents,
    })),
  }));
};

/** An orchestrator's skills for its prompt index (name + description). */
export const orchestratorSkillIndex = async (
  ctx: QueryCtx,
  orchestratorId: Id<"orchestrators">
): Promise<{ description: string; name: string }[]> =>
  (await packagesFor(ctx, { kind: "orchestrator", id: orchestratorId })).map(
    (pkg) => ({ name: pkg.dirName, description: pkg.description })
  );

/** One of an orchestrator's skills by folder name (the use_skill tool). */
export const orchestratorSkill = async (
  ctx: QueryCtx,
  orchestratorId: Id<"orchestrators">,
  name: string
): Promise<Doc<"skillPackages"> | null> => {
  const wanted = name.trim().toLowerCase();
  const packages = await packagesFor(ctx, {
    kind: "orchestrator",
    id: orchestratorId,
  });
  return (
    packages.find(
      (pkg) => pkg.dirName === wanted || pkg.slug.toLowerCase() === wanted
    ) ?? null
  );
};

/** Removes a deleted workspace's skills (teamCleanup.deleteWorkspaceTeam). */
export const deleteWorkspaceSkills = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  for await (const row of ctx.db
    .query("skillInstalls")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("skillInstalls", row._id);
  }
  for await (const row of ctx.db
    .query("skillFiles")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("skillFiles", row._id);
  }
  for await (const pkg of ctx.db
    .query("skillPackages")
    .withIndex("by_organizationId_and_skillId", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("skillPackages", pkg._id);
  }
};

/** Drops a role's or orchestrator's skills when it's archived. */
export const removeTargetSkills = async (
  ctx: MutationCtx,
  target: SkillTarget
) => {
  const installs = await installsOfTarget(ctx, target);
  for (const row of installs) {
    // biome-ignore lint/performance/noAwaitInLoops: a few rows, each checked.
    await ctx.db.delete("skillInstalls", row._id);
    const left = await ctx.db
      .query("skillInstalls")
      .withIndex("by_packageId", (q) => q.eq("packageId", row.packageId))
      .first();
    if (!left) {
      await deletePackage(ctx, row.packageId);
    }
  }
};
