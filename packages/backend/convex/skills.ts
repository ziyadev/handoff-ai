import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  env,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { CatalogSkill, SkillDownload, SkillTarget } from "./skillModel";
import {
  CATALOG_KEEP_MS,
  CATALOG_TTL_MS,
  CATEGORY_MIN_INSTALLS,
  catalogSkillValidator,
  DESCRIPTION_TTL_MS,
  descriptionFromDownload,
  downloadUrl,
  isSkillId,
  MAX_DESCRIBE,
  MAX_PACKAGES,
  MAX_QUERY_LENGTH,
  MAX_SKILLS_PER_TARGET,
  MAX_TARGETS,
  MIN_QUERY_LENGTH,
  mergeCatalog,
  parseDownloadResponse,
  parseSearchResponse,
  SEARCH_LIMIT,
  SKILL_CATEGORIES,
  searchKey,
  searchUrl,
  skillBody,
  skillCategoryValidator,
  skillFileValidator,
  skillsBaseUrl,
  skillTargetValidator,
  targetKey,
} from "./skillModel";
import { deletePackage, installsOfTarget, packageFiles } from "./skillTables";
import { requireTeamWriter, teamReader } from "./teamAccess";
import { requireOwned, teamError } from "./teamModel";

// The Skills marketplace (skillModel.ts): browse and search the skills.sh
// catalog (proxied and cached here, so the desktop app's backend does the
// fetching), install a skill's folder onto agent roles and orchestrators,
// and hand each harness session its role's skills. Reads: any member.
// Installing and removing: `agent:manage` (teamAccess.ts).

const FETCH_TIMEOUT_MS = 15_000;
const CACHE_SWEEP = 20;

const OFFLINE = "Couldn't reach skills.sh. Check your internet connection.";

/** A network failure (null) or the response. */
const tryFetch = async (url: string): Promise<Response | null> => {
  try {
    return await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    console.warn("skills.sh fetch failed", url, error);
    return null;
  }
};

/**
 * skills.sh's JSON. Errors: `offline` when it can't be reached (the
 * computer's network), `unavailable` when it answers with a failure.
 */
export const fetchJson = async (url: string): Promise<unknown> => {
  const response = await tryFetch(url);
  if (!response) {
    throw new ConvexError({ code: "offline", message: OFFLINE });
  }
  if (response.status === 404) {
    throw teamError("not_found", "skills.sh doesn't have this skill.");
  }
  if (!response.ok) {
    // Reached, but it failed: not the person's connection.
    throw new ConvexError({
      code: "unavailable",
      message: `skills.sh is having trouble (error ${response.status}). Try again in a minute.`,
    });
  }
  return await response.json();
};

const baseUrl = () => skillsBaseUrl(env.HANDOFF_SKILLS_URL);

// ---- Catalog (cached searches) -------------------------------------------------

export const cachedSearch = internalQuery({
  args: { key: v.string(), now: v.number() },
  returns: v.union(v.array(catalogSkillValidator), v.null()),
  handler: async (ctx, { key, now }) => {
    const row = await ctx.db
      .query("skillCatalogCache")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    return row && now - row.fetchedAt < CATALOG_TTL_MS ? row.skills : null;
  },
});

export const storeSearch = internalMutation({
  args: { key: v.string(), skills: v.array(catalogSkillValidator) },
  returns: v.null(),
  handler: async (ctx, { key, skills }) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("skillCatalogCache")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    if (existing) {
      await ctx.db.patch("skillCatalogCache", existing._id, {
        skills,
        fetchedAt: now,
      });
    } else {
      await ctx.db.insert("skillCatalogCache", { key, skills, fetchedAt: now });
    }
    const stale = await ctx.db
      .query("skillCatalogCache")
      .withIndex("by_fetchedAt", (q) =>
        q.lt("fetchedAt", now - CATALOG_KEEP_MS)
      )
      .take(CACHE_SWEEP);
    await Promise.all(
      stale.map((row) => ctx.db.delete("skillCatalogCache", row._id))
    );
    return null;
  },
});

