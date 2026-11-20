import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { authComponent } from "./auth";
import { preferenceFields } from "./preferenceFields";

// Personal preferences and appearance (Settings > Preferences / Appearance),
// keyed by Better Auth user id. Reactive: every open tab and device follows.

const preferencesValidator = v.object(preferenceFields);

const findRow = async (ctx: QueryCtx | MutationCtx, userId: string) =>
  await ctx.db
    .query("userPreferences")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .first();

/** The signed-in user's stored preferences (unset fields use app defaults), or null when signed out. */
export const get = query({
  args: {},
  returns: v.union(v.null(), preferencesValidator),
  handler: async (ctx) => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (!user) {
      return null;
    }
    const row = await findRow(ctx, user._id);
    if (!row) {
      return {};
    }
    const { _id, _creationTime, userId, updatedAt, ...stored } = row;
    return stored;
  },
});

/** Merges the given fields into the signed-in user's preferences. */
export const update = mutation({
  args: preferenceFields,
  returns: v.null(),
  handler: async (ctx, patch) => {
    const user = await authComponent.getAuthUser(ctx);
    const row = await findRow(ctx, user._id);
    if (row) {
      await ctx.db.patch("userPreferences", row._id, {
        ...patch,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("userPreferences", {
        userId: user._id,
        ...patch,
        updatedAt: Date.now(),
      });
    }
    return null;
  },
});

/** Account deletion cleanup (user.onDelete trigger). */
export const deleteForUser = internalMutation({
  args: { userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const row = await findRow(ctx, userId);
    if (row) {
      await ctx.db.delete("userPreferences", row._id);
    }
    return null;
  },
});
