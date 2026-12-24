import { cn } from "cn";
import type { ReactNode } from "react";

// DESIGN.md 9 product frame: a sunken bezel around the app surface. The
// frame is a <figure> whose only accessible content is its sr-only caption;
// the drawing itself is inert and hidden, so nothing inside takes focus.

/** The bezel and the app surface, for frames drawn inside a larger mock. */
export const FRAME_OUTER = "bg-sunken rounded-2xl border p-1.5";
export const FRAME_INNER =
  "bg-background relative overflow-hidden rounded-xl border";

/** Small group label inside a drawing. */
export const EYEBROW =
  "text-2xs text-fg-3 font-semibold uppercase tracking-[0.06em]";

interface MockFrameProps {
  children: ReactNode;
  className?: string;
  /** The one floating frame on the page (hero) gets `shadow-pop`. */
  elevated?: boolean;
  /** DESIGN.md 9 bottom fade-out (a mask, not a colour gradient). */
  fade?: boolean;
  id?: string;
  /** Classes for the inner app surface (height, padding). */
  innerClassName?: string;
  /** What the drawing shows, for screen readers. */
  label: string;
}

export const MockFrame = ({
  children,
  className,
  elevated = false,
  fade = false,
  id,
  innerClassName,
  label,
}: MockFrameProps) => (
  <figure
    className={cn(
      "site-app",
      FRAME_OUTER,
      "m-0",
      elevated && "shadow-pop",
      fade && "[mask-image:linear-gradient(to_bottom,#000_82%,transparent)]",
      className
    )}
    id={id}
  >
    <figcaption className="sr-only">{label}</figcaption>
    <div
      aria-hidden="true"
      className={cn(FRAME_INNER, "select-none", innerClassName)}
      inert
    >
      {children}
    </div>
  </figure>
);
