import { ROLE_LIFT, roleHue } from "#/components/agent-roles/role-hue.ts";
import type { AvatarSize } from "#/components/avatars/avatar-tile.tsx";
import {
  AvatarBadgeFrame,
  avatarGeometry,
  avatarPx,
} from "#/components/avatars/avatar-tile.tsx";
import type { BotState } from "#/components/avatars/bot-face.tsx";
import { BotFace } from "#/components/avatars/bot-face.tsx";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import { harnessIconId, harnessIdFromName } from "#/lib/models.ts";
import type { RoleColor, RoleIcon, RoleLookSource } from "#/lib/role-look.ts";
import { roleKeyOf, roleLook } from "#/lib/role-look.ts";
import { useAgentRoles } from "#/lib/team.ts";

const GENERIC_ROLE_LABEL = "Worker";

interface RoleTileProps {
  /** Show the harness badge (20px and up). Off inside tight stacks. */
  badge?: boolean;
  className?: string;
  color: RoleColor;
  /** `HarnessIcon` id of the harness the role runs on; omit for no badge. */
  harnessIcon?: string;
  /** Picks the face (silhouette and job mark). */
  icon: RoleIcon;
  size?: AvatarSize;
  state?: BotState;
}

/** A role's face in its colour, with the harness logo on the corner. */
export const RoleTile = ({
  badge = true,
  className,
  color,
  harnessIcon,
  icon,
  size = "md",
  state,
}: RoleTileProps) => {
  const edge = avatarPx(size);
  return (
    <AvatarBadgeFrame
      badge={
        badge && harnessIcon ? (
          <HarnessIcon
            harness={harnessIcon}
            size={avatarGeometry(edge).badgeGlyph}
          />
        ) : undefined
      }
      badgeClassName="bg-background text-foreground"
      className={className}
      size={edge}
    >
      <BotFace
        accent={roleHue[color]}
        face={icon}
        lift={ROLE_LIFT[color]}
        size={edge}
        state={state}
      />
    </AvatarBadgeFrame>
  );
};

interface RoleAvatarProps {
  badge?: boolean;
  className?: string;
  role: RoleLookSource & { harnessId?: string };
  size?: AvatarSize;
  state?: BotState;
}

/**
 * An agent role: its own face in its own colour, tagged with the harness it
 * runs on. Sibling of `OrchestratorAvatar` (same family, same badge corner).
 */
export const RoleAvatar = ({
  badge,
  className,
  role,
  size = "lg",
  state,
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
      state={state}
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
  state?: BotState;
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
  state,
}: WorkerAvatarProps) => {
  const { roles } = useAgentRoles();
  // "Worker" is the placeholder label of agents that never had a role name.
  const label =
    roleLabel && roleLabel !== GENERIC_ROLE_LABEL ? roleLabel : name;
  const key = roleKeyOf(label);
  const role =
    roles.find((item) => item._id === roleId) ??
    roles.find((item) => item.slug === key || roleKeyOf(item.name) === key);
  // The label can be a sentence about the job, so a look comes from the name.
  // It then matches the role's own look, which arrives a moment later.
  const look = roleLook(role ?? { name, slug: roleKeyOf(name) });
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
      state={state}
    />
  );
};
