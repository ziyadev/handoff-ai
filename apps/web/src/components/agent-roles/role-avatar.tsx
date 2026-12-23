import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { AgentMark } from "#/components/avatars/agent-mark.tsx";
import type { AvatarSize } from "#/components/avatars/avatar-size.ts";
import { avatarPx } from "#/components/avatars/avatar-size.ts";
import type { MarkSource } from "#/lib/agent-marks.ts";
import { markSpecFor, roleKeyOf } from "#/lib/agent-marks.ts";
import { useAgentRoles } from "#/lib/team.ts";

const GENERIC_ROLE_LABEL = "Worker";

interface RoleAvatarProps {
  className?: string;
  role: MarkSource;
  size?: AvatarSize;
  state?: MarkState;
}

/** An agent role's mark. Sibling of `OrchestratorAvatar`. */
export const RoleAvatar = ({
  className,
  role,
  size = "lg",
  state,
}: RoleAvatarProps) => (
  <AgentMark
    className={className}
    size={avatarPx(size)}
    spec={markSpecFor(role)}
    state={state}
  />
);

interface WorkerAvatarProps {
  className?: string;
  /** The worker's display name ("Fixer 2"). */
  name: string;
  /** The role it was started from, when known. */
  roleId?: string;
  /** The role's name as the worker carries it ("Fixer"), when it has one. */
  roleLabel?: string;
  size?: AvatarSize;
  state?: MarkState;
}

/**
 * A worker agent in a thread or session: the mark of the role it was started
 * from. Workers whose role is gone (archived) or unknown get the mark their
 * name gives.
 */
export const WorkerAvatar = ({
  className,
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
  // The label can be a sentence about the job, so without a role the mark
  // comes from the name. It then matches the role's own, which arrives a
  // moment later.
  return (
    <RoleAvatar
      className={className}
      role={role ?? { name }}
      size={size}
      state={state}
    />
  );
};
