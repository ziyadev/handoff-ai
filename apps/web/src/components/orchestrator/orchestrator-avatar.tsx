import {
  DatabaseIcon,
  Radar01Icon,
  Rocket01Icon,
  SecurityCheckIcon,
  TestTube01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import type { AvatarSize } from "#/components/avatars/avatar-tile.tsx";
import {
  AvatarTile,
  avatarGeometry,
  avatarPx,
} from "#/components/avatars/avatar-tile.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { OrchestratorIcon } from "#/lib/team-types.ts";

/** Glyph for each specialist icon. The lead has its own mark (`LeadMark`). */
export const orchestratorIconMap: Record<
  Exclude<OrchestratorIcon, "logo">,
  AppIcon
> = {
  shield: SecurityCheckIcon,
  rocket: Rocket01Icon,
  flask: TestTube01Icon,
  radar: Radar01Icon,
  wrench: Wrench01Icon,
  database: DatabaseIcon,
};

interface OrchestratorAvatarProps {
  className?: string;
  /** Show the tiny lead emblem that tags a specialist as part of Handoff's team. */
  corner?: boolean;
  icon?: OrchestratorIcon;
  isLead?: boolean;
  /** Tile edge: a named size or px. */
  size?: AvatarSize;
}

/**
 * The lead is its own dimensional emblem on a brand enamel tile (`LeadAvatar`). A specialist is a neutral tile with an icon
 * icon (no hue), and an optional corner chip, the lead's emblem in miniature, that says "on Handoff's team".
 * Agent roles use the same tile with their own colour and a harness badge
 * (`RoleAvatar`).
 */
export function OrchestratorAvatar({
  className,
  corner = false,
  icon: iconProp,
  isLead: isLeadProp,
  size: sizeProp = 22,
}: OrchestratorAvatarProps) {
  const size = avatarPx(sizeProp);
  const icon = iconProp ?? "shield";
  const isLead = isLeadProp === true;
  if (isLead) {
    return <LeadAvatar className={className} size={size} />;
  }

  const glyph = orchestratorIconMap[icon === "logo" ? "shield" : icon];
  const geometry = avatarGeometry(size);

  return (
    <AvatarTile
      badge={corner ? <LeadAvatar size={geometry.badge} /> : undefined}
      badgeClassName="overflow-hidden"
      className={className}
      size={size}
      tileClassName="bg-surface-3 text-foreground border-border border"
    >
      <Icon icon={glyph} size={geometry.icon} />
    </AvatarTile>
  );
}
