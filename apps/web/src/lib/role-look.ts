import type { RoleColor, RoleIcon } from "@handoff/backend/convex/roleLook";
import { ROLE_COLORS, ROLE_ICONS } from "@handoff/backend/convex/roleLook";

// How an agent role looks: the icon and colour of its avatar tile. A role
// stores both once someone picks them; until then they are derived from its
// name (what the role does) and slug (a stable key), so every role is
// distinct and keeps its look across pages.

export type { RoleColor, RoleIcon } from "@handoff/backend/convex/roleLook";

export const roleIcons: readonly RoleIcon[] = ROLE_ICONS;
export const roleColors: readonly RoleColor[] = ROLE_COLORS;

export const roleIconLabel: Record<RoleIcon, string> = {
  bot: "Bot",
  search: "Search",
  wrench: "Wrench",
  bug: "Bug",
  eye: "Eye",
  flask: "Flask",
  code: "Code",
  terminal: "Terminal",
  "git-pull-request": "Pull request",
  shield: "Shield",
  database: "Database",
  rocket: "Rocket",
  gauge: "Gauge",
  "file-text": "Document",
  palette: "Palette",
  sparkles: "Sparkles",
  cpu: "Chip",
  workflow: "Workflow",
};

export const roleColorLabel: Record<RoleColor, string> = {
  indigo: "Indigo",
  blue: "Blue",
  teal: "Teal",
  green: "Green",
  amber: "Amber",
  orange: "Orange",
  rose: "Rose",
  violet: "Violet",
  slate: "Slate",
};

export interface RoleLook {
  color: RoleColor;
  icon: RoleIcon;
}

/** What a role's look is read from; every field is optional. */
export interface RoleLookSource {
  color?: RoleColor;
  icon?: RoleIcon;
  name?: string;
  /** Stable key; the name stands in for roles that have none yet. */
  slug?: string;
}

/** What a role does, read from its name: first match wins. */
const NAME_LOOKS: readonly (readonly [RegExp, RoleLook])[] = [
  [/bug|debug/u, { icon: "bug", color: "rose" }],
  [/secret|credential|leak/u, { icon: "search", color: "amber" }],
  [/secur|vuln|guard|complian/u, { icon: "shield", color: "green" }],
  [
    /investigat|research|triag|diagnos|explor|scout|scan/u,
    { icon: "search", color: "blue" },
  ],
  [/analy[sz]|metric|insight|report/u, { icon: "gauge", color: "teal" }],
  [/smoke|canary|sanity/u, { icon: "flask", color: "slate" }],
  [/fix|repair|patch|refactor|maintain/u, { icon: "wrench", color: "orange" }],
  [/review|audit|inspect|critic/u, { icon: "eye", color: "indigo" }],
  [/test|\bqa\b|quality|verif/u, { icon: "flask", color: "violet" }],
  [
    /data|\bsql\b|migrat|schema|warehouse/u,
    { icon: "database", color: "amber" },
  ],
  [/deploy|releas|ship|launch/u, { icon: "rocket", color: "rose" }],
  [/perf|speed|optimi[sz]|bench/u, { icon: "gauge", color: "amber" }],
  [/doc|writ|scribe|changelog/u, { icon: "file-text", color: "slate" }],
  [/\bu[ix]\b|design|styl|frontend/u, { icon: "palette", color: "violet" }],
  [
    /\bprs?\b|pull request|merge|\bgit\b/u,
    { icon: "git-pull-request", color: "green" },
  ],
  [
    /\bops\b|devops|infra|shell|script|\bcli\b/u,
    { icon: "terminal", color: "slate" },
  ],
  [/plan|architect|workflow|pipeline/u, { icon: "workflow", color: "indigo" }],
  [
    /build|implement|develop|engineer|cod(?:e|er|ing)\b/u,
    { icon: "code", color: "blue" },
  ],
];

/** Icons that say nothing about the job, for names that match no keyword. */
const NEUTRAL_ICONS: readonly RoleIcon[] = [
  "bot",
  "sparkles",
  "cpu",
  "code",
  "terminal",
  "workflow",
];

const DEFAULT_LOOK: RoleLook = { icon: "bot", color: "indigo" };

const HASH_BASE = 31;
const HASH_MOD = 2_147_483_647;
const DISPLAY_SUFFIX = /[\s-]+\d+$/u;
const NON_KEY = /[^a-z0-9]+/gu;
const EDGE_DASHES = /^-+|-+$/gu;

const hashOf = (text: string): number => {
  let hash = 7;
  for (const char of text) {
    hash = (hash * HASH_BASE + (char.codePointAt(0) ?? 0)) % HASH_MOD;
  }
  return hash;
};

/** "Fixer 2" and "fixer-2" are the role "fixer". */
export const roleKeyOf = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(DISPLAY_SUFFIX, "")
    .replace(NON_KEY, "-")
    .replace(EDGE_DASHES, "");

/**
 * The icon and colour a role shows: what it stores, else a look derived
 * from its name's keywords, else a stable pick from its slug. A role with
 * no slug yet (a draft being named) stays on the defaults, so its look
 * doesn't jump with every keystroke.
 */
export const roleLook = (role: RoleLookSource): RoleLook => {
  const name = (role.name ?? "").toLowerCase();
  const byName = NAME_LOOKS.find(([pattern]) => pattern.test(name))?.[1];
  const hash = role.slug === undefined ? undefined : hashOf(role.slug);
  const hashed: RoleLook | undefined =
    hash === undefined
      ? undefined
      : {
          // Colour and icon read different digits of the hash, so every
          // colour can meet every neutral icon.
          icon:
            NEUTRAL_ICONS[
              Math.floor(hash / roleColors.length) % NEUTRAL_ICONS.length
            ] ?? DEFAULT_LOOK.icon,
          color: roleColors[hash % roleColors.length] ?? DEFAULT_LOOK.color,
        };
  return {
    icon: role.icon ?? byName?.icon ?? hashed?.icon ?? DEFAULT_LOOK.icon,
    color: role.color ?? byName?.color ?? hashed?.color ?? DEFAULT_LOOK.color,
  };
};

/** The palette colour the fewest of `roles` use (first wins a tie). */
export const leastUsedRoleColor = (
  roles: readonly RoleLookSource[]
): RoleColor => {
  const uses = new Map<RoleColor, number>();
  for (const role of roles) {
    const { color } = roleLook(role);
    uses.set(color, (uses.get(color) ?? 0) + 1);
  }
  let best: RoleColor = "indigo";
  let bestUses = Number.POSITIVE_INFINITY;
  for (const color of roleColors) {
    const count = uses.get(color) ?? 0;
    if (count < bestUses) {
      best = color;
      bestUses = count;
    }
  }
  return best;
};
