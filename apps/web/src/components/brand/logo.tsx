import { cn } from "cn";
import type { ComponentProps } from "react";

/**
 * The Handoff brand mark: two hand-painted brush posts, an orange ball resting
 * on the left one and a notch in the right one that will take it. The shapes
 * are exported once from the brush engine (experiments/films/avatars/app,
 * agent `handoff`, idle) with the gap around the ball already cut out, so the
 * mark is transparent there on any surface. Every icon in apps/web/public and
 * the desktop app is generated from these paths
 * (apps/web/scripts/brand-assets). Never redraw them; import them.
 */
export const LOGO_VIEW_BOX = "6 6 88 88";

/** The orange ball. */
export const LOGO_BALL_PATH =
  "M24.2,26.2Q25.8,23.7 28.2,22.1Q30.6,20.5 33.4,20Q36.2,19.4 39.1,20.1Q41.9,20.7 44.3,22.4Q46.7,24 48.4,26.5Q50,28.9 50.7,31.7Q51.5,34.5 51,37.3Q50.5,40.1 48.9,42.5Q47.3,44.8 44.9,46.3Q42.4,47.8 39.6,48.3Q36.7,48.8 33.9,48.2Q31,47.7 28.6,46.2Q26.1,44.7 24.4,42.3Q22.7,39.9 22.1,37.1Q21.5,34.3 22.1,31.4Q22.6,28.6 24.2,26.2Z";

/** The two posts with the slits where the brush lifts: for marks above 32px. */
export const LOGO_INK_PATH =
  "M65.1,87.3Q67.1,81.2 69.8,79.4Q72.6,77.5 74.5,74.8Q76.5,72.1 77.3,68.9Q78.1,65.7 77.4,62.5Q76.7,59.2 74.8,56.5Q72.9,53.7 70,51.8Q67.2,50 66.5,46.8Q65.8,43.7 65.7,40.3Q65.5,37 65.4,33.6Q65.4,30.3 65.3,27Q65.3,23.6 65.2,20.3Q65.2,17 65.1,10.3Q71.5,10.1 74.8,10Q78,9.9 81.2,9.7Q84.4,9.6 90.9,9.3Q91,16 91.1,19.4Q91.2,22.8 91.3,26.1Q91.4,29.5 91.5,32.8Q91.7,36.2 91.8,39.5Q91.9,42.9 92,46.3Q92.2,49.6 92.2,53Q92.2,56.3 92.2,59.7Q92.2,63 92,66.4Q91.9,69.7 91.7,73.1Q91.6,76.4 91.4,79.8Q91.2,83.1 90.8,89.8L84.5,89Q84.6,85.8 84.7,84.1Q84.8,82.5 86,79.4Q84.5,82.7 84.2,84.5Q84,86.3 83.6,90Q78.6,89.2 73.6,88.4Q73.9,83.9 75.1,82Q76.2,80.1 79.1,76.6Q76.2,79.9 74.8,81.6Q73.3,83.3 72.6,87.6L70.7,87.2Q70.7,85.2 70.9,84.2Q71,83.2 71.8,81.3Q70.7,83.4 70.4,84.6Q70.1,85.8 69.9,88.1ZM11.7,91Q11,84.3 10.6,81Q10.2,77.6 9.8,74.2Q9.4,70.9 9,67.5Q8.5,64.2 8.4,60.8Q8.3,57.5 8.2,54.1Q8.2,50.7 8.2,47.4Q8.2,44 8.2,40.6Q8.2,37.3 8.4,33.9Q8.7,30.5 8.9,27.2Q9.1,23.8 9.3,20.4Q9.5,17.1 9.8,10.3Q16.3,10.8 19.6,11Q22.8,11.2 26.1,11.4Q29.3,11.6 35.8,11.9Q35.5,15 35.3,17.3Q34.1,17.4 33,17.6Q29.7,18.3 26.9,20.1Q24,22 22.2,24.9L22.2,24.9Q20.4,27.7 19.7,30.9Q19,34.3 19.8,37.6Q20.5,40.9 22.5,43.7Q24.4,46.4 27.3,48.2Q30.2,49.9 33.4,50.6Q33.6,50.6 33.7,50.6Q33.8,53 33.9,55.3Q34,58.7 34.1,62Q34.2,65.3 34.5,68.7Q34.8,72 35,75.3Q35.2,78.6 35.5,85.3L31,86.4Q30.8,84.8 30.7,84L30.4,81.6Q30.4,83.4 30.4,84.4L30.4,87.2L28.6,87.7Q28.2,84.1 28,82.3Q27.8,80.5 27.4,76.9Q27.5,80.3 27.5,82Q27.6,83.7 27.6,87.2L18.2,89.1Q17.8,86.1 17.6,84.6Q17.4,83 17,79.9Q17.2,83.3 17.3,85Q17.4,86.7 17.5,90Z";

