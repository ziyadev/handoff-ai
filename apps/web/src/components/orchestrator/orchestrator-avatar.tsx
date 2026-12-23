import { useQuery } from "@tanstack/react-query";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { AgentMark } from "#/components/avatars/agent-mark.tsx";
import type { AvatarSize } from "#/components/avatars/avatar-size.ts";
import { avatarPx } from "#/components/avatars/avatar-size.ts";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import type { StoredMark } from "#/lib/agent-marks.ts";
import { markSpecFor, specialistIcon } from "#/lib/agent-marks.ts";
import { orchestratorsQuery } from "#/lib/team.ts";
import type { OrchestratorIcon } from "#/lib/team-types.ts";

interface SpecialistAvatarProps {
  className?: string;
  /** The icon stored before marks existed. */
  icon?: OrchestratorIcon;
  /** The specialist's stored mark, when the caller has its row. */
  mark?: StoredMark;
  name?: string;
  /** Edge: a named size or px. */
  size?: AvatarSize;
  state?: MarkState;
}

interface OrchestratorAvatarProps extends SpecialistAvatarProps {
  isLead?: boolean;
  /** Looks the stored mark up, for callers that only know who it is. */
  slug?: string;
}

const DEFAULT_SIZE = 22;

const SpecialistAvatar = ({
  className,
  icon,
  mark,
  name,
  size = DEFAULT_SIZE,
  state,
}: SpecialistAvatarProps) => (
  <AgentMark
    className={className}
    size={avatarPx(size)}
    spec={markSpecFor({ icon: specialistIcon(icon), mark, name })}
    state={state}
  />
);

const SpecialistBySlug = ({
  slug,
  ...props
}: SpecialistAvatarProps & { slug: string }) => {
  const { data } = useQuery(orchestratorsQuery);
  const row = data?.find(
    (item) => item.slug === slug || item.name === props.name
  );
  return (
    <SpecialistAvatar
      {...props}
      icon={row?.icon ?? props.icon}
      mark={row?.mark}
      name={row?.name ?? props.name}
    />
  );
};

/**
 * An orchestrator's mark: the lead's own, or a specialist's. Agent roles wear
 * the same kind of marks (`RoleAvatar`).
 */
export const OrchestratorAvatar = ({
  isLead = false,
  slug,
  ...props
}: OrchestratorAvatarProps) => {
  if (isLead) {
    return (
      <LeadAvatar
        className={props.className}
        size={props.size}
        state={props.state}
      />
    );
  }
  return slug && !props.mark ? (
    <SpecialistBySlug {...props} slug={slug} />
  ) : (
    <SpecialistAvatar {...props} />
  );
};
