import { cn } from "cn";
import type { ReactNode } from "react";

// Sizes and the corner badge shared by every agent avatar. The face itself is
// `BotFace`. Every measurement is a whole pixel so badges stay crisp.

/** Named avatar edges in px. Call sites may also pass any px value. */
export const AVATAR_SIZES = { xs: 16, sm: 20, md: 28, lg: 36, xl: 48 } as const;
export type AvatarSize = keyof typeof AVATAR_SIZES | number;

export const avatarPx = (size: AvatarSize): number =>
  typeof size === "number" ? size : AVATAR_SIZES[size];

const BADGE_RATIO = 0.38;
const BADGE_GLYPH_RATIO = 0.72;
const BADGE_OVERHANG_RATIO = 0.3;
const BADGE_MIN = 10;
/** Below this edge a badge would be a smudge, so the face stands alone. */
const BADGE_MIN_AVATAR = 20;
const WIDE_RING_FROM = 32;

export interface AvatarGeometry {
  /** Corner badge edge. */
  badge: number;
  /** Glyph edge inside the badge. */
  badgeGlyph: number;
  /** Whether an avatar this size carries a badge at all. */
  hasBadge: boolean;
  /** How far the badge hangs outside the bottom-right corner. */
  overhang: number;
  /** Width of the surface-coloured ring that cuts the badge out. */
  ring: number;
}

/** Badge and ring measurements for an avatar edge, all in whole px. */
export const avatarGeometry = (size: number): AvatarGeometry => {
  const badge = Math.max(BADGE_MIN, Math.round(size * BADGE_RATIO));
  return {
    badge,
    badgeGlyph: Math.round(badge * BADGE_GLYPH_RATIO),
    hasBadge: size >= BADGE_MIN_AVATAR,
    overhang: Math.round(badge * BADGE_OVERHANG_RATIO),
    ring: size >= WIDE_RING_FROM ? 2 : 1.5,
  };
};

interface AvatarBadgeFrameProps {
  /** Corner badge content, sized with `avatarGeometry(size).badgeGlyph`. */
  badge?: ReactNode;
  badgeClassName?: string;
  /** The face. */
  children: ReactNode;
  className?: string;
  /** Avatar edge in px. */
  size: number;
}

/**
 * A face with an optional badge on its bottom-right corner (hidden under
 * 20px). The badge is a hairlined chip ringed in the colour of the surface
 * behind it (`--pip-ring`, defaults to the background), so it reads as cut
 * out on any fill.
 */
export const AvatarBadgeFrame = ({
  badge,
  badgeClassName,
  children,
  className,
  size,
}: AvatarBadgeFrameProps) => {
  const geometry = avatarGeometry(size);
  return (
    <span
      aria-hidden="true"
      className={cn("relative inline-grid shrink-0", className)}
      // Faces have their own silhouette ring (`--face-ring`), never a box one.
      style={{ boxShadow: "none", height: size, width: size }}
    >
      {children}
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
