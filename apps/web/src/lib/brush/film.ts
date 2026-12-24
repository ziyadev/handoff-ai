import type { Passage } from "./passage.ts";
import { passage } from "./passage.ts";
import { upright } from "./ribs.ts";
import type { Agent, Drawing, State } from "./types.ts";

// Plays an agent. Everything is drawn 24 times a second, like the films: the
// same moment always gives the same drawing.

export const FPS = 24;
/** Seconds one state takes to turn into another. */
export const PASS = 0.5;
/** Rounding slack, in frames, for times that are a whole number of them. */
const SLACK = 1e-6;
/** The wobbles of the hand, five a second. */
const HAND = [0, 1, 2, 1.4];

const frameOf = (seconds: number): number => Math.floor(seconds * FPS + SLACK);
const handAt = (seconds: number): number => HAND[Math.floor(seconds * 5) % 4];

/** The drawing of a state `seconds` in. */
export const hold = (agent: Agent, state: State, seconds: number): Drawing => {
  const { f, T } = agent[state];
  const t = frameOf(seconds) / FPS;
  const u = (t / T) % 1;
  const drawing = f(u);
  const blur = 0.6 / FPS / T;
  if (t > 0.05) {
    const before = f((((u - blur) % 1) + 1) % 1);
    const earlier = f((((u - 2 * blur) % 1) + 1) % 1);
    for (const [i, item] of drawing.d.entries()) {
      const [near, far] = [before.d[i], earlier.d[i]];
      if (far && !item.still) {
        item.h = [
          [near.x, near.y],
          [far.x, far.y],
        ];
        item.v = [
          ((item.x - far.x) / (2 * blur * T)) * 0.5,
          ((item.y - far.y) / (2 * blur * T)) * 0.5,
        ];
      }
    }
  }
  return {
    ...drawing,
    ph: handAt(t),
    s: drawing.s.map((stroke, i) => ({
      ...stroke,
      r: upright(stroke.r),
      seed: stroke.seed ?? i,
    })),
  };
};

/** One state an agent went to, and how it got there. */
interface Scene {
  passage: Passage | null;
  start: number;
  state: State;
}

/**
 * A performance: `go` at any moment, also halfway through another change; the
 * new move starts from the paint as it stands.
 */
export class Film {
  private readonly agent: Agent;
  private scene: Scene;

  constructor(agent: Agent, state: State, start = 0) {
    this.agent = agent;
    this.scene = { passage: null, start, state };
  }

  get state(): State {
    return this.scene.state;
  }

  /** When the state was gone to. */
  get start(): number {
    return this.scene.start;
  }

  /** Whether another state came before this one. */
  get hasPassage(): boolean {
    return this.scene.passage !== null;
  }

  /** Whether the state is still being turned into. */
  isPassing(seconds: number): boolean {
    return this.scene.passage !== null && seconds - this.scene.start < PASS;
  }

  /** Seconds of the state's own loop played so far. */
  heldFor(seconds: number): number {
    const { passage: passing, start } = this.scene;
    return seconds - start - (passing ? PASS : 0);
  }

  go(state: State, seconds: number): void {
    if (state === this.scene.state) {
      return;
    }
    const isLive = this.isPassing(seconds);
    this.scene = {
      passage: passage(this.at(seconds), hold(this.agent, state, 0), isLive),
      start: seconds,
      state,
    };
  }

  at(seconds: number): Drawing {
    const { passage: passing, start, state } = this.scene;
    const frame = frameOf(Math.max(0, seconds - start)) / FPS;
    if (!passing || frame >= PASS) {
      return hold(this.agent, state, Math.max(0, this.heldFor(seconds)));
    }
    return {
      ...passing((frame + 1 / FPS) / (PASS + 1 / FPS)),
      ph: handAt(seconds),
    };
  }
}
