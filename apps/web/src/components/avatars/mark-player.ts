import type { Key, Move, V } from "@handoff/backend/convex/marks/motion";
import { EASE_CSS, plan, sample } from "@handoff/backend/convex/marks/motion";
import type { MarkSpec, State } from "@handoff/backend/convex/marks/types";
import type { Drawing } from "#/components/avatars/mark-drawing.ts";
import {
  drawingFor,
  EPSILON,
  originOf,
  paintOf,
  slideOf,
  strokeOf,
  transformOf,
} from "#/components/avatars/mark-drawing.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";

// Drives one mark's svg. Each move is planned once and handed to the browser
// as Web Animations; nothing runs per frame in JS. A mark off screen has no
// animations at all, and one that never changes state never gets a player.

const STAGGER_MS = 700;
const LOOP_WAIT_MS = 120;
const LOOP_WAIT_SPREAD_MS = 300;
/** A frame clock further behind than this is stale (a tab just woke up). */
const STALE_FRAME_MS = 40;

/** The time of the frame on screen, so a new move starts where the eye last saw the old one. */
const frameTime = (): number => {
  const now = performance.now();
  const frame = Number(document.timeline.currentTime ?? now);
  return now - frame > STALE_FRAME_MS ? now : frame;
};

/** Spreads the loops of different marks, so a list doesn't move in step. */
const staggerOf = (id: string): number => {
  let sum = 7;
  for (const char of id) {
    sum = (sum * 31 + (char.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return sum % STAGGER_MS;
};

const players = new Map<Element, MarkPlayer>();
let sightings: IntersectionObserver | null = null;
let isWatchingMotion = false;

const watch = (svg: Element, player: MarkPlayer): void => {
  players.set(svg, player);
  sightings ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        players.get(entry.target)?.setVisible(entry.isIntersecting);
      }
    },
    { rootMargin: "40px" }
  );
  sightings.observe(svg);
  if (isWatchingMotion) {
    return;
  }
  isWatchingMotion = true;
  const refresh = (): void => {
    for (const each of players.values()) {
      each.refresh();
    }
  };
  window
    .matchMedia("(prefers-reduced-motion: reduce)")
    .addEventListener("change", refresh);
  new MutationObserver(refresh).observe(document.documentElement, {
    attributeFilter: ["data-motion"],
  });
};

const isOnScreen = (svg: Element): boolean => {
  const { bottom, top } = svg.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
};

const all = (root: Element, selector: string): SVGElement[] => [
  ...root.querySelectorAll<SVGElement>(selector),
];

export class MarkPlayer {
  private readonly clipId: string;
  private readonly drawing: Drawing;
  /** The whole mark, then each part. */
  private readonly groups: SVGElement[];
  private readonly halves: SVGElement[];
  private readonly pieces: SVGElement[];
  private readonly split: SVGElement | undefined;
  private readonly stagger: number;
  private readonly svg: SVGSVGElement;
  private readonly whole: SVGElement | undefined;
  private readonly workIndex: number;
  private isVisible: boolean;
  private move: Move;
  private running: Animation[] = [];
  private state: State;

  constructor(
    svg: SVGSVGElement,
    spec: MarkSpec,
    options: { clipId: string; size: number; state: State }
  ) {
    this.svg = svg;
    this.clipId = options.clipId;
    this.state = options.state;
    this.drawing = drawingFor(spec, options.size);
    this.groups = [...all(svg, "[data-mark]"), ...all(svg, "[data-part]")];
    this.pieces = all(svg, "[data-piece]");
    this.halves = all(svg, "[data-half]");
    [this.whole] = all(svg, "[data-whole]");
    [this.split] = all(svg, "[data-split]");
    this.workIndex = this.drawing.spec.parts.findIndex((p) => p.work) + 1;
    this.stagger = staggerOf(spec.id);
    this.isVisible = isOnScreen(svg);
    this.move = this.planFrom(null, frameTime(), this.stagger);
    watch(svg, this);
    this.play();
  }

  /** Callable at any moment, including halfway through another change. */
  setState(state: State): void {
    if (state === this.state) {
      return;
    }
    const now = frameTime();
    this.state = state;
    this.move = this.planFrom(
      this.valuesAt(now),
      now,
      LOOP_WAIT_MS + (this.stagger % LOOP_WAIT_SPREAD_MS)
    );
    this.play();
  }

  setVisible(isVisible: boolean): void {
    if (isVisible !== this.isVisible) {
      this.isVisible = isVisible;
      this.play();
    }
  }

