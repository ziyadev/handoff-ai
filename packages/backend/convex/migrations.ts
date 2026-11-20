import { Migrations } from "@convex-dev/migrations";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { normalizeTheme } from "./preferences";
import schema from "./schema";

// Data migrations for app tables (component tables, e.g. Better Auth's, are
// owned by their components). Usage: README "Migrations".
export const migrations = new Migrations<DataModel, typeof schema>(
  components.migrations,
  { schema }
);

// Generic runner: bunx convex run migrations:run '{fn: "migrations:<name>"}'
export const run = migrations.runner();

// Example pattern (a no-op): visits every thread in batches and patches
// nothing. Copy it for real migrations, e.g. backfilling a new optional field:
//   migrateOne: async (ctx, doc) => {
//     if (doc.priority === undefined) await ctx.db.patch(doc._id, { priority: "none" });
//   },
// or return the fields to patch: migrateOne: () => ({ legacyField: undefined })
export const exampleNoop = migrations.define({
  table: "threads",
  migrateOne: () => {
    // Nothing to change.
  },
});

// Theme presets: `theme` used to hold light/dark/system. Move that to `mode`,
// set the Handoff preset, and map the old default accent (indigo) to "theme"
// (Handoff's own primary is the refined indigo).
export const appearanceThemeToMode = migrations.define({
  table: "userPreferences",
  migrateOne: (_ctx, doc) => {
    const { theme, mode } = normalizeTheme(doc);
    if (theme === doc.theme && mode === doc.mode) {
      return;
    }
    return {
      theme,
      mode,
      ...(doc.accent === "indigo" ? { accent: "theme" as const } : {}),
    };
  },
});

// Runs every migration listed, in order (each is skipped once it has completed).
// Append new migrations here and run: bunx convex run migrations:runAll
export const runAll = migrations.runner([
  internal.migrations.exampleNoop,
  internal.migrations.appearanceThemeToMode,
]);
