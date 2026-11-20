import type { MutationCtx, QueryCtx } from "./_generated/server";

// Shared helpers for the userAvatars table. Kept out of avatars.ts so auth.ts
// (user.onDelete trigger) can import them without an import cycle.

/** Max avatar upload size, also enforced in the web app before uploading. */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export const ALLOWED_AVATAR_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

// A user has at most one avatar row; bounded read keeps it cheap even if a
// race ever left duplicates behind.
const MAX_ROWS_PER_USER = 10;

export const findAvatarRows = async (
  ctx: QueryCtx | MutationCtx,
  userId: string
) =>
  await ctx.db
    .query("userAvatars")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_ROWS_PER_USER);

/** Fresh URL of the user's uploaded avatar, or null when they have none. */
export const getAvatarUrl = async (
  ctx: QueryCtx | MutationCtx,
  userId: string
) => {
  const [row] = await findAvatarRows(ctx, userId);
  return row ? await ctx.storage.getUrl(row.storageId) : null;
};

/** Deletes every stored avatar file and row for the user. */
export const deleteAvatarsForUser = async (
  ctx: MutationCtx,
  userId: string
) => {
  const rows = await findAvatarRows(ctx, userId);
  await Promise.all(
    rows.map(async (row) => {
      await ctx.storage.delete(row.storageId);
      await ctx.db.delete("userAvatars", row._id);
    })
  );
};
