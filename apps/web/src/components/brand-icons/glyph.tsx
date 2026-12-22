import { cn } from "cn";
import type { ReactNode } from "react";

// The pieces brand-icon.tsx and its lazy half (more-icon.tsx) both draw with.

export interface BrandGlyph {
  /** Monochrome glyphs inherit currentColor. */
  mono: boolean;
  paths: ReactNode;
  viewBox: string;
}

export const DEFAULT_SIZE = 16;
const FALLBACK_FONT_RATIO = 0.55;

export interface BrandIconBaseProps {
  className?: string;
  /** Accessible name. Omit when the icon is decorative (it is then aria-hidden). */
  label?: string;
  size?: number;
}

const a11y = (label?: string) =>
  label
    ? ({ role: "img", "aria-label": label } as const)
    : ({ "aria-hidden": true } as const);

interface GlyphProps extends BrandIconBaseProps {
  glyph: BrandGlyph;
}

export const Glyph = ({
  glyph,
  size = DEFAULT_SIZE,
  className,
  label,
}: GlyphProps) => (
  // biome-ignore lint/a11y/noSvgWithoutTitle: aria-label or aria-hidden is set through a11y(label)
  <svg
    {...a11y(label)}
    className={cn("shrink-0", className)}
    fill={glyph.mono ? "currentColor" : "none"}
    height={size}
    viewBox={glyph.viewBox}
    width={size}
    xmlns="http://www.w3.org/2000/svg"
  >
    {label ? <title>{label}</title> : null}
    {glyph.paths}
  </svg>
);

interface FallbackProps extends BrandIconBaseProps {
  children?: ReactNode;
  name: string;
}

/** Initial-letter tile for ids without a vendored logo. */
export const Fallback = ({
  name,
  size = DEFAULT_SIZE,
  className,
  label,
  children,
}: FallbackProps) => (
  <span
    {...a11y(label)}
    className={cn(
      "bg-muted text-fg-3 grid shrink-0 place-items-center rounded-sm font-semibold",
      className
    )}
    style={{
      width: size,
      height: size,
      fontSize: Math.round(size * FALLBACK_FONT_RATIO),
    }}
  >
    {children ?? name[0]?.toUpperCase()}
  </span>
);

export const lookup = (
  glyphs: Record<string, BrandGlyph>,
  id: string
): BrandGlyph | undefined =>
  Object.hasOwn(glyphs, id) ? glyphs[id] : undefined;
