import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { AgentMark } from "#/components/avatars/agent-mark.tsx";
import type { AvatarSize } from "#/components/avatars/avatar-size.ts";
import { avatarPx } from "#/components/avatars/avatar-size.ts";
import { LEAD_MARK } from "#/lib/agent-marks.ts";

// The lead orchestrator (Handoff): two halves passing one piece between them.
// No other agent can wear this mark.

interface LeadMarkProps {
  className?: string;
  /** Rendered width and height in px. Defaults to 16. */
  size?: number;
}

/** The lead's mark for icon slots such as nav rows and menus. */
export const LeadMark = ({ className, size = 16 }: LeadMarkProps) => (
  <AgentMark className={className} size={size} spec={LEAD_MARK} />
);

interface LeadAvatarProps {
  className?: string;
  /** Edge: a named size or px. Defaults to 22. */
  size?: AvatarSize;
  state?: MarkState;
}

/** The lead's avatar. */
export const LeadAvatar = ({
  className,
  size = 22,
  state,
}: LeadAvatarProps) => (
  <AgentMark
    className={className}
    size={avatarPx(size)}
    spec={LEAD_MARK}
    state={state}
  />
);
