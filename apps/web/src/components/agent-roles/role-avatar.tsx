import type { LucideIcon } from "lucide-react";
import {
  BotIcon,
  BugIcon,
  CodeIcon,
  CpuIcon,
  DatabaseIcon,
  EyeIcon,
  FileTextIcon,
  FlaskConicalIcon,
  GaugeIcon,
  GitPullRequestIcon,
  PaletteIcon,
  RocketIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TerminalIcon,
  WorkflowIcon,
  WrenchIcon,
} from "lucide-react";
import type { CSSProperties } from "react";
import type { AvatarSize } from "#/components/avatars/avatar-tile.tsx";
import {
  AvatarTile,
  avatarGeometry,
  avatarPx,
} from "#/components/avatars/avatar-tile.tsx";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import { entityColor } from "#/lib/mock-data.ts";
import { harnessIconId, harnessIdFromName } from "#/lib/models.ts";
import type { RoleColor, RoleIcon, RoleLookSource } from "#/lib/role-look.ts";
import { roleKeyOf, roleLook } from "#/lib/role-look.ts";
import { useAgentRoles } from "#/lib/team.ts";

/** Lucide glyph for each icon a role can pick. */
export const roleIconMap: Record<RoleIcon, LucideIcon> = {
  bot: BotIcon,
  search: SearchIcon,
  wrench: WrenchIcon,
  bug: BugIcon,
  eye: EyeIcon,
  flask: FlaskConicalIcon,
  code: CodeIcon,
  terminal: TerminalIcon,
  "git-pull-request": GitPullRequestIcon,
  shield: ShieldCheckIcon,
  database: DatabaseIcon,
  rocket: RocketIcon,
  gauge: GaugeIcon,
  "file-text": FileTextIcon,
  palette: PaletteIcon,
  sparkles: SparklesIcon,
  cpu: CpuIcon,
  workflow: WorkflowIcon,
};

/**
 * DESIGN.md 5.11 tint recipe with `--c` set to the role's entity colour: a
 * soft fill, a glyph pulled toward the foreground for contrast in both
 * modes, and a hairline in the same hue so the tile holds on any surface.
 */
export const roleTintStyle = (color: RoleColor): CSSProperties =>
  ({
    "--c": entityColor[color],
    background: "color-mix(in srgb, var(--c) 17%, var(--background))",
    boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--c) 26%, transparent)",
    color: "color-mix(in srgb, var(--c) 62%, var(--foreground))",
  }) as CSSProperties;

const BOLD_STROKE_BELOW = 20;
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
  const Icon = roleIconMap[icon];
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
      <Icon
        size={geometry.icon}
        strokeWidth={edge < BOLD_STROKE_BELOW ? 2 : 1.8}
      />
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
  /** Harness display name ("Claude Code") the worker runs on. */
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
