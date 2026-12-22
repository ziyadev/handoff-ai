import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";

// Shared helpers for the userAvatars and workspaceIcons tables. Kept out of avatars.ts so auth.ts
// (user.onDelete trigger) can import them without an import cycle.

/**
 * Where a stored picture came from. `chosen` (and rows without a source, from
 * before sources existed) is a person's own pick; `github` and `site` were
 * found automatically; `removed` has no file and records that a person took
 * the picture away, so it isn't found again.
 */
export const pictureSourceValidator = v.union(
  v.literal("chosen"),
  v.literal("github"),
  v.literal("site"),
  v.literal("removed")
);

/** Whether an automatic find may take the place of what is stored. */
export const canReplacePicture = (
  rows: readonly { source?: "chosen" | "github" | "site" | "removed" }[],
  found: "github" | "site"
): boolean =>
  rows.every(
    ({ source }) =>
      source === "site" || (source === "github" && found === "github")
  );

/** Max avatar upload size, also enforced in the web app before uploading. */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export const ALLOWED_AVATAR_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

// A user or workspace has at most one row; a bounded read keeps it cheap even if a
// race ever left duplicates behind.
const MAX_PICTURE_ROWS = 10;

export const findAvatarRows = async (
  ctx: QueryCtx | MutationCtx,
  userId: string
) =>
  await ctx.db
    .query("userAvatars")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_PICTURE_ROWS);

/** Fresh URL of the user's stored avatar, or null when they have none. */
export const getAvatarUrl = async (
  ctx: QueryCtx | MutationCtx,
  userId: string
) => {
  const [row] = await findAvatarRows(ctx, userId);
  return row?.storageId ? await ctx.storage.getUrl(row.storageId) : null;
};

/** Deletes every stored avatar file and row for the user. */
export const deleteAvatarsForUser = async (
  ctx: MutationCtx,
  userId: string
) => {
  const rows = await findAvatarRows(ctx, userId);
  await Promise.all(
    rows.map(async (row) => {
      if (row.storageId) {
        await ctx.storage.delete(row.storageId);
      }
      await ctx.db.delete("userAvatars", row._id);
    })
  );
};

export const findLogoRows = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
) =>
  await ctx.db
    .query("workspaceIcons")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_PICTURE_ROWS);

/** Deletes every stored logo file and row of the workspace. */
export const deleteLogoRows = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  const rows = await findLogoRows(ctx, organizationId);
  await Promise.all(
    rows.map(async (row) => {
      if (row.storageId) {
        await ctx.storage.delete(row.storageId);
      }
      await ctx.db.delete("workspaceIcons", row._id);
    })
  );
};