/** The two posts without slits and with a wider gap: for 32px and below. */
export const LOGO_INK_PATH_SMALL =
  "M64.9,90.8Q65.6,84.3 67.6,82.1Q69.6,79.8 72,77.7Q74.4,75.6 75.9,72.8Q77.3,70 77.6,66.8Q77.8,63.6 76.9,60.5Q75.9,57.5 73.8,55Q71.7,52.5 69.1,50.7Q66.5,48.9 66.1,45.7Q65.7,42.5 65.6,39.2Q65.5,36 65.4,32.8Q65.3,29.6 65.3,26.4Q65.3,23.2 65.2,20Q65.2,16.7 65.1,10.3Q71.5,10.1 74.8,10Q78,9.9 81.2,9.7Q84.4,9.6 90.9,9.3Q91,15.6 91,18.8Q91.1,21.9 91.2,25Q91.3,28.2 91.4,31.3Q91.6,34.5 91.7,37.6Q91.9,40.8 92,43.9Q92.1,47 92.2,50.2Q92.2,53.3 92.2,56.5Q92.2,59.6 92.1,62.7Q92.1,65.9 91.9,69Q91.8,72.1 91.6,75.3Q91.4,78.4 91.3,81.5Q91.1,84.7 90.7,90.9Q84.3,90.8 81,90.7Q77.8,90.7 74.6,90.7Q71.4,90.7 64.9,90.8ZM11.7,91Q11,84.3 10.6,81Q10.2,77.6 9.8,74.2Q9.4,70.9 9,67.5Q8.5,64.2 8.4,60.8Q8.3,57.5 8.2,54.1Q8.2,50.7 8.2,47.4Q8.2,44 8.2,40.6Q8.2,37.3 8.4,33.9Q8.7,30.5 8.9,27.2Q9.1,23.8 9.3,20.4Q9.5,17.1 9.8,10.3Q16.3,10.8 19.6,11Q22.8,11.2 26.1,11.4Q29.3,11.6 35.8,11.9Q35.6,14.2 35.4,16.1Q34.1,16.2 32.7,16.4Q29.2,17.1 26.2,19.1Q23.2,21.1 21.2,24.2L21.2,24.2Q19.2,27.2 18.5,30.7Q17.8,34.3 18.6,37.9Q19.4,41.4 21.5,44.4Q23.6,47.3 26.7,49.2Q29.7,51.1 33.2,51.8Q33.5,51.8 33.8,51.9Q33.8,52.8 33.8,53.7Q33.9,56.9 34,60.1Q34.1,63.3 34.3,66.5Q34.6,69.7 34.8,72.9Q35,76.1 35.2,79.3Q35.4,82.5 35.6,88.9Q29.7,89.5 26.7,89.8Q23.7,90.1 20.7,90.3Q17.7,90.6 11.7,91Z";

/** Largest size, in px, that uses the simplified posts. */
export const LOGO_SMALL_MAX = 32;

interface LogoMarkProps extends Omit<ComponentProps<"svg">, "children"> {
  /** Rendered width and height in px. Defaults to 16. */
  size?: number;
}

/** The bare mark: posts in `currentColor`, ball in the brand orange. */
export function LogoMark({ className, size = 16, ...props }: LogoMarkProps) {
  return (
    <svg
      aria-hidden="true"
      className={cn("shrink-0", className)}
      fill="none"
      focusable="false"
      height={size}
      viewBox={LOGO_VIEW_BOX}
      width={size}
      {...props}
    >
      <path
        d={size > LOGO_SMALL_MAX ? LOGO_INK_PATH : LOGO_INK_PATH_SMALL}
        fill="currentColor"
      />
      <path d={LOGO_BALL_PATH} fill="var(--logo-ball)" />
    </svg>
  );
}

interface LogoProps extends ComponentProps<"span"> {
  /** Mark size in px; the wordmark scales with it. Defaults to 22. */
  size?: number;
  /** Hide the "Handoff AI" wordmark (mark only). */
  wordmark?: boolean;
}

/** Brand lockup: the bare mark + "Handoff AI" in Geist semibold (DESIGN.md 11). */
export function Logo({
  className,
  size = 22,
  wordmark = true,
  ...props
}: LogoProps) {
  return (
    <span
      className={cn(
        "text-foreground inline-flex items-center gap-2",
        className
      )}
      {...props}
    >
      <LogoMark size={size} />
      {wordmark ? (
        <span
          className="font-semibold tracking-[-0.01em] whitespace-nowrap"
          style={{ fontSize: Math.round(size * 0.6818 * 10) / 10 }}
        >
          Handoff AI
        </span>
      ) : (
        <span className="sr-only">Handoff AI</span>
      )}
    </span>
  );
}
