import { cn } from "cn";
import {
  LOGO_BALL_PATH,
  LOGO_INK_PATH,
  LOGO_INK_PATH_SMALL,
  LOGO_SMALL_MAX,
  LOGO_VIEW_BOX,
} from "#/components/brand/logo.tsx";

/**
 * How the mark moves (onboarding.css):
 * - `loop`: the handoff, over and over (the ball arcs into the right post's
 *   notch and back).
 * - `land`: one handoff, and the ball stays in the notch (done).
 * - `breathe`: the ball swells a little, for small marks.
 * - `still`: no motion.
 */
export type OnboardingLogoPlay = "breathe" | "land" | "loop" | "still";

interface OnboardingLogoProps {
  className?: string;
  /** The posts rise and the ball drops in first. */
  intro?: boolean;
  play?: OnboardingLogoPlay;
  /** Width and height in px. */
  size: number;
}

/** The two posts as separate halves, so each can rise on its own. */
const LEFT_HALF = "ob-left-half";
const RIGHT_HALF = "ob-right-half";
/** Where the two posts part, in the mark's units. */
const POSTS_SPLIT_X = 50;

/**
 * The Handoff mark, animated: the same paths as components/brand/logo.tsx
 * (never redrawn), the ink split down the middle so each post can rise and
 * the ball in its own groups so it can travel on a real arc.
 */
export const OnboardingLogo = ({
  className,
  intro = false,
  play = "still",
  size,
}: OnboardingLogoProps) => {
  const ink = size > LOGO_SMALL_MAX ? LOGO_INK_PATH : LOGO_INK_PATH_SMALL;
  const clipId = `${play}-${size}`;
  return (
    <svg
      aria-hidden="true"
      className={cn("ob-logo text-foreground shrink-0", className)}
      data-intro={intro ? "" : undefined}
      data-play={play}
      fill="none"
      focusable="false"
      height={size}
      overflow="visible"
      viewBox={LOGO_VIEW_BOX}
      width={size}
    >
      <defs>
        <clipPath id={`${LEFT_HALF}-${clipId}`}>
          <rect height="100" width={POSTS_SPLIT_X} x="0" y="0" />
        </clipPath>
        <clipPath id={`${RIGHT_HALF}-${clipId}`}>
          <rect height="100" width="50" x={POSTS_SPLIT_X} y="0" />
        </clipPath>
      </defs>
      <circle
        className="ob-glow"
        cx="62.5"
        cy="65.5"
        fill="none"
        r="16"
        stroke="var(--logo-ball)"
        strokeWidth="2"
      />
      <g clipPath={`url(#${LEFT_HALF}-${clipId})`}>
        <path
          className="ob-post"
          d={ink}
          data-side="left"
          fill="currentColor"
        />
      </g>
      <g clipPath={`url(#${RIGHT_HALF}-${clipId})`}>
        <path
          className="ob-post"
          d={ink}
          data-side="right"
          fill="currentColor"
        />
      </g>
      <g className="ob-ball-drop">
        <g className="ob-ball-x">
          <g className="ob-ball-y">
            <path
              className="ob-ball"
              d={LOGO_BALL_PATH}
              fill="var(--logo-ball)"
            />
          </g>
        </g>
      </g>
    </svg>
  );
};
