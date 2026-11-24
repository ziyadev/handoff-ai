import {
  BotIcon,
  Bug01Icon,
  ChipIcon,
  DashboardSpeed02Icon,
  DatabaseIcon,
  FileTextIcon,
  GitPullRequestIcon,
  PaintBoardIcon,
  Rocket01Icon,
  Search01Icon,
  SecurityCheckIcon,
  SourceCodeIcon,
  SparklesIcon,
  TerminalIcon,
  TestTube01Icon,
  ViewIcon,
  WorkflowCircle03Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import type { CSSProperties } from "react";
import type { AvatarSize } from "#/components/avatars/avatar-tile.tsx";
import {
  AvatarTile,
  avatarGeometry,
  avatarPx,
} from "#/components/avatars/avatar-tile.tsx";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { harnessIconId, harnessIdFromName } from "#/lib/models.ts";
import type { RoleColor, RoleIcon, RoleLookSource } from "#/lib/role-look.ts";
import { roleKeyOf, roleLook } from "#/lib/role-look.ts";
import { useAgentRoles } from "#/lib/team.ts";

/** Lucide glyph for each icon a role can pick. */
export const roleIconMap: Record<RoleIcon, AppIcon> = {
  bot: BotIcon,
  search: Search01Icon,
  wrench: Wrench01Icon,
  bug: Bug01Icon,
  eye: ViewIcon,
  flask: TestTube01Icon,
  code: SourceCodeIcon,
  terminal: TerminalIcon,
  "git-pull-request": GitPullRequestIcon,
  shield: SecurityCheckIcon,
  database: DatabaseIcon,
  rocket: Rocket01Icon,
  gauge: DashboardSpeed02Icon,
  "file-text": FileTextIcon,
  palette: PaintBoardIcon,
  sparkles: SparklesIcon,
  cpu: ChipIcon,
  workflow: WorkflowCircle03Icon,
};

/**
 * The hue behind each role colour. Seven are the theme's own semantic hues
 * (DESIGN.md 2.1), so they follow the preset and the mode. Indigo and slate
 * have no theme token: they are set here at the same lightness and chroma
 * steps as the others, per mode.
 */
const ROLE_HUE: Record<RoleColor, string> = {
  indigo: "light-dark(oklch(0.5 0.18 276), oklch(0.74 0.13 278))",
  blue: "var(--blue)",
  teal: "var(--teal)",
  green: "var(--green)",
  amber: "var(--amber)",
  orange: "var(--orange)",
  rose: "var(--rose)",
  violet: "var(--violet)",
  slate: "light-dark(oklch(0.5 0.04 256), oklch(0.74 0.04 256))",
};

/**
 * One recipe for every role tile (DESIGN.md 5.11 agent avatar): the hue
 * mixed into the background as a flat fill, the glyph in the hue itself,
 * and a faint same-hue hairline so the tile keeps its edge on cards, wells
 * and hovered rows. Opaque, so it never changes with what is behind it.
 */
export const roleTintStyle = (color: RoleColor): CSSProperties =>
  ({
    "--c": ROLE_HUE[color],
    background:
      "light-dark(color-mix(in oklab, var(--c) 13%, var(--background)), color-mix(in oklab, var(--c) 20%, var(--background)))",
    boxShadow: "inset 0 0 0 1px color-mix(in oklab, var(--c) 16%, transparent)",
    color: "var(--c)",
  }) as CSSProperties;

const GENERIC_ROLE_LABEL = "Worker";

interface RoleTileProps {
  /** Show the harness badge (tiles of 20px and up). Off inside tight stacks. */
  badge?: boolean;
  className?: string;
  color: RoleColor;
  /** `HarnessIcon` id of the harness the role runs on; omit for no badge. */
  harnessIcon?: string;
  icon: RoleIcon;
  size?: AvatarSize;
}

/** A role's icon on its colour, with the harness logo on the corner. */
export const RoleTile = ({
  badge = true,
  className,
  color,
  harnessIcon,
  icon,
  size = "md",
}: RoleTileProps) => {
  const edge = avatarPx(size);
  const geometry = avatarGeometry(edge);
  return (
    <AvatarTile
      badge={
        badge && harnessIcon ? (
          <HarnessIcon harness={harnessIcon} size={geometry.badgeGlyph} />
        ) : undefined
      }
      badgeClassName="bg-background text-foreground"
      className={className}
      size={edge}
      tileStyle={roleTintStyle(color)}
    >
      <Icon icon={roleIconMap[icon]} size={geometry.icon} />
    </AvatarTile>
  );
};

interface RoleAvatarProps {
  badge?: boolean;
  className?: string;
  role: RoleLookSource & { harnessId?: string };
  size?: AvatarSize;
}

/**
 * An agent role: its own icon on its own colour, tagged with the harness it
 * runs on. Sibling of `OrchestratorAvatar` (same tile, same badge corner).
 */
export const RoleAvatar = ({
  badge,
  className,
  role,
  size = "lg",
}: RoleAvatarProps) => {
  const look = roleLook(role);
  return (
    <RoleTile
      badge={badge}
      className={className}
      color={look.color}
      harnessIcon={role.harnessId ? harnessIconId(role.harnessId) : undefined}
      icon={look.icon}
      size={size}
    />
  );
};

interface WorkerAvatarProps {
  badge?: boolean;
  className?: string;
  /** Harness display name ("Claude Agent") the worker runs on. */
  harness?: string;
  /** Harness id ("claude-code"); wins over `harness`. */
  harnessId?: string;
  /** The worker's display name ("Fixer 2"). */
  name: string;
  /** The role it was started from, when known. */
  roleId?: string;
  /** The role's name as the worker carries it ("Fixer"), when it has one. */
  roleLabel?: string;
  size?: AvatarSize;
}

/**
 * A worker agent in a thread or session: the avatar of the role it was
 * started from, with the harness it actually runs on. Workers whose role is
 * gone (archived) or unknown get the look derived from their name.
 */
export const WorkerAvatar = ({
  badge,
  className,
  harness,
  harnessId,
  name,
  roleId,
  roleLabel,
  size = "sm",
}: WorkerAvatarProps) => {
  const { roles } = useAgentRoles();
  // "Worker" is the placeholder label of agents that never had a role name.
  const label =
    roleLabel && roleLabel !== GENERIC_ROLE_LABEL ? roleLabel : name;
  const key = roleKeyOf(label);
  const role =
    roles.find((item) => item._id === roleId) ??
    roles.find((item) => item.slug === key || roleKeyOf(item.name) === key);
  const look = roleLook(role ?? { name: label, slug: key });
  let harnessIcon: string | undefined;
  if (harnessId) {
    harnessIcon = harnessIconId(harnessId);
  } else if (harness) {
    harnessIcon = harnessIdFromName(harness);
  } else if (role) {
    harnessIcon = harnessIconId(role.harnessId);
  }
  return (
    <RoleTile
      badge={badge}
      className={className}
      color={look.color}
      harnessIcon={harnessIcon}
      icon={look.icon}
      size={size}
    />
  );
};