/** Any member of the active workspace (actions can't read the db). */
export const viewerOrg = internalQuery({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => (await teamReader(ctx))?.organizationId ?? null,
});

const requireViewer = async (ctx: ActionCtx): Promise<string> => {
  const organizationId: string | null = await ctx.runQuery(
    internal.skills.viewerOrg,
    {}
  );
  if (!organizationId) {
    throw new ConvexError("No active workspace.");
  }
  return organizationId;
};

export const searchCatalog = async (
  ctx: ActionCtx,
  text: string
): Promise<CatalogSkill[]> => {
  const key = searchKey(text);
  const cached: CatalogSkill[] | null = await ctx.runQuery(
    internal.skills.cachedSearch,
    { key, now: Date.now() }
  );
  if (cached) {
    return cached;
  }
  const skills = parseSearchResponse(
    await fetchJson(searchUrl(baseUrl(), text.trim(), SEARCH_LIMIT))
  );
  await ctx.runMutation(internal.skills.storeSearch, { key, skills });
  return skills;
};

/** Searches skills.sh (2+ characters). */
export const search = action({
  args: { query: v.string() },
  returns: v.array(catalogSkillValidator),
  handler: async (ctx, { query: text }) => {
    await requireViewer(ctx);
    const trimmed = text.trim().slice(0, MAX_QUERY_LENGTH);
    if (trimmed.length < MIN_QUERY_LENGTH) {
      return [];
    }
    return await searchCatalog(ctx, trimmed);
  },
});

/** A browsing category: its searches merged, most installed first. */
export const browse = action({
  args: { category: skillCategoryValidator },
  returns: v.array(catalogSkillValidator),
  handler: async (ctx, { category }) => {
    await requireViewer(ctx);
    const found = SKILL_CATEGORIES.find((item) => item.id === category);
    if (!found) {
      return [];
    }
    const lists = await Promise.all(
      found.queries.map((text) => searchCatalog(ctx, text))
    );
    return mergeCatalog(lists, CATEGORY_MIN_INSTALLS).slice(0, SEARCH_LIMIT);
  },
});

// ---- Card descriptions (SKILL.md front matter) -----------------------------------

const describedValidator = v.object({
  skillId: v.string(),
  description: v.string(),
});
type Described = typeof describedValidator.type;

/** Parallel downloads per describe call (each is a whole skill folder). */
const DESCRIBE_CONCURRENCY = 6;

export const cachedDescriptions = internalQuery({
  args: { skillIds: v.array(v.string()), now: v.number() },
  returns: v.array(describedValidator),
  handler: async (ctx, { skillIds, now }) => {
    const rows = await Promise.all(
      skillIds.map((skillId) =>
        ctx.db
          .query("skillDescriptionCache")
          .withIndex("by_skillId", (q) => q.eq("skillId", skillId))
          .first()
      )
    );
    return rows.flatMap((row) =>
      row && now - row.fetchedAt < DESCRIPTION_TTL_MS
        ? [{ skillId: row.skillId, description: row.description }]
        : []
    );
  },
});

export const storeDescriptions = internalMutation({
  args: { described: v.array(describedValidator) },
  returns: v.null(),
  handler: async (ctx, { described }) => {
    const now = Date.now();
    for (const item of described) {
      // biome-ignore lint/performance/noAwaitInLoops: one page of cards.
      const existing = await ctx.db
        .query("skillDescriptionCache")
        .withIndex("by_skillId", (q) => q.eq("skillId", item.skillId))
        .first();
      if (existing) {
        await ctx.db.patch("skillDescriptionCache", existing._id, {
          description: item.description,
          fetchedAt: now,
        });
      } else {
        await ctx.db.insert("skillDescriptionCache", {
          ...item,
          fetchedAt: now,
        });
      }
    }
    const stale = await ctx.db
      .query("skillDescriptionCache")
      .withIndex("by_fetchedAt", (q) =>
        q.lt("fetchedAt", now - 2 * DESCRIPTION_TTL_MS)
      )
      .take(CACHE_SWEEP);
    await Promise.all(
      stale.map((row) => ctx.db.delete("skillDescriptionCache", row._id))
    );
    return null;
  },
});

