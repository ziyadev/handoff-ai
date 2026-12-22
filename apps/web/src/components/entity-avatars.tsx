import { cn } from "cn";
import type { CSSProperties, SyntheticEvent } from "react";
import { RoleTile } from "#/components/agent-roles/role-avatar.tsx";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import type { EntityColor } from "#/lib/mock-data.ts";
import { entityColor, initialsOf } from "#/lib/mock-data.ts";
import { harnessIdFromName } from "#/lib/models.ts";
import { colorFor, stableHash } from "#/lib/person-color.ts";

/** Under this edge initials are noise; the gradient alone tells people apart. */
const INITIALS_FROM = 22;
/** How far the second hue of a person's gradient may drift from the first. */
const HUE_DRIFT = [-58, -42, 42, 58] as const;

/**
 * A person without a photo: a soft two-hue mesh in their colour. The second
 * hue and the light's corner come from the name, so two people who share a
 * colour still differ.
 */
const meshStyle = (color: string, seed: string): CSSProperties => {
  const hash = stableHash(seed);
  const drift = HUE_DRIFT[hash % HUE_DRIFT.length] ?? HUE_DRIFT[0];
  const x = 12 + (Math.floor(hash / 7) % 5) * 9;
  return {
    "--c": color,
    background: [
      `radial-gradient(circle at ${x}% 8%, oklch(from var(--c) 0.93 calc(c * 0.5) calc(h + ${drift})), transparent 62%)`,
      `radial-gradient(circle at ${100 - x}% 100%, oklch(from var(--c) 0.7 calc(c * 0.85) calc(h - ${drift / 2})), transparent 72%)`,
      "oklch(from var(--c) 0.8 calc(c * 0.85) h)",
    ].join(", "),
    color: "oklch(from var(--c) 0.3 calc(c * 0.7) h)",
  } as CSSProperties;
};

/** A photo that fails to load steps aside for the gradient under it. */
const hideBroken = (event: SyntheticEvent<HTMLImageElement>) => {
  event.currentTarget.style.display = "none";
};

export type Presence = "online" | "away" | "dnd" | "offline";

const presenceColor: Record<Presence, string> = {
  online: "bg-green",
  away: "bg-amber",
  dnd: "bg-red",
  offline: "bg-gray",
};

interface UserAvatarProps {
  className?: string;
  /** Entity colour; derived from `userId` when missing. */
  color?: EntityColor;
  /** Profile picture URL; a generated gradient shows when it is missing. */
  image?: string | null;
  name: string;
  presence?: Presence;
  /** Ring colour behind the presence dot (matches the parent surface). */
  ringClassName?: string;
  size?: number;
  userId?: string;
}

export const UserAvatar = ({
  name,
  color,
  image,
  size = 22,
  presence,
  className,
  ringClassName = "ring-background",
  userId,
}: UserAvatarProps) => (
  <span
    aria-hidden="true"
    className={cn(
      "relative grid shrink-0 place-items-center rounded-full leading-none font-semibold tracking-[0.01em] select-none",
      className
    )}
    style={{
      ...meshStyle(entityColor[color ?? colorFor(userId ?? name)], name),
      width: size,
      height: size,
      fontSize: Math.round(size * 0.38),
    }}
  >
    {size >= INITIALS_FROM ? initialsOf(name) : null}
    {image ? (
      // biome-ignore lint/a11y/noNoninteractiveElementInteractions: a load error is not an interaction.
      <img
        alt=""
        className="bg-background absolute inset-0 size-full rounded-full object-cover"
        height={size}
        key={image}
        onError={hideBroken}
        src={image}
        width={size}
      />
    ) : null}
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
  /** Harness display name; its brand icon becomes the corner badge. */
  harness?: string;
  /** Ignored; kept so callers can still pass the harness hue token. */
  hue?: string;
  size?: number;
  status?: AgentStatus;
}

/** An agent known only by its harness: the generic face with the harness badge. */
export const AgentAvatar = ({
  harness,
  size = 18,
  status,
  className,
}: AgentAvatarProps) => (
  <span className={cn("relative inline-grid shrink-0", className)}>
    <RoleTile
      color="slate"
      harnessIcon={harness ? harnessIdFromName(harness) : undefined}
      icon="bot"
      size={size}
    />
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
