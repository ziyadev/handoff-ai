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
/** Theme presets (DESIGN.md "Themes"); `handoff` is the default. */
export const THEMES = [
  "handoff",
  "graphite",
  "paper",
  "contrast",
  "cloud",
  "midnight",
  "terminal",
] as const;
/** Light / dark / system. Stored as `theme` before theme presets existed. */
export const MODES = ["system", "light", "dark"] as const;
/** Corner radius scale (`data-radius`); unset follows the theme. */
export const RADII = ["none", "sharp", "default", "soft"] as const;
/** Font pairing (`data-font`); unset follows the theme. */
export const FONTS = [
  "geist",
  "inter",
  "plex",
  "public-sans",
  "manrope",
  "jetbrains",
  "system",
] as const;
/** `theme` = the preset's own primary (default); the rest override it. */
export const ACCENTS = [
  "theme",
  "indigo",
  "blue",
  "violet",
  "teal",
  "rose",
  "graphite",
] as const;
export const DENSITIES = ["comfortable", "compact"] as const;
export const MOTIONS = ["system", "reduce"] as const;

/** A language tag ("ar", "pt-BR"): Settings > General > Language. */
export const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/u;

const settingsFields = {
  // Preferences
  /** The app language the person picked; unset follows the computer's. */
  language: v.optional(v.string()),
  /** The computer's language, as the app last saw it (navigator.language). */
  systemLanguage: v.optional(v.string()),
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
  /** Native OS notifications when something needs you (desktopNotify.ts). */
  notifyDesktop: v.optional(v.boolean()),
  // Appearance
  mode: v.optional(literals(MODES)),
  accent: v.optional(literals(ACCENTS)),
  density: v.optional(literals(DENSITIES)),
  sidebarDensity: v.optional(literals(DENSITIES)),
  motion: v.optional(literals(MOTIONS)),
};

/** Preferences as the app reads them (api.preferences.get). */
export const preferenceFields = {
  ...settingsFields,
  theme: v.optional(literals(THEMES)),
  radius: v.optional(literals(RADII)),
  font: v.optional(literals(FONTS)),
};

/**
 * Arguments of api.preferences.update: `null` clears a per-theme override
 * (`radius`, `font`) so it follows the theme again, and `language` so it
 * follows the computer.
 */
export const preferenceUpdateFields = {
  ...settingsFields,
  /** `null`: follow the computer's language again. */
  language: v.optional(v.union(v.string(), v.null())),
  theme: v.optional(literals(THEMES)),
  radius: v.optional(v.union(literals(RADII), v.null())),
  font: v.optional(v.union(literals(FONTS), v.null())),
};

/**
 * Stored shape (schema.ts). `theme` also accepts the legacy mode values
 * written before presets existed; api.preferences.get normalizes them and
 * migrations:appearanceThemeToMode rewrites them.
 */
export const storedPreferenceFields = {
  ...preferenceFields,
  theme: v.optional(v.union(literals(THEMES), literals(MODES))),
};
