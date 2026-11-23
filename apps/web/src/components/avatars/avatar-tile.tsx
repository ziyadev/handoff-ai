import { cn } from "cn";
import type { CSSProperties, ReactNode } from "react";

// One avatar family for everything that is not a person: orchestrators and
// agent roles share this tile (DESIGN.md 5.11 "agents are squares"). Same
// shape, same sizes, same corner badge; only the fill and the glyphs differ.
// Every measurement is a whole pixel so tiles and badges stay crisp.

/** Named tile edges in px. Call sites may also pass any px value. */
export const AVATAR_SIZES = { xs: 16, sm: 20, md: 28, lg: 36, xl: 48 } as const;
export type AvatarSize = keyof typeof AVATAR_SIZES | number;

export const avatarPx = (size: AvatarSize): number =>
  typeof size === "number" ? size : AVATAR_SIZES[size];

/** Glyph edge over tile edge: small tiles need a larger glyph to stay legible. */
const ICON_RATIO_SMALL = 0.58;
const ICON_RATIO_LARGE = 0.52;
const LARGE_TILE_FROM = 26;
const ICON_MIN = 10;
const BADGE_RATIO = 0.38;
const BADGE_GLYPH_RATIO = 0.72;
const BADGE_OVERHANG_RATIO = 0.4;
const BADGE_MIN = 10;
/** Below this edge a badge would be a smudge, so the tile stands alone. */
const BADGE_MIN_TILE = 20;
const WIDE_RING_FROM = 32;

/** Nearest even px, so a glyph centres on whole pixels in an even tile. */
const toEven = (value: number): number => Math.round(value / 2) * 2;

export interface AvatarGeometry {
  /** Corner badge edge. */
  badge: number;
  /** Glyph edge inside the badge. */
  badgeGlyph: number;
  /** Whether a tile this size carries a badge at all. */
  hasBadge: boolean;
  /** Glyph edge inside the tile. */
  icon: number;
  /** How far the badge hangs outside the tile's bottom-right corner. */
  overhang: number;
  /** Width of the surface-coloured ring that cuts the badge out. */
  ring: number;
}

/** Icon, badge and ring measurements for a tile edge, all in whole px. */
export const avatarGeometry = (size: number): AvatarGeometry => {
  const badge = Math.max(BADGE_MIN, Math.round(size * BADGE_RATIO));
  const ratio = size >= LARGE_TILE_FROM ? ICON_RATIO_LARGE : ICON_RATIO_SMALL;
  const icon = Math.max(ICON_MIN, toEven(size * ratio));
  return {
    badge,
    badgeGlyph: Math.round(badge * BADGE_GLYPH_RATIO),
    hasBadge: size >= BADGE_MIN_TILE,
    icon,
    overhang: Math.round(badge * BADGE_OVERHANG_RATIO),
    ring: size >= WIDE_RING_FROM ? 2 : 1.5,
  };
};

interface AvatarTileProps {
  /**
   * Corner badge content, sized with `avatarGeometry(size).badgeGlyph`.
   * Hidden on tiles smaller than 20px.
   */
  badge?: ReactNode;
  badgeClassName?: string;
  /** The tile's glyph, sized with `avatarGeometry(size).icon`. */
  children: ReactNode;
  /** Applies to the outer box (rings, margins); it follows the tile's corners. */
  className?: string;
  /** Tile edge in px (`avatarPx` resolves a named size). */
  size: number;
  /** Fill, text colour and border of the tile. */
  tileClassName?: string;
  tileStyle?: CSSProperties;
}

/**
 * A rounded-square tile (28% corners, the brand geometry) with an optional
 * badge on its bottom-right corner. The badge is a hairlined chip ringed in
 * the colour of the surface behind it (`--pip-ring`, defaults to the
 * background), so it reads as cut out of the tile on any fill.
 */
export const AvatarTile = ({
  badge,
  badgeClassName,
  children,
  className,
  size,
  tileClassName,
  tileStyle,
}: AvatarTileProps) => {
  const geometry = avatarGeometry(size);
  return (
    <span
      aria-hidden="true"
      className={cn("relative inline-grid shrink-0 rounded-[28%]", className)}
      style={{ height: size, width: size }}
    >
      <span
        className={cn(
          "grid size-full place-items-center rounded-[28%]",
          tileClassName
        )}
        style={tileStyle}
      >
        {children}
      </span>
      {badge && geometry.hasBadge ? (
        <span
          className={cn(
            "absolute grid place-items-center rounded-[30%] transition-[box-shadow]",
            badgeClassName
          )}
          data-avatar-badge=""
          style={{
            bottom: -geometry.overhang,
            boxShadow: `0 0 0 ${geometry.ring}px var(--pip-ring, var(--background)), inset 0 0 0 1px var(--border)`,
            height: geometry.badge,
            right: -geometry.overhang,
            width: geometry.badge,
          }}
        >
          {badge}
        </span>
      ) : null}
    </span>
  );
};
