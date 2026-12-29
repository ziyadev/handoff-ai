import type { CSSProperties } from "react";

// Each team's colour on the Team page (DESIGN.md 5.6 agent card): one of the
// theme's semantic hues, picked once from the team's slug so it never moves.
// Amber is left out (it means "working"), red too (it means "failed"). The
// lead takes teal. Components read it as `var(--c)`, always tinted.

const TEAM_HUES = [
  "blue",
  "green",
  "rose",
  "violet",
  "orange",
  "teal",
] as const;

export type TeamHue = (typeof TEAM_HUES)[number];

const LEAD_HUE: TeamHue = "teal";

const hashOf = (text: string): number => {
  let hash = 0;
  for (const char of text) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 2_147_483_647;
  }
  return hash;
};

export const teamHue = (team: { isLead: boolean; slug: string }): TeamHue =>
  team.isLead
    ? LEAD_HUE
    : (TEAM_HUES[hashOf(team.slug) % TEAM_HUES.length] ?? LEAD_HUE);

/** `style` that sets `--c` to the hue, for `color-mix(…var(--c)…)` tints. */
export const hueStyle = (hue: TeamHue): CSSProperties =>
  ({ "--c": `var(--${hue})` }) as CSSProperties;
