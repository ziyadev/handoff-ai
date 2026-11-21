import { v } from "convex/values";

// How an agent role looks: the icon and colour of its avatar tile. Pure
// constants (no server imports) so the web app can import the lists too.
// Both are optional on a role; the web derives a stable fallback from the
// role's name and slug (apps/web/src/lib/role-look.ts).

/** Curated icons a role can pick (lucide names, see the web's role-look.ts). */
export const ROLE_ICONS = [
  "bot",
  "search",
  "wrench",
  "bug",
  "eye",
  "flask",
  "code",
  "terminal",
  "git-pull-request",
  "shield",
  "database",
  "rocket",
  "gauge",
  "file-text",
  "palette",
  "sparkles",
  "cpu",
  "workflow",
] as const;
export type RoleIcon = (typeof ROLE_ICONS)[number];

/** Entity colours a role can pick (DESIGN.md 2.3, rendered tinted). */
export const ROLE_COLORS = [
  "indigo",
  "blue",
  "teal",
  "green",
  "amber",
  "orange",
  "rose",
  "violet",
  "slate",
] as const;
export type RoleColor = (typeof ROLE_COLORS)[number];

export const roleIconValidator = v.union(
  ...ROLE_ICONS.map((icon) => v.literal(icon))
);
export const roleColorValidator = v.union(
  ...ROLE_COLORS.map((color) => v.literal(color))
);
