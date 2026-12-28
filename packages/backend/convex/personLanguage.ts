import type { MutationCtx, QueryCtx } from "./_generated/server";

// The language a person reads Handoff in (Settings > General > Language,
// else their computer's): agents write to them in it. Kept apart from
// preferences.ts so the orchestrator's context can read it without auth.

/**
 * A person's language tag ("ar", "pt-BR"): the one they picked, else the
 * one their computer reported. Undefined when the app never said.
 */
export const languageOf = async (
  ctx: QueryCtx | MutationCtx,
  userId: string
): Promise<string | undefined> => {
  const row = await ctx.db
    .query("userPreferences")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .first();
  return row?.language ?? row?.systemLanguage;
};

/** A tag's English name ("ar" → "Arabic"); the tag itself if unknown. */
export const languageName = (tag: string): string => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
};
