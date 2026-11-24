import { cn } from "cn";
import type { ComponentProps } from "react";
import { useId } from "react";
import type { AvatarSize } from "#/components/avatars/avatar-tile.tsx";
import { avatarPx } from "#/components/avatars/avatar-tile.tsx";

/**
 * The lead orchestrator's emblem: an orbit core. A lit pearl sphere with a
 * ring that passes behind and in front of it, and one satellite riding the
 * ring: the coordinator everything else revolves around. It is a solid,
 * dimensional object (gradients, a clipped ring shadow, one light source from
 * the top-left), not a stroke glyph, and it is not the app logo.
 *
 * Every colour derives from `--brand`, so it follows light, dark and the theme
 * presets. Lightness is fixed per stop (relative `oklch(from …)`), so the
 * emblem keeps its volume whether the theme's brand is dark or light.
 * Drawn on a 64-unit grid; under 24px it drops the satellite and thickens.
 */

const GRID = 64;
const CENTER = GRID / 2;
/** Below this edge the emblem switches to its simplified, bolder variant. */
const SMALL_BELOW = 24;
const RING_TILT = -22;
/** Where the satellite sits on the front of the ring, in radians. */
const SATELLITE_ANGLE = 0.62;
const TILE_RADIUS = 18;
const CHROMA_BOOST = 1.35;
const CHROMA_CAP = 0.2;

/** A brand-hued colour at a fixed lightness; `chroma` scales its saturation. */
const tone = (lightness: number, chroma = 1): string =>
  `oklch(from var(--brand) ${lightness} min(calc(c * ${CHROMA_BOOST * chroma}), ${CHROMA_CAP * chroma}) h)`;

interface StopProps {
  color: string;
  offset: number;
  opacity?: number;
}

const Stop = ({ color, offset, opacity }: StopProps) => (
  <stop offset={offset} style={{ stopColor: color, stopOpacity: opacity }} />
);

interface Geometry {
  /** Core radius. */
  core: number;
  /** Vertical centre of the core. */
  cy: number;
  /** Ring radii and stroke width. */
  ringRx: number;
  ringRy: number;
  ringWidth: number;
  /** How far the ring's shadow drops onto the core. */
  shadowDrop: number;
}

const BARE_SMALL: Geometry = {
  core: 15,
  cy: 32,
  ringRx: 29,
  ringRy: 10.5,
  ringWidth: 6.5,
  shadowDrop: 2.6,
};
const BARE_LARGE: Geometry = {
  ...BARE_SMALL,
  core: 14,
  ringWidth: 5,
  shadowDrop: 2.4,
};
const TILE_SMALL: Geometry = {
  core: 13.5,
  cy: 33,
  ringRx: 25,
  ringRy: 9.5,
  ringWidth: 5.5,
  shadowDrop: 2.6,
};
const TILE_LARGE: Geometry = {
  core: 12.5,
  cy: 33,
  ringRx: 24.5,
  ringRy: 9,
  ringWidth: 4.2,
  shadowDrop: 2.4,
};

const geometryFor = (onTile: boolean, small: boolean): Geometry => {
  if (onTile) {
    return small ? TILE_SMALL : TILE_LARGE;
  }
  return small ? BARE_SMALL : BARE_LARGE;
};

const SATELLITE_RADIUS = 5.8;
const BACK_RING_WIDTH = 0.85;

interface EmblemProps {
  /** Unique prefix for gradient and clip ids. */
  id: string;
  /** On the enamel tile the object is pearl white; bare, it is brand-coloured. */
  onTile: boolean;
  /** Rendered edge in px; picks the simplified variant and the rim width. */
  size: number;
}

/** The enamel tile behind the avatar: gradient, top sheen, lit rim, cast shadow. */
const EnamelTile = ({
  id,
  size,
  geometry,
}: {
  geometry: Geometry;
  id: string;
  size: number;
}) => {
  const rim = Math.max(1.2, GRID / size);
  return (
    <>
      <rect fill={`url(#${id}t)`} height={GRID} rx={TILE_RADIUS} width={GRID} />
      <rect fill={`url(#${id}s)`} height={GRID} rx={TILE_RADIUS} width={GRID} />
      <rect
        fill="none"
        height={GRID - rim}
        rx={TILE_RADIUS - rim / 2}
        stroke={`url(#${id}r)`}
        strokeWidth={rim}
        width={GRID - rim}
        x={rim / 2}
        y={rim / 2}
      />
      <ellipse
        cx={CENTER}
        cy={geometry.cy + geometry.core * 0.75}
        fill={`url(#${id}sh)`}
        rx={geometry.core * 1.5}
        ry={geometry.core * 0.95}
      />
    </>
  );
};

