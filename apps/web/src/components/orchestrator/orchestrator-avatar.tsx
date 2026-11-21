import type { LucideIcon } from "lucide-react";
import {
  DatabaseIcon,
  FlaskConicalIcon,
  RadarIcon,
  RocketIcon,
  ShieldCheckIcon,
  WrenchIcon,
} from "lucide-react";
import type { AvatarSize } from "#/components/avatars/avatar-tile.tsx";
import {
  AvatarTile,
  avatarGeometry,
  avatarPx,
} from "#/components/avatars/avatar-tile.tsx";
import { LogoMark, LogoTile } from "#/components/brand/logo.tsx";
import type { OrchestratorIcon } from "#/lib/team-types.ts";

/** Lucide glyph for each specialist icon. The lead uses the app logo instead. */
export const orchestratorIconMap: Record<
  Exclude<OrchestratorIcon, "logo">,
  LucideIcon
> = {
  shield: ShieldCheckIcon,
  rocket: RocketIcon,
  flask: FlaskConicalIcon,
  radar: RadarIcon,
  wrench: WrenchIcon,
  database: DatabaseIcon,
};

interface OrchestratorAvatarProps {
  className?: string;
  /** Show the tiny logo mark that tags a specialist as an orchestrator. */
  corner?: boolean;
  icon?: OrchestratorIcon;
  isLead?: boolean;
  /** Tile edge: a named size or px. */
  size?: AvatarSize;
}

/**
 * The lead is the app logo tile. A specialist is a neutral tile with a lucide
 * icon (no hue), and an optional logo corner mark that says "orchestrator".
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
    return <LogoTile className={className} size={size} />;
  }

  const Icon = orchestratorIconMap[icon === "logo" ? "shield" : icon];
  const geometry = avatarGeometry(size);

  return (
    <AvatarTile
      badge={corner ? <LogoMark size={geometry.badgeGlyph} /> : undefined}
      badgeClassName="bg-foreground text-fg-inv"
      className={className}
      size={size}
      tileClassName="bg-surface-3 text-foreground border-border border"
    >
      <Icon size={geometry.icon} strokeWidth={2} />
    </AvatarTile>
  );
}
