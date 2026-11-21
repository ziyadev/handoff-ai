import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  DatabaseIcon,
  FlaskConicalIcon,
  RadarIcon,
  RocketIcon,
  ShieldCheckIcon,
  WrenchIcon,
} from "lucide-react";
import { LogoMark, LogoTile } from "#/components/brand/logo.tsx";
import { LEAD_ID, orchestratorById } from "#/lib/mock-orchestrators.ts";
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

const ICON_RATIO = 0.58;
const CORNER_RATIO = 0.4;
const CORNER_MIN_SIZE = 22;

interface OrchestratorAvatarProps {
  className?: string;
  /** Show the tiny logo mark that tags a specialist as an orchestrator. */
  corner?: boolean;
  icon?: OrchestratorIcon;
  isLead?: boolean;
  /**
   * Mock orchestrator id (threads, sessions and signals still read
   * `mock-orchestrators.ts`). Ignored when `icon` or `isLead` is given.
   */
  orchestratorId?: string;
  /** Tile edge in px. */
  size?: number;
}

const resolveLook = ({
  icon,
  isLead,
  orchestratorId,
}: Pick<OrchestratorAvatarProps, "icon" | "isLead" | "orchestratorId">) => {
  if (icon !== undefined || isLead !== undefined) {
    return { icon: icon ?? "shield", isLead: isLead === true };
  }
  if (orchestratorId === undefined) {
    return { icon: "shield" as const, isLead: false };
  }
  return {
    icon: orchestratorById(orchestratorId)?.icon ?? "shield",
    isLead: orchestratorId === LEAD_ID,
  };
};

/**
 * The lead is the app logo tile. A specialist is a neutral tile with a lucide
 * icon (no hue), and an optional logo corner mark that says "orchestrator".
 */
export function OrchestratorAvatar({
  className,
  corner = false,
  icon: iconProp,
  isLead: isLeadProp,
  orchestratorId,
  size = 22,
}: OrchestratorAvatarProps) {
  const { icon, isLead } = resolveLook({
    icon: iconProp,
    isLead: isLeadProp,
    orchestratorId,
  });
  if (isLead) {
    return <LogoTile className={className} size={size} />;
  }

  const Icon = orchestratorIconMap[icon === "logo" ? "shield" : icon];
  const cornerSize = Math.round(size * CORNER_RATIO);
  const showCorner = corner && size >= CORNER_MIN_SIZE;

  return (
    <span
      aria-hidden="true"
      className={cn("relative inline-grid shrink-0", className)}
      style={{ height: size, width: size }}
    >
      <span className="bg-surface-3 text-foreground border-border grid size-full place-items-center rounded-[28%] border">
        <Icon size={Math.round(size * ICON_RATIO)} strokeWidth={2} />
      </span>
      {showCorner ? (
        <span
          className="bg-foreground text-fg-inv ring-background absolute -right-[12%] -bottom-[12%] grid place-items-center rounded-[28%] ring-2"
          style={{ height: cornerSize, width: cornerSize }}
        >
          <LogoMark size={Math.round(cornerSize * 0.72)} />
        </span>
      ) : null}
    </span>
  );
}