/** One skill's description, or null when skills.sh couldn't be asked. */
const fetchDescription = async (skillId: string): Promise<string | null> => {
  const response = await tryFetch(downloadUrl(baseUrl(), skillId));
  if (!response) {
    return null;
  }
  if (response.status === 404) {
    return "";
  }
  if (!response.ok) {
    return null;
  }
  try {
    return descriptionFromDownload(await response.json());
  } catch {
    return "";
  }
};

/**
 * Descriptions for a page of catalog cards (search results have none):
 * cached for a day, else read from each skill's SKILL.md. Skills that
 * couldn't be fetched are left out (the card shows no description).
 */
export const describe = action({
  args: { skillIds: v.array(v.string()) },
  returns: v.array(describedValidator),
  handler: async (ctx, { skillIds }): Promise<Described[]> => {
    await requireViewer(ctx);
    const wanted = [...new Set(skillIds.filter(isSkillId))].slice(
      0,
      MAX_DESCRIBE
    );
    const cached: Described[] = await ctx.runQuery(
      internal.skills.cachedDescriptions,
      { skillIds: wanted, now: Date.now() }
    );
    const known = new Set(cached.map((item) => item.skillId));
    const missing = wanted.filter((id) => !known.has(id));
    const fetched: Described[] = [];
    for (let start = 0; start < missing.length; start += DESCRIBE_CONCURRENCY) {
      const batch = missing.slice(start, start + DESCRIBE_CONCURRENCY);
      // biome-ignore lint/performance/noAwaitInLoops: bounded parallel batches.
      const results = await Promise.all(batch.map(fetchDescription));
      for (const [index, skillId] of batch.entries()) {
        const description = results[index];
        if (typeof description === "string") {
          fetched.push({ skillId, description });
        }
      }
    }
    if (fetched.length > 0) {
      await ctx.runMutation(internal.skills.storeDescriptions, {
        described: fetched,
      });
    }
    return [...cached, ...fetched];
  },
});

// ---- Reads ----------------------------------------------------------------------

const targetValidator = v.object({
  installId: v.id("skillInstalls"),
  kind: v.union(v.literal("role"), v.literal("orchestrator")),
  id: v.string(),
});

const installedValidator = v.object({
  _id: v.id("skillPackages"),
  skillId: v.string(),
  source: v.string(),
  name: v.string(),
  dirName: v.string(),
  description: v.string(),
  installs: v.number(),
  fileCount: v.number(),
  totalBytes: v.number(),
  fetchedAt: v.number(),
  targets: v.array(targetValidator),
});

