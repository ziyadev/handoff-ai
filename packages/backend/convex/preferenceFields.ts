import type { VLiteral, VUnion } from "convex/values";
import { v } from "convex/values";

// Validators for the userPreferences table (shared by schema.ts and
// preferences.ts). Every field is optional: the web app fills in defaults
// (apps/web/src/lib/preferences.ts, lib/appearance.ts).

/** `v.union` of string literals, typed as the literal union. */
const literals = <T extends string>(values: readonly T[]) =>
  v.union(...values.map((value) => v.literal(value))) as unknown as VUnion<
    T,
    VLiteral<T, "required">[],
    "required",
    never
  >;

export const HOME_VIEWS = ["/dashboard", "/inbox", "/my-threads"] as const;
export const THREAD_OPEN_MODES = ["drawer", "full"] as const;
export const WEEK_STARTS = ["monday", "sunday", "saturday"] as const;
export const DATE_FORMATS = ["MMM d", "d/M", "M/d", "yyyy-MM-dd"] as const;
export const TIME_FORMATS = ["12", "24"] as const;
export const THEMES = ["system", "light", "dark"] as const;
export const ACCENTS = [
  "indigo",
  "blue",
  "violet",
  "teal",
  "rose",
  "graphite",
] as const;
export const DENSITIES = ["comfortable", "compact"] as const;
export const MOTIONS = ["system", "reduce"] as const;

export const preferenceFields = {
  // Preferences
  homeView: v.optional(literals(HOME_VIEWS)),
  openThreadsIn: v.optional(literals(THREAD_OPEN_MODES)),
  weekStart: v.optional(literals(WEEK_STARTS)),
  dateFormat: v.optional(literals(DATE_FORMATS)),
  timeFormat: v.optional(literals(TIME_FORMATS)),
  confirmDelete: v.optional(v.boolean()),
  showShortcutHints: v.optional(v.boolean()),
  notifyMentions: v.optional(v.boolean()),
  notifyAssignments: v.optional(v.boolean()),
  notifyAgentQuestions: v.optional(v.boolean()),
  notifyRunFailures: v.optional(v.boolean()),
  notifyDigest: v.optional(v.boolean()),
  // Appearance
  theme: v.optional(literals(THEMES)),
  accent: v.optional(literals(ACCENTS)),
  density: v.optional(literals(DENSITIES)),
  sidebarDensity: v.optional(literals(DENSITIES)),
  motion: v.optional(literals(MOTIONS)),
};