const EmblemDefs = ({
  id,
  onTile,
  geometry,
}: {
  geometry: Geometry;
  id: string;
  onTile: boolean;
}) => (
  <defs>
    <linearGradient id={`${id}t`} x1="0" x2="0" y1="0" y2="1">
      <Stop color={tone(0.66)} offset={0} />
      <Stop color={tone(0.4)} offset={1} />
    </linearGradient>
    <radialGradient cx=".5" cy="0" id={`${id}s`} r=".75">
      <Stop color="white" offset={0} opacity={0.45} />
      <Stop color="white" offset={1} opacity={0} />
    </radialGradient>
    <linearGradient id={`${id}r`} x1="0" x2="0" y1="0" y2="1">
      <Stop color="white" offset={0} opacity={0.65} />
      <Stop color="white" offset={0.45} opacity={0} />
      <Stop color="black" offset={0.6} opacity={0} />
      <Stop color="black" offset={1} opacity={0.3} />
    </linearGradient>
    {onTile ? (
      <radialGradient cx=".34" cy=".26" id={`${id}p`} r=".9">
        <Stop color="white" offset={0} />
        <Stop color="white" offset={0.38} />
        <Stop color={tone(0.86, 0.5)} offset={0.8} />
        <Stop color={tone(0.7, 0.8)} offset={1} />
      </radialGradient>
    ) : (
      <radialGradient cx=".34" cy=".26" id={`${id}p`} r=".9">
        <Stop color={tone(0.92, 0.45)} offset={0} />
        <Stop color={tone(0.68)} offset={0.4} />
        <Stop color={tone(0.36)} offset={1} />
      </radialGradient>
    )}
    <linearGradient id={`${id}rg`} x1="0" x2="1" y1="0" y2="0">
      <Stop color={tone(0.42)} offset={0} />
      <Stop color={tone(0.6)} offset={0.5} />
      <Stop color={tone(0.74, 0.8)} offset={1} />
    </linearGradient>
    <radialGradient cx=".5" cy=".5" id={`${id}sh`} r=".5">
      <Stop color="black" offset={0} opacity={0.42} />
      <Stop color="black" offset={0.6} opacity={0.2} />
      <Stop color="black" offset={1} opacity={0} />
    </radialGradient>
    <clipPath id={`${id}c`}>
      <circle cx={CENTER} cy={geometry.cy} r={geometry.core} />
    </clipPath>
  </defs>
);

/** Defs plus the layered object, back to front. */
const Emblem = ({ id, onTile, size }: EmblemProps) => {
  const small = size < SMALL_BELOW;
  const geometry = geometryFor(onTile, small);
  const { cy, core, ringRx, ringRy, ringWidth, shadowDrop } = geometry;
  const left = CENTER - ringRx;
  const right = CENTER + ringRx;
  const front = `M${left} ${cy}A${ringRx} ${ringRy} 0 0 0 ${right} ${cy}`;
  const back = `M${left} ${cy}A${ringRx} ${ringRy} 0 0 1 ${right} ${cy}`;
  const tilt = `rotate(${RING_TILT} ${CENTER} ${cy})`;
  const ring = onTile ? "white" : `url(#${id}rg)`;
  const satelliteX = CENTER + ringRx * Math.cos(SATELLITE_ANGLE);
  const satelliteY = cy + ringRy * Math.sin(SATELLITE_ANGLE);

  return (
    <>
      <EmblemDefs geometry={geometry} id={id} onTile={onTile} />
      {onTile ? <EnamelTile geometry={geometry} id={id} size={size} /> : null}
      <path
        d={back}
        fill="none"
        stroke={ring}
        strokeLinecap="round"
        strokeOpacity={0.48}
        strokeWidth={ringWidth * BACK_RING_WIDTH}
        transform={tilt}
      />
      <circle cx={CENTER} cy={cy} fill={`url(#${id}p)`} r={core} />
      <g clipPath={`url(#${id}c)`}>
        <path
          d={front}
          fill="none"
          stroke={tone(0.3)}
          strokeOpacity={0.5}
          strokeWidth={ringWidth}
          transform={`${tilt} translate(0 ${shadowDrop})`}
        />
      </g>
      <path
        d={front}
        fill="none"
        stroke={ring}
        strokeLinecap="round"
        strokeWidth={ringWidth}
        transform={tilt}
      />
      {small ? null : (
        <g transform={tilt}>
          <circle
            cx={satelliteX}
            cy={satelliteY + 1.6}
            fill="black"
            fillOpacity={0.22}
            r={SATELLITE_RADIUS + 0.8}
          />
          <circle
            cx={satelliteX}
            cy={satelliteY}
            fill={`url(#${id}p)`}
            r={SATELLITE_RADIUS}
          />
        </g>
      )}
    </>
  );
};

/** `useId` output made safe for `url(#…)` references. */
const useSvgId = (): string => `lead${useId().replaceAll(":", "")}`;

interface LeadMarkProps extends Omit<ComponentProps<"svg">, "children"> {
  /** Rendered width and height in px. Defaults to 16. */
  size?: number;
}

/** The bare emblem (no tile), for icon slots such as nav rows and menus. */
export function LeadMark({ className, size = 16, ...props }: LeadMarkProps) {
  const id = useSvgId();
  return (
    <svg
      aria-hidden="true"
      className={cn("shrink-0", className)}
      focusable="false"
      height={size}
      viewBox={`0 0 ${GRID} ${GRID}`}
      width={size}
      {...props}
    >
      <Emblem id={id} onTile={false} size={size} />
    </svg>
  );
}

interface LeadAvatarProps {
  className?: string;
  /** Tile edge: a named size or px. Defaults to 22. */
  size?: AvatarSize;
}

/**
 * The lead's avatar: the emblem on a brand enamel tile with the same 28%
 * corners as every other agent tile. Specialists stay flat and neutral, so
 * the lead is the one dimensional, coloured tile on a page.
 */
export function LeadAvatar({
  className,
  size: sizeProp = 22,
}: LeadAvatarProps) {
  const size = avatarPx(sizeProp);
  const id = useSvgId();
  return (
    <span
      aria-hidden="true"
      className={cn("relative inline-grid shrink-0 rounded-[28%]", className)}
      style={{ height: size, width: size }}
    >
      <svg
        aria-hidden="true"
        className="block"
        focusable="false"
        height={size}
        viewBox={`0 0 ${GRID} ${GRID}`}
        width={size}
      >
        <Emblem id={id} onTile size={size} />
      </svg>
    </span>
  );
}
