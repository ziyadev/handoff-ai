import { BotIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { CSSProperties } from "react";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { EntityColor } from "#/lib/mock-data.ts";
import { entityColor, initialsOf } from "#/lib/mock-data.ts";
import { harnessIdFromName } from "#/lib/models.ts";

// DESIGN.md 5.11 tint recipe: bg = colour @17% over background, text = colour
// @55% toward foreground. `--c` carries the entity colour.
const tintStyle = (color: string): CSSProperties =>
  ({
    "--c": color,
    background: "color-mix(in srgb, var(--c) 17%, var(--background))",
    color: "color-mix(in srgb, var(--c) 55%, var(--foreground))",
  }) as CSSProperties;

export type Presence = "online" | "away" | "dnd" | "offline";

const presenceColor: Record<Presence, string> = {
  online: "bg-green",
  away: "bg-amber",
  dnd: "bg-red",
  offline: "bg-gray",
};

interface UserAvatarProps {
  className?: string;
  color?: EntityColor;
  /** Profile picture URL; the initials of `name` show when it is missing. */
  image?: string | null;
  name: string;
  presence?: Presence;
  /** Ring colour behind the presence dot (matches the parent surface). */
  ringClassName?: string;
  size?: number;
}

export const UserAvatar = ({
  name,
  color = "indigo",
  image,
  size = 22,
  presence,
  className,
  ringClassName = "ring-background",
}: UserAvatarProps) => (
  <span
    aria-hidden="true"
    className={cn(
      "relative grid shrink-0 place-items-center rounded-full leading-none font-semibold tracking-[0.01em] select-none",
      className
    )}
    style={{
      ...tintStyle(entityColor[color]),
      width: size,
      height: size,
      fontSize: Math.round(size * 0.4),
    }}
  >
    {image ? (
      <img
        alt=""
        className="size-full rounded-full object-cover"
        height={size}
        src={image}
        width={size}
      />
    ) : (
      initialsOf(name)
    )}
    {presence ? (
      <span
        className={cn(
          "absolute right-0 bottom-0 rounded-full ring-2",
          presenceColor[presence],
          ringClassName
        )}
        style={{ width: size * 0.3, height: size * 0.3 }}
      />
    ) : null}
  </span>
);

export type AgentStatus = "running" | "idle" | "error" | "offline";

const agentDot: Record<AgentStatus, string> = {
  running: "bg-st-progress animate-pulse",
  idle: "bg-green",
  error: "bg-red",
  offline: "bg-gray",
};

interface AgentAvatarProps {
  className?: string;
  /** Harness display name; shows its brand icon instead of the Bot glyph. */
  harness?: string;
  /** Ignored: agents render as neutral tiles so the harness brand mark carries identity. */
  hue?: string;
  size?: number;
  status?: AgentStatus;
}

// Neutral icon tile (same recipe as HarnessTile) holding the harness brand mark.
export const AgentAvatar = ({
  harness,
  size = 18,
  status,
  className,
}: AgentAvatarProps) => (
  <span
    aria-hidden="true"
    className={cn(
      "bg-surface-2 text-foreground relative grid shrink-0 place-items-center rounded-md border",
      className
    )}
    style={{ width: size, height: size }}
  >
    {harness ? (
      <HarnessIcon
        harness={harnessIdFromName(harness)}
        size={Math.round(size * 0.66)}
      />
    ) : (
      <Icon
        icon={BotIcon}
        style={{ width: size * 0.66, height: size * 0.66 }}
      />
    )}
    {status ? (
      <span
        className={cn(
          "ring-sidebar absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2",
          agentDot[status]
        )}
      />
    ) : null}
  </span>
);

interface EntityTileProps {
  className?: string;
  color: EntityColor;
  label: string;
  size?: number;
}

// DESIGN.md 5.5 project/team tile: 18px tinted square with an initial.
export const EntityTile = ({
  color,
  label,
  size = 18,
  className,
}: EntityTileProps) => (
  <span
    aria-hidden="true"
    className={cn(
      "rounded-pill grid shrink-0 place-items-center leading-none font-semibold",
      className
    )}
    style={
      {
        "--c": entityColor[color],
        background: "color-mix(in srgb, var(--c) 16%, transparent)",
        color: "color-mix(in srgb, var(--c) var(--pc-mix), var(--foreground))",
        width: size,
        height: size,
        fontSize: Math.round(size * 0.55),
      } as CSSProperties
    }
  >
    {label[0]?.toUpperCase()}
  </span>
);

interface WorkspaceTileProps {
  className?: string;
  color: EntityColor;
  name: string;
  size?: number;
}

// DESIGN.md section 6: coloured tile with a white initial (solid fill allowed here).
export const WorkspaceTile = ({
  color,
  name,
  size = 22,
  className,
}: WorkspaceTileProps) => (
  <span
    aria-hidden="true"
    className={cn(
      "grid shrink-0 place-items-center rounded-md leading-none font-semibold text-white",
      className
    )}
    style={{
      background: entityColor[color],
      width: size,
      height: size,
      fontSize: Math.round(size * 0.5),
    }}
  >
    {name[0]?.toUpperCase()}
  </span>
);

interface HarnessPillProps {
  /** Unused; kept so callers can still pass the harness hue token. */
  hue?: string;
  name: string;
}

// DESIGN.md 5.9 label pill: neutral pill + 12px brand icon.
export const HarnessPill = ({ name }: HarnessPillProps) => (
  <span className="bg-background text-fg-2 rounded-pill inline-flex h-5 items-center gap-[5px] border pr-[7px] pl-1.5 text-xs whitespace-nowrap">
    <HarnessIcon harness={harnessIdFromName(name)} size={12} />
    {name}
  </span>
);
