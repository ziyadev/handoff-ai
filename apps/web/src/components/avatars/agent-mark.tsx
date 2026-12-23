import { pictureOf, stageOf } from "@handoff/backend/convex/marks/stage";
import type { MarkSpec, State } from "@handoff/backend/convex/marks/types";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import { MarkPlayer } from "#/components/avatars/mark-player.ts";

export type MarkState = State;

/** At this size and below a mark is drawn from its 16-grid redraw. */
const SMALL_MAX_PX = 20;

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
 * One mark at one size. React draws the first picture only; from then on a
 * player reshapes the two paths, so nothing here renders while it animates.
 */
const MarkSvg = ({
  className,
  label,
  size = 24,
  spec,
  state = "idle",
}: MarkProps) => {
  const svg = useRef<SVGSVGElement>(null);
  const ink = useRef<SVGPathElement>(null);
  const work = useRef<SVGPathElement>(null);
  const player = useRef<MarkPlayer | null>(null);
  const isSmall = size <= SMALL_MAX_PX;
  const [first] = useState(() => ({
    picture: pictureOf(stageOf(spec, isSmall), state),
    state,
  }));

  useEffect(() => {
    if (!(svg.current && ink.current && work.current)) {
      return;
    }
    const mine = new MarkPlayer(
      { ink: ink.current, svg: svg.current, work: work.current },
      stageOf(spec, isSmall),
      { hasGestures: !isSmall, id: spec.id, state: first.state }
    );
    player.current = mine;
    return () => {
      mine.destroy();
      player.current = null;
    };
  }, [first, isSmall, spec]);
  useEffect(() => {
    player.current?.setState(state);
  }, [state]);

  const { picture } = first;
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
      viewBox="0 0 24 24"
      width={size}
    >
      <path
        d={picture.ink}
        fill="var(--mark-ink)"
        ref={ink}
        style={{ opacity: picture.inkTone }}
      />
      <path
        d={picture.work}
        fill="var(--mark-accent)"
        ref={work}
        style={{ opacity: picture.workTone }}
      />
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
 * An agent's mark: a small two-colour machine that shows what its agent is
 * doing. Changing `state` reshapes it from whatever it looks like right now.
 */
export const AgentMark = (props: MarkProps) => (
  <MarkSvg {...props} key={`${keyOf(props.spec)}:${props.size ?? 24}`} />
);
