import type { RoleColor } from "#/lib/role-look.ts";

/** Ambers go brown at the shared lightness steps, so they sit higher. */
export const ROLE_LIFT: Partial<Record<RoleColor, number>> = {
  amber: 0.1,
  orange: 0.05,
};

/**
 * The hue behind each role colour. Seven are the theme's own semantic hues
 * (DESIGN.md 2.1), so they follow the preset. Indigo and slate have no theme
 * token. `BotFace` fixes the lightness, so one value serves both modes.
 */
export const roleHue: Record<RoleColor, string> = {
  indigo: "oklch(0.5 0.18 276)",
  blue: "var(--blue)",
  teal: "var(--teal)",
  green: "var(--green)",
  amber: "var(--amber)",
  orange: "var(--orange)",
  rose: "var(--rose)",
  violet: "var(--violet)",
  slate: "oklch(0.5 0.04 256)",
};
