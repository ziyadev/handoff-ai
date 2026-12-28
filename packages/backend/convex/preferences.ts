import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { authComponent } from "./auth";
import type { THEMES } from "./preferenceFields";
import {
  LANGUAGE_TAG,
  MODES,
  preferenceFields,
  preferenceUpdateFields,
} from "./preferenceFields";

// Personal preferences and appearance (Settings > Preferences / Appearance),
// keyed by Better Auth user id. Reactive: every open tab and device follows.

const preferencesValidator = v.object(preferenceFields);
/** Characters of a bad language tag an error repeats. */
const TAG_SHOWN = 40;

type Mode = (typeof MODES)[number];

const isLegacyMode = (theme: string | undefined): theme is Mode =>
  (MODES as readonly (string | undefined)[]).includes(theme);

/**
 * Rows written before theme presets stored light/dark/system in `theme`:
 * read them as the Handoff preset in that mode.
 */
export const normalizeTheme = (
  row: Pick<Doc<"userPreferences">, "mode" | "theme">
): { mode?: Mode; theme?: (typeof THEMES)[number] } => {
  const { theme, mode } = row;
  if (isLegacyMode(theme)) {
    return { theme: "handoff", mode: mode ?? theme };
  }
  return { theme, mode };
};

const findRow = async (ctx: QueryCtx | MutationCtx, userId: string) =>
  await ctx.db
    .query("userPreferences")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .first();

/** The signed-in user's stored preferences (unset fields use app defaults), or null when signed out. */
export const get = query({
  args: {},
  returns: v.union(v.null(), preferencesValidator),
  handler: async (ctx): Promise<Infer<typeof preferencesValidator> | null> => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (!user) {
      return null;
    }
    const row = await findRow(ctx, user._id);
    if (!row) {
      return {};
    }
    const { _id, _creationTime, userId, updatedAt, ...stored } = row;
    const { theme, mode } = normalizeTheme(row);
    return { ...stored, theme, mode };
  },
});

/**
 * Merges the given fields into the signed-in user's preferences. `null` for
 * `radius` / `font` clears the override so it follows the theme again.
 */
export const update = mutation({
  args: preferenceUpdateFields,
  returns: v.null(),
  handler: async (ctx, { radius, font, language, ...fields }) => {
    const user = await authComponent.getAuthUser(ctx);
    for (const tag of [language, fields.systemLanguage]) {
      if (typeof tag === "string" && !LANGUAGE_TAG.test(tag)) {
        throw new Error(`"${tag.slice(0, TAG_SHOWN)}" isn't a language tag.`);
      }
    }
    const patch = {
      ...fields,
      ...(language === undefined ? {} : { language: language ?? undefined }),
      ...(radius === undefined ? {} : { radius: radius ?? undefined }),
      ...(font === undefined ? {} : { font: font ?? undefined }),
    };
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
    const digest = await ctx.db
      .query("inboxDigests")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique();
    if (digest) {
      await ctx.db.delete("inboxDigests", digest._id);
    }
    const onboarding = await ctx.db
      .query("userOnboarding")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique();
    if (onboarding) {
      await ctx.db.delete("userOnboarding", onboarding._id);
    }
    return null;
  },
});
