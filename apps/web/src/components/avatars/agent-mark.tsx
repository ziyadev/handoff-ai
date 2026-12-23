import { toPath } from "@handoff/backend/convex/marks/geometry";
import type { V } from "@handoff/backend/convex/marks/motion";
import { plan } from "@handoff/backend/convex/marks/motion";
import type {
  MarkSpec,
  Part,
  State,
} from "@handoff/backend/convex/marks/types";
import { cn } from "cn";
import type { CSSProperties } from "react";
import { useEffect, useId, useRef, useState } from "react";
import type { Drawing } from "#/components/avatars/mark-drawing.ts";
import {
  drawingFor,
  EPSILON,
  halfPlaneOf,
  MARK_INK,
  originOf,
  paintOf,
  slideOf,
  transformOf,
} from "#/components/avatars/mark-drawing.ts";
import { MarkPlayer } from "#/components/avatars/mark-player.ts";

export type MarkState = State;

const NOT_ID = /[^a-zA-Z0-9_-]/gu;
/** States with a loop: these need the player from the start. */
const LOOPING: ReadonlySet<State> = new Set([
  "thinking",
  "working",
  "question",
  "waiting",
  "error",
]);

const WorkPiece = ({
  clipId,
  drawing,
  part,
  value,
}: {
  clipId: string;
  drawing: Drawing;
  part: Part;
  value: V;
}) => {
  const path = toPath(part.shape);
  const isBroken = value.crack > EPSILON;
  const style: CSSProperties = paintOf(
    drawing,
    clipId,
    value.hollow,
    value.hollow > EPSILON
  );
  return (
    <>
      <clipPath id={clipId}>
        <path d={path} />
      </clipPath>
      <g data-whole="" style={{ display: isBroken ? "none" : "inline" }}>
        <path d={path} data-piece="" style={style} />
      </g>
      <g data-split="" style={{ display: isBroken ? "inline" : "none" }}>
        {([1, -1] as const).map((side) => (
          <g
            data-half=""
            key={side}
            style={{ transform: slideOf(drawing, value.crack, side) }}
          >
            <clipPath id={`${clipId}${side}`}>
              <path d={halfPlaneOf(part, side)} />
            </clipPath>
            <g clipPath={`url(#${clipId}${side})`}>
              <path d={path} data-piece="" style={style} />
            </g>
          </g>
        ))}
      </g>
    </>
  );
};

interface MarkProps {
  className?: string;
  /** Read out loud; without it the mark is decoration beside a name. */
  label?: string;
  /** Drawing size in px. */
  size?: number;
  spec: MarkSpec;
  state?: MarkState;
}

/**
 * One mark at one size. React draws the first frame only; from then on a
 * player moves the parts, so nothing here re-renders while it animates.
 */
const MarkSvg = ({
  className,
  label,
  size = 24,
  spec,
  state = "idle",
}: MarkProps) => {
  const clipId = `mark${useId().replace(NOT_ID, "")}`;
  const svg = useRef<SVGSVGElement>(null);
  const player = useRef<MarkPlayer | null>(null);
  const [first] = useState(state);
  const drawing = drawingFor(spec, size);
  const values = plan(drawing.spec, null, first, 0, {
    scale: drawing.k,
  }).tracks.map((track) => track.to);

  useEffect(
    () => () => {
      player.current?.destroy();
      player.current = null;
    },
    []
  );
  useEffect(() => {
    if (!svg.current) {
      return;
    }
    if (!player.current && (state !== first || LOOPING.has(state))) {
      player.current = new MarkPlayer(svg.current, spec, {
        clipId,
        size,
        state: first,
      });
    }
    player.current?.setState(state);
  }, [clipId, first, size, spec, state]);

  const parts = drawing.spec.parts.map((part, index) => {
    const value = values[index + 1] as V;
    return (
      <g
        data-part=""
        // biome-ignore lint/suspicious/noArrayIndexKey: a spec's parts never reorder
        key={index}
        style={{
          opacity: value.op,
          transform: transformOf(value, originOf(drawing, index + 1)),
        }}
      >
        {part.work ? (
          <WorkPiece
            clipId={clipId}
            drawing={drawing}
            part={part}
            value={value}
          />
        ) : (
          <path d={toPath(part.shape)} fill={MARK_INK} />
        )}
      </g>
    );
  });
  return (
    <svg
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className={cn("block shrink-0 overflow-visible", className)}
      data-mark-id={spec.id}
      data-mark-state={state}
      height={size}
      ref={svg}
      role={label ? "img" : undefined}
      viewBox={`0 0 ${drawing.grid} ${drawing.grid}`}
      width={size}
    >
      <g
        data-mark=""
        style={{ transform: transformOf(values[0] as V, drawing.middle) }}
      >
        {spec.mirror ? (
          <g transform={`matrix(-1 0 0 1 ${drawing.grid} 0)`}>{parts}</g>
        ) : (
          parts
        )}
      </g>
    </svg>
  );
};

/**
 * An agent's mark: a small two-colour machine that shows what its agent is
 * doing. Changing `state` moves it there from wherever it is.
 */
export const AgentMark = (props: MarkProps) => (
  <MarkSvg
    {...props}
    key={`${props.spec.id}:${props.size ?? 24}:${JSON.stringify(props.spec.parts)}`}
  />
);
