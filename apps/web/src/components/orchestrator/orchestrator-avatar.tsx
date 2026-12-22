import { ROLE_LIFT, roleHue } from "#/components/agent-roles/role-hue.ts";
import type { AvatarSize } from "#/components/avatars/avatar-tile.tsx";
import {
  AvatarBadgeFrame,
  avatarGeometry,
  avatarPx,
} from "#/components/avatars/avatar-tile.tsx";
import type { BotState } from "#/components/avatars/bot-face.tsx";
import { BotFace } from "#/components/avatars/bot-face.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import type { RoleColor } from "#/lib/role-look.ts";
import type { OrchestratorIcon } from "#/lib/team-types.ts";

export type SpecialistFace = Exclude<OrchestratorIcon, "logo">;

/** Specialists store only an icon; it picks the face and its colour. */
const SPECIALIST_COLOR: Record<SpecialistFace, RoleColor> = {
  shield: "green",
  rocket: "rose",
  flask: "violet",
  radar: "blue",
  wrench: "orange",
  database: "amber",
};

/** `logo` is the lead's icon; on a specialist it falls back to the shield. */
const specialistFace = (icon: OrchestratorIcon | undefined): SpecialistFace =>
  icon === undefined || icon === "logo" ? "shield" : icon;

interface OrchestratorAvatarProps {
  className?: string;
  /** Show the tiny lead face that tags a specialist as part of Handoff's team. */
  corner?: boolean;
  icon?: OrchestratorIcon;
  isLead?: boolean;
  /** Edge: a named size or px. */
  size?: AvatarSize;
  state?: BotState;
}

/**
 * An orchestrator's face: the lead's own artwork, or a specialist's
 * silhouette and colour with an optional corner chip (the lead in miniature)
 * that says "on Handoff's team". Agent roles wear the same family of faces
 * with a harness badge (`RoleAvatar`).
 */
export const OrchestratorAvatar = ({
  className,
  corner = false,
  icon,
  isLead = false,
  size: sizeProp = 22,
  state,
}: OrchestratorAvatarProps) => {
  const size = avatarPx(sizeProp);
  if (isLead) {
    return <LeadAvatar className={className} size={size} state={state} />;
  }
  const face = specialistFace(icon);
  return (
    <AvatarBadgeFrame
      badge={
        corner ? <LeadAvatar size={avatarGeometry(size).badge} /> : undefined
      }
      badgeClassName="bg-background rounded-full"
      className={className}
      size={size}
    >
      <BotFace
        accent={roleHue[SPECIALIST_COLOR[face]]}
        face={face}
        lift={ROLE_LIFT[SPECIALIST_COLOR[face]]}
        size={size}
        state={state}
      />
    </AvatarBadgeFrame>
  );
};

interface FaceMarkProps {
  className?: string;
}

const MARK_SIZE = 16;
const ShieldMark = ({ className }: FaceMarkProps) => (
  <OrchestratorAvatar className={className} icon="shield" size={MARK_SIZE} />
);
const RocketMark = ({ className }: FaceMarkProps) => (
  <OrchestratorAvatar className={className} icon="rocket" size={MARK_SIZE} />
);
const FlaskMark = ({ className }: FaceMarkProps) => (
  <OrchestratorAvatar className={className} icon="flask" size={MARK_SIZE} />
);
const RadarMark = ({ className }: FaceMarkProps) => (
  <OrchestratorAvatar className={className} icon="radar" size={MARK_SIZE} />
);
const WrenchMark = ({ className }: FaceMarkProps) => (
  <OrchestratorAvatar className={className} icon="wrench" size={MARK_SIZE} />
);
const DatabaseMark = ({ className }: FaceMarkProps) => (
  <OrchestratorAvatar className={className} icon="database" size={MARK_SIZE} />
);

/** Each specialist's face as a component, for icon slots (command palette). */
export const orchestratorIconMap = {
  shield: ShieldMark,
  rocket: RocketMark,
  flask: FlaskMark,
  radar: RadarMark,
  wrench: WrenchMark,
  database: DatabaseMark,
} satisfies Record<SpecialistFace, unknown>;
