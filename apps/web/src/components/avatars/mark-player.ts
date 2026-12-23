import type { Drawn, Score, Take } from "@handoff/backend/convex/marks/morph";
import { isMoving, play } from "@handoff/backend/convex/marks/morph";
import type { Stage } from "@handoff/backend/convex/marks/stage";
import { drawOn } from "@handoff/backend/convex/marks/stage";
import type { State } from "@handoff/backend/convex/marks/types";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";

// Drives the marks on the page. All of them share one frame clock, which runs
// only while a visible mark is moving; each frame writes at most two path
// outlines per mark and never touches React. Marks at rest and marks off
// screen cost nothing.

/** Now and then one idle mark, somewhere on screen, makes a small gesture. */
const GESTURE_EVERY_MS = 5200;
const GESTURE_HOLD_MS = 190;
/** Loops of different marks start this far apart at most, as a share of a cycle. */
const PHASES = 97;
/** A frame clock further behind than this is stale (a tab just woke up). */
const STALE_FRAME_MS = 40;

/** The time of the frame on screen, so a new move starts where the eye last saw the old one. */
const frameTime = (): number => {
  const now = performance.now();
  const frame = Number(document.timeline.currentTime ?? now);
  return now - frame > STALE_FRAME_MS ? now : frame;
};

/** Keeps a list of marks from moving in step. */
const phaseOf = (id: string): number => {
  let sum = 7;
  for (const char of id) {
    sum = (sum * 31 + (char.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return (sum % PHASES) / PHASES;
};

const players = new Map<Element, MarkPlayer>();
const moving = new Set<MarkPlayer>();
let sightings: IntersectionObserver | null = null;
let isWatchingMotion = false;
let isTicking = false;
let gestures: ReturnType<typeof setInterval> | undefined;

const tick = (time: number): void => {
  for (const player of moving) {
    if (!player.show(time)) {
      moving.delete(player);
    }
  }
  isTicking = moving.size > 0;
  if (isTicking) {
    requestAnimationFrame(tick);
  }
};

const run = (player: MarkPlayer): void => {
  moving.add(player);
  if (!isTicking) {
    isTicking = true;
    requestAnimationFrame(tick);
  }
};

const gestureSomewhere = (): void => {
  const idle = [...players.values()].filter((player) => player.canGesture());
  if (document.visibilityState === "visible" && !prefersReducedMotion()) {
    idle[Math.floor(Math.random() * idle.length)]?.gesture();
  }
};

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
  gestures ??= setInterval(gestureSomewhere, GESTURE_EVERY_MS);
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

const unwatch = (svg: Element, player: MarkPlayer): void => {
  sightings?.unobserve(svg);
  players.delete(svg);
  moving.delete(player);
  if (!players.size) {
    clearInterval(gestures);
    gestures = undefined;
  }
};

export interface MarkElements {
  ink: SVGPathElement;
  svg: SVGSVGElement;
  work: SVGPathElement;
}

export class MarkPlayer {
  private readonly elements: MarkElements;
  private readonly phase: number;
  private readonly stage: Stage;
  private readonly hasGestures: boolean;
  private gestureEnds: number | null = null;
  /** Unknown, and treated as off screen, until the browser reports. */
  private isVisible: boolean | null = null;
  private shown: Partial<Drawn> = {};
  private state: State;
  private take: Take;

  constructor(
    elements: MarkElements,
    stage: Stage,
    options: { hasGestures: boolean; id: string; state: State }
  ) {
    this.elements = elements;
    this.stage = stage;
    this.state = options.state;
    this.hasGestures = options.hasGestures;
    this.phase = phaseOf(options.id);
    this.take = this.standing();
    watch(elements.svg, this);
  }

  /** Callable at any moment, including halfway through another change. */
  setState(state: State): void {
    if (state === this.state) {
      return;
    }
    this.state = state;
    this.gestureEnds = null;
    if (prefersReducedMotion() || !this.isVisible) {
      this.refresh();
      return;
    }
    this.goTo(this.stage.score(state), frameTime());
  }

  setVisible(isVisible: boolean): void {
    this.isVisible = isVisible;
    if (isVisible) {
      run(this);
    } else {
      moving.delete(this);
    }
  }

  /** Straight to the state, without a move. */
  refresh(): void {
    this.take = this.standing();
    this.show(frameTime());
    if (this.isVisible) {
      run(this);
    }
  }

  canGesture(): boolean {
    return (
      this.hasGestures &&
      this.isVisible === true &&
      this.state === "idle" &&
      !moving.has(this)
    );
  }

  gesture(): void {
    const now = frameTime();
    this.gestureEnds = now + GESTURE_HOLD_MS;
    this.goTo(this.stage.gesture(), now);
  }

  destroy(): void {
    unwatch(this.elements.svg, this);
  }

  /** Draws the mark at `time`; false once it has come to rest. */
  show(time: number): boolean {
    if (this.gestureEnds !== null && time >= this.gestureEnds) {
      this.gestureEnds = null;
      this.goTo(this.stage.score("idle"), time);
    }
    const next = drawOn(this.stage, this.take, time);
    const { ink, work } = this.elements;
    const { shown } = this;
    if (next.ink !== shown.ink) {
      ink.setAttribute("d", next.ink);
    }
    if (next.work !== shown.work) {
      work.setAttribute("d", next.work);
    }
    if (next.inkTone !== shown.inkTone) {
      ink.style.opacity = String(next.inkTone);
    }
    if (next.workTone !== shown.workTone) {
      work.style.opacity = String(next.workTone);
    }
    this.shown = next;
    return isMoving(this.take, time) || this.gestureEnds !== null;
  }

  private goTo(score: Score, at: number): void {
    this.take = play(score, at, this.take, { order: this.stage.order });
    run(this);
  }

  /** The state with nothing before it. */
  private standing(): Take {
    return prefersReducedMotion()
      ? play(this.stage.still(this.state), 0)
      : play(this.stage.score(this.state), 0, null, { phase: this.phase });
  }
}