  /** Follows a change of the reduced-motion setting. */
  refresh(): void {
    this.move = this.planFrom(null, frameTime(), this.stagger);
    this.play();
  }

  destroy(): void {
    this.stop();
    sightings?.unobserve(this.svg);
    players.delete(this.svg);
  }

  private planFrom(now: V[] | null, at: number, wait: number): Move {
    return plan(this.drawing.spec, now, this.state, at, {
      scale: this.drawing.k,
      still: prefersReducedMotion(),
      wait,
    });
  }

  private valuesAt(time: number): V[] {
    return this.move.tracks.map((track) => sample(track, time));
  }

  private stop(): void {
    for (const animation of this.running) {
      animation.onfinish = null;
      animation.cancel();
    }
    this.running = [];
  }

  private write(values: V[]): void {
    for (const [index, value] of values.entries()) {
      const group = this.groups[index];
      if (group) {
        group.style.transform = transformOf(
          value,
          originOf(this.drawing, index)
        );
        group.style.opacity = String(value.op);
      }
    }
    const { crack, hollow } = values[this.workIndex] as V;
    this.paint(hollow, hollow > EPSILON);
    this.breakApart(crack, crack > EPSILON);
  }

  private paint(hollow: number, clipped: boolean): void {
    const paint = paintOf(this.drawing, this.clipId, hollow, clipped);
    for (const piece of this.pieces) {
      piece.style.clipPath = paint.clipPath;
      piece.style.fill = paint.fill;
      piece.style.stroke = paint.stroke;
      piece.style.strokeWidth = String(paint.strokeWidth);
    }
  }

  /** The two halves only show while the piece is broken or breaking, so there is never a seam. */
  private breakApart(crack: number, isBroken: boolean): void {
    if (!(this.whole && this.split)) {
      return;
    }
    this.whole.style.display = isBroken ? "none" : "inline";
    this.split.style.display = isBroken ? "inline" : "none";
    for (const [index, half] of this.halves.entries()) {
      half.style.transform = slideOf(this.drawing, crack, index ? -1 : 1);
    }
  }

  private run(
    element: SVGElement,
    frames: Keyframe[],
    timing: KeyframeAnimationOptions,
    start: number
  ): Animation {
    const animation = element.animate(frames, timing);
    animation.startTime = start;
    this.running.push(animation);
    return animation;
  }

  private play(): void {
    this.stop();
    // The inline style is always the destination, so when animations end there is nothing to clean up.
    this.write(this.move.tracks.map((track) => track.to));
    if (!this.isVisible) {
      return;
    }
    const now = frameTime();
    for (const [index, track] of this.move.tracks.entries()) {
      const group = this.groups[index];
      if (!group) {
        continue;
      }
      const origin = originOf(this.drawing, index);
      const framesOf = (keys: Key[]): Keyframe[] =>
        keys.map(({ at, v }) => ({
          easing: EASE_CSS,
          offset: at,
          opacity: v.op,
          transform: transformOf(v, origin),
        }));
      if (track.loop) {
        this.run(
          group,
          framesOf(track.loop.keys),
          {
            delay: track.dur + track.wait,
            duration: track.loop.period,
            iterations: Number.POSITIVE_INFINITY,
          },
          track.t0
        );
      }
      if (now - track.t0 < track.dur) {
        this.run(
          group,
          framesOf(track.keys),
          { duration: track.dur },
          track.t0
        );
        if (index === this.workIndex) {
          this.playPiece(track.keys, track.to, track.dur, track.t0);
        }
      }
    }
  }

  /** Going hollow or solid, and breaking or mending, along with the move. */
  private playPiece(keys: Key[], to: V, duration: number, start: number): void {
    const from = (keys[0] as Key).v;
    if (from.hollow !== to.hollow) {
      this.paint(to.hollow, true);
      const frames = keys.map(({ at, v }) => ({
        easing: EASE_CSS,
        offset: at,
        strokeWidth: String(strokeOf(this.drawing, v.hollow)),
      }));
      for (const piece of this.pieces) {
        this.run(piece, frames, { duration }, start).onfinish = () =>
          this.paint(to.hollow, to.hollow > EPSILON);
      }
    }
    if (from.crack !== to.crack) {
      this.breakApart(to.crack, true);
      for (const [index, half] of this.halves.entries()) {
        const frames = keys.map(({ at, v }) => ({
          easing: EASE_CSS,
          offset: at,
          transform: slideOf(this.drawing, v.crack, index ? -1 : 1),
        }));
        this.run(half, frames, { duration }, start).onfinish = () =>
          this.breakApart(to.crack, to.crack > EPSILON);
      }
    }
  }
}
