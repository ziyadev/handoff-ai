import { MARKS } from "@handoff/backend/convex/marks/stored";
import type { MarkSpec, State } from "@handoff/backend/convex/marks/types";
import { cn } from "cn";
import { useEffect, useId, useRef, useState } from "react";
import { MarkPlayer } from "#/components/avatars/mark-player.ts";
import { CAST } from "#/lib/brush/cast.ts";
import { customAgent } from "#/lib/brush/custom.ts";
import { layersOf } from "#/lib/brush/paint.ts";
import { heldPaint } from "#/lib/brush/reel.ts";
import type { Agent } from "#/lib/brush/types.ts";

export type MarkState = State;

/** At this size and below the brush leaves no slits and wider gaps. */
const SMALL_MAX_PX = 32;
/** Room around the 100 box for paint that swings out of it. */
const SHEET = { height: 140, width: 140, x: -20, y: -20 };
const MITER = 2.5;

interface MarkProps {
  className?: string;
  /** Read out loud; without it the mark is decoration beside a name. */
  label?: string;
  /** Drawing size in px. */
  size?: number;
  spec: MarkSpec;
  state?: MarkState;
}

const isLibraryId = (id: string): id is keyof typeof CAST => id in CAST;
/** Library marks by identity: a mark drawn for an agent may share an id. */
const LIBRARY = new Map<MarkSpec, Agent>(
  MARKS.flatMap((mark) =>
    isLibraryId(mark.id) ? [[mark, CAST[mark.id]] as const] : []
  )
);
const agentOf = (spec: MarkSpec): Agent =>
  LIBRARY.get(spec) ?? customAgent(spec);

/**
 * One mark at one size. React paints the first drawing only (on the server
 * too); from then on a player swaps the outlines, so nothing here renders
 * while it moves.
 */
const MarkSvg = ({
  className,
  label,
  size = 24,
  spec,
  state = "idle",
}: MarkProps) => {
  const svg = useRef<SVGSVGElement>(null);
  const player = useRef<MarkPlayer | null>(null);
  const isSmall = size <= SMALL_MAX_PX;
  const agent = agentOf(spec);
  const [first] = useState(() => ({
    layers: layersOf(heldPaint(agent, state, 0, isSmall)),
    state,
  }));
  // The spec's id keeps marks apart that were rendered on their own (og image).
  const id = `${spec.id}${useId()}`;

  useEffect(() => {
    if (!svg.current) {
      return;
    }
    const mine = new MarkPlayer(svg.current, agent, {
      isSmall,
      state: first.state,
    });
    player.current = mine;
    return () => {
      mine.destroy();
      player.current = null;
    };
  }, [agent, first, isSmall]);
  useEffect(() => {
    player.current?.setState(state);
  }, [state]);

  const { layers } = first;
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
      viewBox="0 0 100 100"
      width={size}
    >
      <mask id={`${id}rim`} maskUnits="userSpaceOnUse" {...SHEET}>
        <rect fill="#fff" {...SHEET} />
        <path
          d={layers.rim}
          data-layer="rim"
          stroke="#000"
          strokeMiterlimit={MITER}
          strokeWidth={layers.gap}
        />
      </mask>
      <mask id={`${id}cut`} maskUnits="userSpaceOnUse" {...SHEET}>
        <rect fill="#fff" {...SHEET} />
        <path d={layers.cut} data-layer="cut" />
      </mask>
      <g mask={`url(#${id}cut)`}>
        <g mask={`url(#${id}rim)`}>
          <path d={layers.under} data-layer="under" fill={layers.underFill} />
          <path
            d={layers.underPatch}
            data-layer="underPatch"
            fill={layers.underFill}
          />
        </g>
        <path d={layers.over} data-layer="over" fill={layers.overFill} />
        <path
          d={layers.overPatch}
          data-layer="overPatch"
          fill={layers.overFill}
        />
      </g>
    </svg>
  );
};

/** Marks of agents parse anew from the server; their drawing is what counts. */
const keys = new WeakMap<MarkSpec, string>();
const keyOf = (spec: MarkSpec): string => {
  const known = keys.get(spec) ?? `${spec.id}:${JSON.stringify(spec.parts)}`;
  keys.set(spec, known);
  return known;
};

/**
 * An agent's mark: a few strokes of one brush and one orange part, that show
 * what the agent is doing. Changing `state` repaints it from whatever it
 * looks like right now.
 */
export const AgentMark = (props: MarkProps) => (
  <MarkSvg {...props} key={`${keyOf(props.spec)}:${props.size ?? 24}`} />
);
