import { Film, FPS } from "#/lib/brush/film.ts";
import type { Layers, Paint } from "#/lib/brush/paint.ts";
import { layersOf } from "#/lib/brush/paint.ts";
import { heldPaint, paintAt } from "#/lib/brush/reel.ts";
import type { Agent, State } from "#/lib/brush/types.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";

// Drives the marks on the page. All of them share one frame clock, which runs
// only while a visible mark is moving. A mark is drawn 24 times a second, not
// every frame, and never touches React. Marks at rest and marks off screen
// cost nothing.

/** Loops that start together set off this far apart at most, in seconds. */
const SPREAD = 0.6;
/** Spreads consecutive numbers evenly over 0 to 1. */
const GOLDEN = 0.618_034;
/** How long a state that ends keeps moving once it is reached; others loop. */
const RESTS: Partial<Record<State, (agent: Agent) => number>> = {
  done: (agent) => agent.done.T,
  error: (agent) => agent.error.T,
  idle: () => 0,
  paused: () => 0,
};

const now = (): number => performance.now() / 1000;

const players = new Map<Element, MarkPlayer>();
const moving = new Set<MarkPlayer>();
let sightings: IntersectionObserver | null = null;
let isWatchingMotion = false;
let isTicking = false;
let made = 0;

const tick = (): void => {
  const time = now();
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

/** What each attribute of the svg's paths shows (agent-mark.tsx). */
const ATTRIBUTES: readonly [keyof Layers, layer: string, attribute: string][] =
  [
    ["cut", "cut", "d"],
    ["rim", "rim", "d"],
    ["under", "under", "d"],
    ["underFill", "under", "fill"],
    ["underFill", "underPatch", "fill"],
    ["underPatch", "underPatch", "d"],
    ["over", "over", "d"],
    ["overFill", "over", "fill"],
    ["overFill", "overPatch", "fill"],
    ["overPatch", "overPatch", "d"],
  ];

interface PlayerOptions {
  isSmall: boolean;
  /** What the svg shows already. */
  state: State;
}

export class MarkPlayer {
  private readonly agent: Agent;
  private readonly options: PlayerOptions;
  private readonly paths = new Map<string, Element>();
  private readonly svg: SVGSVGElement;
  private film: Film;
  /** Unknown, and treated as off screen, until the browser reports. */
  private isVisible: boolean | null = null;
  private lastDrawing = -1;
  private shown: Layers;

  constructor(svg: SVGSVGElement, agent: Agent, options: PlayerOptions) {
    this.svg = svg;
    this.agent = agent;
    this.options = options;
    for (const path of svg.querySelectorAll("[data-layer]")) {
      this.paths.set(path.getAttribute("data-layer") ?? "", path);
    }
    this.shown = layersOf(heldPaint(agent, options.state, 0, options.isSmall));
    made += 1;
    this.film = new Film(
      agent,
      options.state,
      now() + ((made * GOLDEN) % 1) * SPREAD
    );
    watch(svg, this);
  }

  /** Callable at any moment, including halfway through another change. */
  setState(state: State): void {
    if (state === this.film.state) {
      return;
    }
    if (prefersReducedMotion() || !this.isVisible) {
      this.standAt(state);
      return;
    }
    this.film.go(state, now());
    this.lastDrawing = -1;
    run(this);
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
    this.standAt(this.film.state);
  }

  destroy(): void {
    sightings?.unobserve(this.svg);
    players.delete(this.svg);
    moving.delete(this);
  }

  /** Draws the mark at `time`; false once it has come to rest. */
  show(time: number): boolean {
    const { agent, film, options } = this;
    if (prefersReducedMotion() || this.isDone(time)) {
      this.put(heldPaint(agent, film.state, 0, options.isSmall));
      return false;
    }
    const drawing = Math.floor((time - film.start) * FPS);
    if (drawing >= 0 && drawing !== this.lastDrawing) {
      this.lastDrawing = drawing;
      this.put(paintAt(agent, film, time, options.isSmall));
    }
    return true;
  }

  /** Whether the state has come to its end, and stands. */
  private isDone(time: number): boolean {
    const { film } = this;
    const rest = RESTS[film.state];
    return (
      rest !== undefined &&
      (!film.hasPassage || film.heldFor(time) >= rest(this.agent))
    );
  }

  private standAt(state: State): void {
    this.film = new Film(this.agent, state, now());
    this.lastDrawing = -1;
    this.put(heldPaint(this.agent, state, 0, this.options.isSmall));
    if (this.isVisible) {
      run(this);
    }
  }

  private put(drawn: Paint): void {
    const next = layersOf(drawn);
    for (const [key, layer, attribute] of ATTRIBUTES) {
      if (next[key] !== this.shown[key]) {
        this.paths.get(layer)?.setAttribute(attribute, String(next[key]));
      }
    }
    this.shown = next;
  }
}
