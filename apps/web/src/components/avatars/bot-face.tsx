import { cn } from "cn";
import type { CSSProperties } from "react";
import { useId } from "react";
import type { FaceId } from "#/components/avatars/bot-shapes.ts";
import { faceArt, LEAD_ART } from "#/components/avatars/bot-shapes.ts";

/**
 * The one face every agent wears: the lead, specialists, roles and workers.
 * A lit silhouette and two eyes; the state is told by the eyes and by motion
 * (bot-face rules in styles.css). Body and eyes are separate `<svg>` boxes so
 * every animation is a compositor-only transform or opacity, with no timers
 * and no React work per frame.
 */

export type BotState =
  | "idle"
  | "thinking"
  | "working"
  | "needs-you"
  | "done"
  | "error"
  | "paused";

const GRID = 400;
/** Below this edge: bolder eyes, no highlight. */
const SMALL_BELOW = 24;
/** From this edge the job mark is legible. */
const MARK_FROM = 32;
/** Resting faces only blink from this edge up; small ones hold still. */
const BLINK_FROM = 28;
/** Silhouette ring that cuts a face out of its neighbours in a stack, in px. */
const RING_PX = 1.5;
/** Faces look slightly ahead, toward the name beside them. */
const LOOK_AHEAD = 206;
const CYCLE_STEPS = 23;

const ACTIVE: ReadonlySet<BotState> = new Set([
  "thinking",
  "working",
  "needs-you",
]);

// Infinite animations only run while the face is on screen: one shared
// observer marks visible faces with `data-live`, which the CSS keys on.
let observer: IntersectionObserver | undefined;
const watchVisibility = (node: HTMLElement | null) => {
  if (!node) {
    return;
  }
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      entry.target.toggleAttribute("data-live", entry.isIntersecting);
    }
  });
  observer.observe(node);
  return () => observer?.unobserve(node);
};

/** A stable step per instance, so faces never blink or bob in unison. */
const phaseOf = (id: string): number => {
  let sum = 0;
  for (const char of id) {
    sum = sum * 7 + (char.codePointAt(0) ?? 0);
  }
  return sum % CYCLE_STEPS;
};

interface EyesProps {
  small: boolean;
  state: BotState;
  x: number;
  y: number;
}

const Eyes = ({ small, state, x, y }: EyesProps) => {
  const gap = small ? 62 : 56;
  const width = small ? 52 : 40;
  const height = small ? 104 : 96;
  const left = x - gap;
  const right = x + gap;
  if (state === "done" || state === "paused" || state === "error") {
    const half = small ? 32 : 30;
    const bend = { done: -44, error: 0, paused: 36 }[state];
    const lift = y - bend / 4;
    const lid = (at: number) =>
      `M${at - half} ${lift}q${half} ${bend} ${half * 2} 0`;
    return (
      <path
        d={lid(left) + lid(right)}
        fill="none"
        stroke="white"
        strokeLinecap="round"
        strokeWidth={small ? 40 : 28}
      />
    );
  }
  return (
    <>
      {[left, right].map((at) => (
        <rect
          fill="white"
          height={height}
          key={at}
          rx={width / 2}
          width={width}
          x={at - width / 2}
          y={y - height / 2}
        />
      ))}
    </>
  );
};

/** Body colours from one accent: fixed lightness steps, so every hue has the same volume. */
const tone = (lightness: number, chroma: number, hue = 0): string =>
  `oklch(from var(--face) calc(${lightness} + var(--face-lift, 0)) min(calc(c * ${chroma}), 0.21) calc(h + ${hue}))`;

const Stop = ({
  color,
  offset,
  opacity,
}: {
  color: string;
  offset: number;
  opacity?: number;
}) => (
  <stop offset={offset} style={{ stopColor: color, stopOpacity: opacity }} />
);

interface BodyProps {
  id: string;
  size: number;
}

const ringStyle = (size: number) => ({
  stroke: "var(--face-ring, transparent)",
  strokeWidth: (RING_PX * 2 * GRID) / size,
});

