/** Everything a mark is. No colours: ink and accent are two theme tokens the renderer owns. */
export type Side = "n" | "e" | "s" | "w";
export type Corner = "ne" | "se" | "sw" | "nw";
export interface Bite {
  at: number;
  depth: number;
  floor?: number;
  form: "round" | "square" | "key";
  size: number;
}
/** Units are 1/24 of the mark. y points down. Angles are degrees, 0 = east, clockwise. */
export type Shape =
  | { kind: "block"; x: number; y: number; w: number; h: number }
  | { kind: "disc"; cx: number; cy: number; r: number }
  | { kind: "half"; cx: number; cy: number; r: number; face: Side }
  | { kind: "quarter"; cx: number; cy: number; r: number; dir: Corner }
  | {
      kind: "wedge";
      cx: number;
      cy: number;
      r: number;
      from: number;
      to: number;
    }
  | {
      kind: "ring";
      cx: number;
      cy: number;
      r: number;
      hole: number;
      from: number;
      to: number;
    }
  | {
      kind: "crescent";
      cx: number;
      cy: number;
      r: number;
      bx: number;
      by: number;
      br: number;
    }
  | { kind: "ramp"; x: number; y: number; w: number; h: number; corner: Corner }
  | {
      kind: "triangle";
      x: number;
      y: number;
      w: number;
      h: number;
      point: Side;
    }
  | { kind: "key"; x: number; y: number; w: number; h: number; base: number }
  | { kind: "leaf"; x: number; y: number; w: number; h: number; skew: number }
  | {
      kind: "angle";
      x: number;
      y: number;
      w: number;
      h: number;
      t: number;
      corner: Corner;
    }
  | {
      kind: "stairs";
      x: number;
      y: number;
      w: number;
      h: number;
      steps: number;
    }
  | {
      kind: "cut";
      x: number;
      y: number;
      w: number;
      h: number;
      cut: number;
      corner: Corner;
    }
  | {
      kind: "notch";
      x: number;
      y: number;
      w: number;
      h: number;
      edge: Side;
      bites: Bite[];
    };
export interface Pose {
  rotate?: number;
  sx?: number;
  sy?: number;
  x?: number;
  y?: number;
}
/**
 * straight: one line. xy: across, then along. climb: up before across, across before down.
 * rail: out to `clear` on x, along y, back in (for pieces that sit in slots).
 */
export type Route = "straight" | "xy" | "climb" | "rail";
export interface Part {
  clear?: number;
  /** Stops for the working stroke. Defaults to [end]. */
  cycle?: Pose[];
  end?: Pose;
  mid?: Pose;
  out?: Pose;
  pivot?: [number, number];
  /** Key poses. rest defaults to zero, end to rest, mid to halfway, out to rest. */
  rest?: Pose;
  route?: Route;
  shape: Shape;
  /** Exactly one part per mark: the piece being worked on, always drawn in the accent. */
  work?: true;
}
export interface MarkSpec {
  id: string;
  mirror?: true;
  name: string;
  parts: Part[];
  small?: Shape[];
  tags: string[];
  verb: string;
  why: string;
}
export const STATES = [
  "idle",
  "thinking",
  "working",
  "question",
  "waiting",
  "done",
  "error",
  "paused",
] as const;
export type State = (typeof STATES)[number];
