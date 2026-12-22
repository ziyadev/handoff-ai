import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { action, internalAction, internalMutation } from "./_generated/server";
import {
  companyDomain,
  fetchImage,
  fetchSiteIcon,
  githubImageHost,
} from "./imageFetch";
import { parseRoleList } from "./permissions";
import { canReplacePicture, deleteLogoRows, findLogoRows } from "./profile";
import { rateLimiter } from "./ratelimits";
import { requirePermission } from "./workspaces";

// Finding a workspace's logo by itself: the connected GitHub organization's
// avatar, else the icon of the creator's company site. Found logos are copied
// into Convex storage and never replace one a person chose or removed.

const foundSourceValidator = v.union(v.literal("github"), v.literal("site"));
const MAX_INSTALLATIONS = 20;

/** Stores a found logo unless a person's choice, or a better find, is there. */
export const saveFound = internalMutation({
  args: {
    organizationId: v.string(),
    storageId: v.id("_storage"),
    source: foundSourceValidator,
  },
  returns: v.boolean(),
  handler: async (ctx, { organizationId, storageId, source }) => {
    const [rows, members] = await Promise.all([
      findLogoRows(ctx, organizationId),
      ctx.runQuery(components.betterAuth.workspace.listMembers, {
        organizationId,
      }),
    ]);
    // No members: the workspace was deleted while the logo was fetched.
    if (members.length === 0 || !canReplacePicture(rows, source)) {
      await ctx.storage.delete(storageId);
      return false;
    }
    await deleteLogoRows(ctx, organizationId);
    await ctx.db.insert("workspaceIcons", {
      organizationId,
      storageId,
      source,
    });
    return true;
  },
});

interface Places {
  /** The creator's company domain (`companyDomain`), when they have one. */
  domain?: string;
  githubAvatarUrl?: string;
  organizationId: string;
}

/** Looks in each place in order and stores the first logo found. */
const discoverLogo = async (
  ctx: ActionCtx,
  { organizationId, githubAvatarUrl, domain }: Places
): Promise<boolean> => {
  const store = async (
    image: Blob | null,
    source: "github" | "site"
  ): Promise<boolean> => {
    if (!image) {
      return false;
    }
    const storageId = await ctx.storage.store(image);
    const saved: boolean = await ctx.runMutation(
      internal.workspaceLogo.saveFound,
      { organizationId, storageId, source }
    );
    return saved;
  };
  const fromGithub = githubAvatarUrl
    ? await store(await fetchImage(githubAvatarUrl, githubImageHost), "github")
    : false;
  if (fromGithub || !domain) {
    return fromGithub;
  }
  return await store(await fetchSiteIcon(domain), "site");
};

export const discover = internalAction({
  args: {
    organizationId: v.string(),
    githubAvatarUrl: v.optional(v.string()),
    domain: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, places) => await discoverLogo(ctx, places),
});

/** The creator: the longest-standing owner. */
const creatorEmail = async (ctx: MutationCtx, organizationId: string) => {
  const members = await ctx.runQuery(
    components.betterAuth.workspace.listMembers,
    { organizationId }
  );
  const owners = members
    .filter((member) => parseRoleList(member.role).includes("owner"))
    .sort((a, b) => a.createdAt - b.createdAt);
  return owners[0]?.email ?? "";
};

/** Authorizes a search a person asked for and gathers where to look. */
export const prepareFind = internalMutation({
  args: {},
  returns: v.object({
    organizationId: v.string(),
    githubAvatarUrl: v.optional(v.string()),
    domain: v.optional(v.string()),
  }),
  handler: async (ctx) => {
    const current = await requirePermission(ctx, { workspace: ["update"] });
    const organizationId = current.access.organization.id;
    const { ok } = await rateLimiter.limit(ctx, "pictureLookup", {
      key: current.userId,
    });
    if (!ok) {
      throw new ConvexError("Too many tries. Wait a minute and try again.");
    }
    // Asking for a search takes back an earlier "Remove".
    const rows = await findLogoRows(ctx, organizationId);
    if (rows.every((row) => row.source === "removed")) {
      await deleteLogoRows(ctx, organizationId);
    }
    const installations = await ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_INSTALLATIONS);
    const githubAvatarUrl = installations.find(
      (row) => row.accountType === "Organization" && row.accountAvatarUrl
    )?.accountAvatarUrl;
    const domain = companyDomain(await creatorEmail(ctx, organizationId));
    return {
      organizationId,
      ...(githubAvatarUrl ? { githubAvatarUrl } : {}),
      ...(domain ? { domain } : {}),
    };
  },
});

/** "Find logo" in workspace settings. False when nothing usable turned up. */
export const find = action({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const places: Places = await ctx.runMutation(
      internal.workspaceLogo.prepareFind,
      {}
    );
    return await discoverLogo(ctx, places);
  },
});
