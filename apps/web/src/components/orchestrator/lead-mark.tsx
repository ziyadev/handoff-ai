import type { AvatarSize } from "#/components/avatars/avatar-tile.tsx";
import { avatarPx } from "#/components/avatars/avatar-tile.tsx";
import type { BotState } from "#/components/avatars/bot-face.tsx";
import { BotFace } from "#/components/avatars/bot-face.tsx";

// The lead orchestrator (Handoff): the hero of the face family. A brand-lit
// sphere with a bite taken out and a small orb riding in it, the one it hands
// work to. While it works, the orb travels around it.

interface LeadMarkProps {
  className?: string;
  /** Rendered width and height in px. Defaults to 16. */
  size?: number;
}

/** The lead's face for icon slots such as nav rows and menus. */
export const LeadMark = ({ className, size = 16 }: LeadMarkProps) => (
  <BotFace className={className} face="lead" size={size} />
);

interface LeadAvatarProps {
  className?: string;
  /** Edge: a named size or px. Defaults to 22. */
  size?: AvatarSize;
  state?: BotState;
}

/** The lead's avatar. */
export const LeadAvatar = ({
  className,
  size = 22,
  state,
}: LeadAvatarProps) => (
  <BotFace
    className={className}
    face="lead"
    size={avatarPx(size)}
    state={state}
  />
);
