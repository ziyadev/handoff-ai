import { cn } from "cn";
import type { ComponentProps } from "react";

/**
 * Handoff AI brand mark: an "H" whose crossbar steps down half-way, so the
 * left strand hands the thread to the right one. 24x24 grid, strokes in
 * currentColor, so it inherits text colour in light and dark mode.
 * Geometry is the single source for every icon in apps/web/public.
 */
export const LOGO_MARK_PATH =
  "M5 3.5v17M19 3.5v17M5 9h5c1.1 0 2 .9 2 2v2c0 1.1.9 2 2 2h5";

interface LogoMarkProps extends Omit<ComponentProps<"svg">, "children"> {
  /** Rendered width and height in px. Defaults to 16. */
  size?: number;
}

export function LogoMark({ className, size = 16, ...props }: LogoMarkProps) {
  return (
    <svg
      aria-hidden="true"
      className={cn("shrink-0", className)}
      fill="none"
      focusable="false"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={3.2}
      viewBox="0 0 24 24"
      width={size}
      {...props}
    >
      <path d={LOGO_MARK_PATH} />
    </svg>
  );
}

interface LogoTileProps extends ComponentProps<"span"> {
  /** Tile edge in px. Defaults to the DESIGN.md workspace tile size (22). */
  size?: number;
}

/** The brand tile from DESIGN.md 6: a `foreground` square, 28% radius, with the mark in `fg-inv`. */
export function LogoTile({
  className,
  size = 22,
  style,
  ...props
}: LogoTileProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-foreground text-fg-inv grid shrink-0 place-items-center rounded-[28%]",
        className
      )}
      style={{ height: size, width: size, ...style }}
      {...props}
    >
      <LogoMark size={Math.round(size * 0.72)} />
    </span>
  );
}

interface LogoProps extends ComponentProps<"span"> {
  /** Tile edge in px; the wordmark scales with it. Defaults to 22. */
  size?: number;
  /** Hide the "Handoff AI" wordmark (tile only). */
  wordmark?: boolean;
}

/** Brand lockup: tile + "Handoff AI" wordmark in Geist semibold (DESIGN.md 9 nav). */
export function Logo({
  className,
  size = 22,
  wordmark = true,
  ...props
}: LogoProps) {
  return (
    <span
      className={cn("inline-flex items-center gap-2", className)}
      {...props}
    >
      <LogoTile size={size} />
      {wordmark ? (
        <span
          className="text-foreground font-semibold tracking-[-0.01em] whitespace-nowrap"
          style={{ fontSize: Math.round(size * 0.6364 * 10) / 10 }}
        >
          Handoff AI
        </span>
      ) : (
        <span className="sr-only">Handoff AI</span>
      )}
    </span>
  );
}
