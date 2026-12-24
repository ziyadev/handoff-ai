import type { Film } from "./film.ts";
import { FPS, hold } from "./film.ts";
import type { Paint } from "./paint.ts";
import { paint } from "./paint.ts";
import type { Agent } from "./types.ts";

// Loops come round every second or two, and one agent often shows in several
// places. Each drawing of a loop is painted once and kept with its agent.

const reels = new WeakMap<Agent, Map<string, Paint>>();
/** Drawings into a loop before what moves leaves a smear (film.ts). */
const SHARP = 2;

/** The drawing number that stands for drawing `at` of a loop of `count`. */
const loopedOf = (at: number, count: number): number => {
  const inLoop = at % count;
  return at >= count && inLoop < SHARP ? count + inLoop : inLoop;
};

/** Drawing `at` of a state's own loop. */
export const heldPaint = (
  agent: Agent,
  state: Film["state"],
  at: number,
  isSmall: boolean
): Paint => {
  const reel = reels.get(agent) ?? new Map<string, Paint>();
  reels.set(agent, reel);
  const drawing = loopedOf(at, Math.round(agent[state].T * FPS));
  const key = `${state}:${isSmall}:${drawing}`;
  const known =
    reel.get(key) ?? paint(hold(agent, state, drawing / FPS), isSmall);
  reel.set(key, known);
  return known;
};

/** What a film shows at `seconds`. */
export const paintAt = (
  agent: Agent,
  film: Film,
  seconds: number,
  isSmall: boolean
): Paint => {
  if (film.isPassing(seconds)) {
    return paint(film.at(seconds), isSmall);
  }
  const held = Math.max(0, film.heldFor(seconds));
  return heldPaint(agent, film.state, Math.floor(held * FPS), isSmall);
};
