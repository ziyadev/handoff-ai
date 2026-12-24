import type { State } from "@handoff/backend/convex/marks/types";

// The parts of a brush drawing. Everything is drawn in a box of 100 by 100.

export type { State } from "@handoff/backend/convex/marks/types";

export type Point = [x: number, y: number];
/** One rib of a stroke: its left edge, then its right edge. */
export type Rib = [
  leftX: number,
  leftY: number,
  rightX: number,
  rightY: number,
];
/** Moves a point of a drawing. */
export type Warp = (x: number, y: number) => Point;

export interface StrokeOptions {
  /** 0 to 1: how far the brush lifts at the end of the stroke. */
  dry?: number;
  /** Which side stays put while a stroke travels: 0 left, 1 right. */
  heel?: number;
  /** Picks which way the ends slant; the position in the drawing by default. */
  seed?: number;
  /** How slanted the ends are, as a share of the width. */
  sk?: number;
  /** The same as `dry`, at the start of the stroke. */
  tail?: number;
}
/** A strip of ribs; the paint is what they sweep over. */
export interface Stroke extends StrokeOptions {
  r: Rib[];
}

export type DabShape =
  | "bar"
  | "cross"
  | "disc"
  | "dome"
  | "half"
  | "hex"
  | "key"
  | "sand"
  | "tick"
  | "tube";
export interface DabOptions {
  /** Degrees. */
  a?: number;
  k?: DabShape;
  /** The outline itself, 40 points round, in place of `k`. */
  pts?: Point[];
  /** Surface tilt, for what sits in a glass. */
  sk?: number;
  /** Doesn't smear when it moves. */
  still?: boolean;
  sx?: number;
  sy?: number;
}
/** One orange part. */
export interface Dab extends DabOptions {
  /** Where it was one and two moments ago. */
  h?: [Point, Point];
  r: number;
  /** Its speed, when a passage takes over from a moving drawing. */
  v?: Point;
  x: number;
  y: number;
}

export interface Drawing {
  /** Strokes that lift paint off again. */
  cut?: Stroke[];
  d: Dab[];
  /** Which wobble of the hand this drawing has. */
  ph?: number;
  s: Stroke[];
  /** Ink over orange, or (by default) orange over ink. */
  top?: "d" | "s";
}

/** One state: a loop of `T` seconds, drawn at any moment `u` from 0 to 1. */
export interface Loop {
  f: (u: number) => Drawing;
  T: number;
}
export type Agent = Record<State, Loop>;
