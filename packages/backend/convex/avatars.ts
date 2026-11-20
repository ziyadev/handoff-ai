import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";
import { authComponent } from "./auth";
import {
  ALLOWED_AVATAR_TYPES,
  deleteAvatarsForUser,
  MAX_AVATAR_BYTES,
} from "./profile";

// Profile picture upload (Convex file storage), used by /settings/profile:
// 1. generateUploadUrl -> POST the file to the returned URL -> { storageId }
// 2. save({ storageId }) -> validates the file, replaces the previous avatar,
//    returns its URL
// 3. the web app sets Better Auth `user.image` to that URL (authClient.updateUser)
// api.auth.getCurrentUser always resolves a fresh URL from userAvatars.

/** Short-lived upload URL for a new avatar (signed-in users only). */
export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await authComponent.getAuthUser(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/** Makes an uploaded file the signed-in user's avatar; returns its URL. */
export const save = mutation({
  args: { storageId: v.id("_storage") },
  returns: v.string(),
  handler: async (ctx, { storageId }) => {
    const user = await authComponent.getAuthUser(ctx);
    const file = await ctx.db.system.get("_storage", storageId);
    if (!file) {
      throw new ConvexError("Upload not found. Try again.");
    }
    const isAllowedType = ALLOWED_AVATAR_TYPES.includes(file.contentType ?? "");
    if (!isAllowedType || file.size > MAX_AVATAR_BYTES) {
      await ctx.storage.delete(storageId);
      throw new ConvexError("Use a PNG, JPEG, WebP or GIF image up to 2 MB.");
    }
    const url = await ctx.storage.getUrl(storageId);
    if (!url) {
      throw new ConvexError("Upload not found. Try again.");
    }
    await deleteAvatarsForUser(ctx, user._id);
    await ctx.db.insert("userAvatars", { userId: user._id, storageId });
    return url;
  },
});

/** Deletes the signed-in user's uploaded avatar (file + row). */
export const remove = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const user = await authComponent.getAuthUser(ctx);
    await deleteAvatarsForUser(ctx, user._id);
    return null;
  },
});
