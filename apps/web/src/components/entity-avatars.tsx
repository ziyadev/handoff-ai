import { cn } from "cn";
import type { CSSProperties, SyntheticEvent } from "react";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import type { EntityColor } from "#/lib/mock-data.ts";
import { entityColor, initialsOf } from "#/lib/mock-data.ts";
import { harnessIdFromName } from "#/lib/models.ts";
import { stableHash } from "#/lib/person-color.ts";

/** Under this edge there is room for one letter. */
const INITIALS_FROM = 22;

/** A person without a photo: ink, stone, sand or clay, by their name. */
const PERSON_TONES: readonly CSSProperties[] = [
  { background: "#2b2a27", color: "#f6f5f2" },
  { background: "#6b6760", color: "#ffffff" },
  { background: "#dcd7cb", color: "#2b2a27" },
  { background: "#f2cdb9", color: "#4a2210" },
  { background: "#b7ae9c", color: "#1d1c1a" },
  { background: "#8b4a30", color: "#ffffff" },
];

const toneFor = (seed: string): CSSProperties =>
  PERSON_TONES[stableHash(seed) % PERSON_TONES.length] ?? {};

/** A photo that fails to load steps aside for the initials under it. */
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
  /** Ignored; people are told apart by neutral tones, never by a hue. */
  color?: EntityColor;
  /** Profile picture URL; initials show when it is missing. */
  image?: string | null;
  name: string;
  presence?: Presence;
  /** Ring colour behind the presence dot (matches the parent surface). */
  ringClassName?: string;
  size?: number;
  /** Ignored; the name picks the tone. */
  userId?: string;
}

export const UserAvatar = ({
  name,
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
      ...toneFor(name),
      width: size,
      height: size,
      fontSize: Math.round(size * (size >= INITIALS_FROM ? 0.38 : 0.5)),
    }}
  >
    {size >= INITIALS_FROM ? initialsOf(name) : initialsOf(name).slice(0, 1)}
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