const AgentBody = ({ face, id, size }: BodyProps & { face: FaceId }) => {
  const { dots, eyeY, mark, path } = faceArt(face);
  return (
    <>
      <radialGradient cx=".34" cy=".12" id={id} r="1">
        <Stop color={tone(0.76, 1.05)} offset={0} />
        <Stop color={tone(0.61, 1.2)} offset={0.45} />
        <Stop color={tone(0.46, 1.1)} offset={1} />
      </radialGradient>
      <path
        d={path}
        fill={`url(#${id})`}
        paintOrder="stroke"
        style={ringStyle(size)}
      />
      {size >= MARK_FROM && (mark || dots) ? (
        <g
          fill="white"
          opacity={0.72}
          transform={`translate(${LOOK_AHEAD} ${eyeY})`}
        >
          {mark ? (
            <path
              d={mark}
              fill="none"
              stroke="white"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={14}
            />
          ) : null}
          {dots?.map(([cx, cy, r]) => (
            <circle cx={cx} cy={cy} key={cx} r={r} />
          ))}
        </g>
      ) : null}
    </>
  );
};

const LeadBody = ({ id, size }: BodyProps) => (
  <>
    <radialGradient cx=".3" cy=".08" id={id} r="1.05">
      <Stop color={tone(0.78, 1.1, -38)} offset={0} />
      <Stop color={tone(0.58, 1.45)} offset={0.42} />
      <Stop color={tone(0.38, 1.25, 8)} offset={1} />
    </radialGradient>
    <radialGradient cx=".86" cy=".92" id={`${id}g`} r=".62">
      <Stop color={tone(0.72, 1.5, 52)} offset={0} opacity={0.95} />
      <Stop color={tone(0.6, 1.5, 40)} offset={1} opacity={0} />
    </radialGradient>
    <path
      d={LEAD_ART.body}
      strokeLinejoin="round"
      style={{ ...ringStyle(size), fill: "none" }}
    />
    <path
      d={LEAD_ART.body}
      fill={`url(#${id})`}
      stroke={`url(#${id})`}
      strokeLinejoin="round"
      strokeWidth={14}
    />
    <path
      d={LEAD_ART.body}
      fill={`url(#${id}g)`}
      stroke={`url(#${id}g)`}
      strokeLinejoin="round"
      strokeWidth={14}
    />
    <circle
      cx={LEAD_ART.orb.x}
      cy={LEAD_ART.orb.y}
      fill={`url(#${id})`}
      r={LEAD_ART.orb.r}
    />
  </>
);

export interface BotFaceProps {
  /** Accent the body is lit from; any CSS colour. The lead follows the brand. */
  accent?: string;
  /** Extra classes. Set `--face-ring` to cut the face out of a stack. */
  className?: string;
  /** Which face, or the lead's own. */
  face: FaceId | "lead";
  /** Added lightness, for hues that turn muddy at the shared steps. */
  lift?: number;
  /** Edge in px. */
  size: number;
  state?: BotState;
}

export const BotFace = ({
  accent = "var(--brand)",
  className,
  face,
  lift,
  size,
  state = "idle",
}: BotFaceProps) => {
  const reactId = useId();
  const id = `face${reactId.replaceAll(":", "")}`;
  const lead = face === "lead";
  const small = size < SMALL_BELOW;
  const active = ACTIVE.has(state);
  const animated = active || (state === "idle" && size >= BLINK_FROM);
  const eyeY = lead ? LEAD_ART.eyeY : faceArt(face).eyeY;
  const box = {
    focusable: "false",
    viewBox: `0 0 ${GRID} ${GRID}`,
  } as const;
  return (
    <span
      aria-hidden="true"
      className={cn("bot-face", className)}
      data-lead={lead ? "" : undefined}
      data-state={state}
      ref={animated ? watchVisibility : undefined}
      style={
        {
          "--face": accent,
          "--face-lift": lift,
          "--face-phase": animated ? phaseOf(reactId) : undefined,
          boxShadow: "none",
          height: size,
          width: size,
        } as CSSProperties
      }
    >
      {state === "needs-you" ? (
        <svg aria-hidden="true" {...box} className="bot-face-pulse">
          <path
            d={lead ? LEAD_ART.body : faceArt(face).path}
            fill="none"
            stroke="var(--face)"
            strokeWidth={22}
          />
        </svg>
      ) : null}
      <svg aria-hidden="true" {...box} className="bot-face-body">
        {lead ? (
          <LeadBody id={id} size={size} />
        ) : (
          <AgentBody face={face} id={id} size={size} />
        )}
      </svg>
      <svg
        aria-hidden="true"
        {...box}
        className="bot-face-eyes"
        style={{ transformOrigin: `50% ${(eyeY / GRID) * 100}%` }}
      >
        <Eyes
          small={small}
          state={state}
          x={lead ? LEAD_ART.eyeX : LOOK_AHEAD}
          y={eyeY}
        />
      </svg>
    </span>
  );
};