const packagesOf = async (ctx: QueryCtx, organizationId: string) =>
  await ctx.db
    .query("skillPackages")
    .withIndex("by_organizationId_and_skillId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_PACKAGES);

const installKind = (row: Doc<"skillInstalls">) =>
  row.roleId === undefined
    ? { kind: "orchestrator" as const, id: String(row.orchestratorId) }
    : { kind: "role" as const, id: String(row.roleId) };

/** The workspace's installed skills, each with the roles/orchestrators that have it. */
export const installed = query({
  args: {},
  returns: v.array(installedValidator),
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const [packages, installs] = await Promise.all([
      packagesOf(ctx, actor.organizationId),
      ctx.db
        .query("skillInstalls")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", actor.organizationId)
        )
        .take(MAX_PACKAGES * MAX_TARGETS),
    ]);
    return packages
      .map((pkg) => ({
        _id: pkg._id,
        skillId: pkg.skillId,
        source: pkg.source,
        name: pkg.name,
        dirName: pkg.dirName,
        description: pkg.description,
        installs: pkg.installs,
        fileCount: pkg.paths.length,
        totalBytes: pkg.totalBytes,
        fetchedAt: pkg.fetchedAt,
        targets: installs
          .filter((row) => row.packageId === pkg._id)
          .map((row) => ({ installId: row._id, ...installKind(row) })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

const previewValidator = v.object({
  skillId: v.string(),
  description: v.string(),
  /** SKILL.md without its front matter. */
  body: v.string(),
  files: v.array(v.object({ path: v.string(), bytes: v.number() })),
  totalBytes: v.number(),
});
type SkillPreview = typeof previewValidator.type;

const previewOf = (
  skillId: string,
  pkg: Pick<SkillDownload, "description" | "files" | "totalBytes">
): SkillPreview => ({
  skillId,
  description: pkg.description,
  body: skillBody(
    pkg.files.find((file) => file.path === "SKILL.md")?.contents ?? ""
  ),
  files: pkg.files.map((file) => ({
    path: file.path,
    bytes: file.contents.length,
  })),
  totalBytes: pkg.totalBytes,
});

export const storedPreview = internalQuery({
  args: { skillId: v.string() },
  returns: v.union(previewValidator, v.null()),
  handler: async (ctx, { skillId }) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return null;
    }
    const pkg = await ctx.db
      .query("skillPackages")
      .withIndex("by_organizationId_and_skillId", (q) =>
        q.eq("organizationId", actor.organizationId).eq("skillId", skillId)
      )
      .first();
    if (!pkg) {
      return null;
    }
    return previewOf(skillId, {
      description: pkg.description,
      totalBytes: pkg.totalBytes,
      files: await packageFiles(ctx, pkg._id),
    });
  },
});

/**
 * A skill's SKILL.md and file list: the installed copy when the workspace
 * has one (works offline), else fetched from skills.sh.
 */
export const preview = action({
  args: { skillId: v.string() },
  returns: previewValidator,
  handler: async (ctx, { skillId }): Promise<SkillPreview> => {
    await requireViewer(ctx);
    if (!isSkillId(skillId)) {
      throw teamError("invalid", "Unknown skill.");
    }
    const stored: SkillPreview | null = await ctx.runQuery(
      internal.skills.storedPreview,
      { skillId }
    );
    if (stored) {
      return stored;
    }
    const slug = skillId.split("/").at(-1) ?? skillId;
    const download = parseDownloadResponse(
      await fetchJson(downloadUrl(baseUrl(), skillId)),
      slug
    );
    return previewOf(skillId, download);
  },
});

// ---- Install / uninstall ---------------------------------------------------------

/** Checks `agent:manage` before fetching anything (no rate limit here). */
export const managerOrg = internalMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => (await requireTeamWriter(ctx)).organizationId,
});

const downloadFields = v.object({
  source: v.string(),
  slug: v.string(),
  dirName: v.string(),
  description: v.string(),
  hash: v.union(v.string(), v.null()),
  files: v.array(skillFileValidator),
  totalBytes: v.number(),
});

const checkTarget = async (
  ctx: MutationCtx,
  organizationId: string,
  target: SkillTarget
) => {
  if (target.kind === "role") {
    await requireOwned(ctx, "agentRoles", target.id, organizationId);
  } else {
    await requireOwned(ctx, "orchestrators", target.id, organizationId);
  }
};

export type SkillDownloadFields = typeof downloadFields.type;

/** The workspace's copy of a skill, if it has one. */
export const packageOf = async (
  ctx: QueryCtx,
  organizationId: string,
  skillId: string
): Promise<Doc<"skillPackages"> | null> =>
  await ctx.db
    .query("skillPackages")
    .withIndex("by_organizationId_and_skillId", (q) =>
      q.eq("organizationId", organizationId).eq("skillId", skillId)
    )
    .first();

/** The workspace's copy of a skill, stored from `download` when it's new. */
export const ensurePackage = async (
  ctx: MutationCtx,
  actor: { organizationId: string; userId: string },
  args: {
    download?: SkillDownloadFields;
    installs: number;
    name: string;
    skillId: string;
  }
): Promise<Doc<"skillPackages">> => {
  const { organizationId, userId } = actor;
  const existing = await packageOf(ctx, organizationId, args.skillId);
  if (existing) {
    return existing;
  }
  if (!args.download) {
    throw teamError("invalid", "The skill's files are missing.");
  }
  const count = (await packagesOf(ctx, organizationId)).length;
  if (count >= MAX_PACKAGES) {
    throw teamError(
      "limit",
      `A workspace can install up to ${MAX_PACKAGES} skills.`
    );
  }
  const { files, ...meta } = args.download;
  const id = await ctx.db.insert("skillPackages", {
    organizationId,
    skillId: args.skillId,
    name: args.name.slice(0, 128) || args.download.slug,
    installs: args.installs,
    fetchedAt: Date.now(),
    addedBy: userId,
    ...meta,
    paths: files.map((file) => file.path),
  });
  await ctx.db.insert("skillFiles", { organizationId, packageId: id, files });
  const pkg = await ctx.db.get("skillPackages", id);
  if (!pkg) {
    throw teamError("not_found", "Skill not found.");
  }
  return pkg;
};

/** A skill's folder from skills.sh, ready to store. */
export const downloadSkill = async (
  skillId: string
): Promise<SkillDownloadFields> => {
  const [owner = "", repo = ""] = skillId.split("/");
  const slug = skillId.split("/").at(-1) ?? skillId;
  const parsed = parseDownloadResponse(
    await fetchJson(downloadUrl(baseUrl(), skillId)),
    slug
  );
  return {
    source: `${owner}/${repo}`,
    slug,
    dirName: parsed.dirName,
    description: parsed.description,
    hash: parsed.hash,
    files: parsed.files,
    totalBytes: parsed.totalBytes,
  };
};

/**
 * Makes `targets` exactly the roles/orchestrators that have the skill:
 * stores the package when it's new (`download` is required then), adds
 * missing installs and removes the others. A package left on nobody is
 * deleted. Shared by `setTargets` and tests.
 */
export const applySkillTargets = async (
  ctx: MutationCtx,
  actor: { organizationId: string; userId: string },
  args: {
    download?: typeof downloadFields.type;
    installs: number;
    name: string;
    skillId: string;
    targets: SkillTarget[];
  }
): Promise<{
  added: number;
  packageId: Id<"skillPackages"> | null;
  removed: number;
}> => {
  const { organizationId, userId } = actor;
  if (!isSkillId(args.skillId)) {
    throw teamError("invalid", "Unknown skill.");
  }
  if (args.targets.length > MAX_TARGETS) {
    throw teamError("limit", `A skill can go on up to ${MAX_TARGETS} agents.`);
  }
  const wanted = new Map(
    args.targets.map((target) => [targetKey(target), target])
  );
  for (const target of wanted.values()) {
    // biome-ignore lint/performance/noAwaitInLoops: a few ownership checks.
    await checkTarget(ctx, organizationId, target);
  }
  const now = Date.now();
  const pkg =
    wanted.size === 0
      ? await packageOf(ctx, organizationId, args.skillId)
      : await ensurePackage(ctx, actor, args);
  if (!pkg) {
    return { added: 0, removed: 0, packageId: null };
  }
  const packageId = pkg._id;
  const current = await ctx.db
    .query("skillInstalls")
    .withIndex("by_packageId", (q) => q.eq("packageId", packageId))
    .take(MAX_TARGETS * 2);
  const currentKeys = new Set(
    current.map((row) => `${installKind(row).kind}:${installKind(row).id}`)
  );
  const toRemove = current.filter(
    (row) => !wanted.has(`${installKind(row).kind}:${installKind(row).id}`)
  );
  const toAdd = [...wanted.values()].filter(
    (target) => !currentKeys.has(targetKey(target))
  );
  for (const target of toAdd) {
    // biome-ignore lint/performance/noAwaitInLoops: a few targets, each checked.
    const existing = await installsOfTarget(ctx, target);
    if (existing.length >= MAX_SKILLS_PER_TARGET) {
      throw teamError(
        "limit",
        `An agent can have up to ${MAX_SKILLS_PER_TARGET} skills.`
      );
    }
    await ctx.db.insert("skillInstalls", {
      organizationId,
      packageId,
      ...(target.kind === "role"
        ? { roleId: target.id }
        : { orchestratorId: target.id }),
      installedBy: userId,
      installedAt: now,
    });
  }
  await Promise.all(
    toRemove.map((row) => ctx.db.delete("skillInstalls", row._id))
  );
  if (current.length - toRemove.length + toAdd.length === 0) {
    await deletePackage(ctx, packageId);
    return { added: 0, removed: toRemove.length, packageId: null };
  }
  return { added: toAdd.length, removed: toRemove.length, packageId };
};

export const storeTargets = internalMutation({
  args: {
    skillId: v.string(),
    name: v.string(),
    installs: v.number(),
    targets: v.array(skillTargetValidator),
    download: v.optional(downloadFields),
  },
  returns: v.object({ added: v.number(), removed: v.number() }),
  handler: async (ctx, args) => {
    const actor = await requireTeamWriter(ctx);
    const { added, removed } = await applySkillTargets(ctx, actor, args);
    return { added, removed };
  },
});

export const hasPackage = internalQuery({
  args: { organizationId: v.string(), skillId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { organizationId, skillId }) =>
    (await ctx.db
      .query("skillPackages")
      .withIndex("by_organizationId_and_skillId", (q) =>
        q.eq("organizationId", organizationId).eq("skillId", skillId)
      )
      .first()) !== null,
});

/**
 * Sets which roles and orchestrators have a skill (the "Add to…" picker).
 * The first install fetches the skill's folder from skills.sh.
 */
export const setTargets = action({
  args: {
    skillId: v.string(),
    name: v.string(),
    installs: v.number(),
    targets: v.array(skillTargetValidator),
  },
  returns: v.object({ added: v.number(), removed: v.number() }),
  handler: async (ctx, args): Promise<{ added: number; removed: number }> => {
    const organizationId: string = await ctx.runMutation(
      internal.skills.managerOrg,
      {}
    );
    if (!isSkillId(args.skillId)) {
      throw teamError("invalid", "Unknown skill.");
    }
    const stored: boolean = await ctx.runQuery(internal.skills.hasPackage, {
      organizationId,
      skillId: args.skillId,
    });
    let download: typeof downloadFields.type | undefined;
    if (!stored && args.targets.length > 0) {
      download = await downloadSkill(args.skillId);
    }
    return await ctx.runMutation(internal.skills.storeTargets, {
      ...args,
      ...(download ? { download } : {}),
    });
  },
});

/** Removes a skill from one role or orchestrator. */
export const uninstall = mutation({
  args: { installId: v.id("skillInstalls") },
  returns: v.null(),
  handler: async (ctx, { installId }) => {
    const actor = await requireTeamWriter(ctx);
    const row = await ctx.db.get("skillInstalls", installId);
    if (!row || row.organizationId !== actor.organizationId) {
      throw teamError("not_found", "Skill not found.");
    }
    await ctx.db.delete("skillInstalls", installId);
    const left = await ctx.db
      .query("skillInstalls")
      .withIndex("by_packageId", (q) => q.eq("packageId", row.packageId))
      .first();
    if (!left) {
      await deletePackage(ctx, row.packageId);
    }
    return null;
  },
});
