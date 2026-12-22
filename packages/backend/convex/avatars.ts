import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import {
  action,
  internalAction,
  internalMutation,
  mutation,
} from "./_generated/server";
import { authComponent } from "./auth";
import { fetchImage, githubImageHost } from "./imageFetch";
import {
  ALLOWED_AVATAR_TYPES,
  canReplacePicture,
  deleteAvatarsForUser,
  findAvatarRows,
  MAX_AVATAR_BYTES,
} from "./profile";
import { rateLimiter } from "./ratelimits";

// Profile picture upload (Convex file storage), used by /settings/profile:
// 1. generateUploadUrl -> POST the file to the returned URL -> { storageId }
// 2. save({ storageId }) -> validates the file, replaces the previous avatar,
//    returns its URL
// 3. the web app sets Better Auth `user.image` to that URL (authClient.updateUser)
// Connecting the GitHub App also brings the person's GitHub photo
// (importGithubPhoto), and Profile can fetch one by username (fromGithub).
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
    await ctx.db.insert("userAvatars", {
      userId: user._id,
      storageId,
      source: "chosen",
    });
    return url;
  },
});

/** Removes the signed-in user's avatar for good: GitHub won't bring it back. */
export const remove = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const user = await authComponent.getAuthUser(ctx);
    await deleteAvatarsForUser(ctx, user._id);
    await ctx.db.insert("userAvatars", {
      userId: user._id,
      source: "removed",
    });
    return null;
  },
});

const GITHUB_LOGIN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/iu;
const PHOTO_EDGE = 256;

/** Stores a GitHub photo. Picked by the person it always wins; found, it yields. */
export const saveGithubPhoto = internalMutation({
  args: {
    userId: v.string(),
    storageId: v.id("_storage"),
    chosen: v.boolean(),
  },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { userId, storageId, chosen }) => {
    const [rows, account] = await Promise.all([
      findAvatarRows(ctx, userId),
      ctx.runQuery(components.betterAuth.workspace.defaultOrganization, {
        userId,
      }),
    ]);
    // No user: the account was deleted while the photo was fetched.
    if (!(account.user && (chosen || canReplacePicture(rows, "github")))) {
      await ctx.storage.delete(storageId);
      return null;
    }
    await deleteAvatarsForUser(ctx, userId);
    await ctx.db.insert("userAvatars", {
      userId,
      storageId,
      source: chosen ? "chosen" : "github",
    });
    return await ctx.storage.getUrl(storageId);
  },
});

/** The photo of the GitHub account a person just authorized with. */
export const importGithubPhoto = internalAction({
  args: { userId: v.string(), url: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, url }) => {
    const image = await fetchImage(url, githubImageHost);
    if (image) {
      const storageId = await ctx.storage.store(image);
      await ctx.runMutation(internal.avatars.saveGithubPhoto, {
        userId,
        storageId,
        chosen: false,
      });
    }
    return null;
  },
});

/** Makes a GitHub account's public photo the signed-in user's avatar; returns its URL. */
export const fromGithub = action({
  args: { username: v.string() },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    const user = await authComponent.getAuthUser(ctx);
    const username = args.username.trim().replace("@", "");
    if (!GITHUB_LOGIN.test(username)) {
      throw new ConvexError("Enter a GitHub username, like octocat.");
    }
    const { ok } = await rateLimiter.limit(ctx, "pictureLookup", {
      key: user._id,
    });
    if (!ok) {
      throw new ConvexError("Too many tries. Wait a minute and try again.");
    }
    const image = await fetchImage(
      `https://github.com/${username}.png?size=${PHOTO_EDGE}`,
      githubImageHost
    );
    if (!image) {
      throw new ConvexError(
        `Couldn't get a photo for ${username} from GitHub. Check the username.`
      );
    }
    const storageId = await ctx.storage.store(image);
    const url: string | null = await ctx.runMutation(
      internal.avatars.saveGithubPhoto,
      { userId: user._id, storageId, chosen: true }
    );
    if (!url) {
      throw new ConvexError("Couldn't save the photo. Try again.");
    }
    return url;
  },
});
