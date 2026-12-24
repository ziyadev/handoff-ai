import { placedOf } from "./dabs.ts";
import { outlineOf, patchOf } from "./outline.ts";
import { trace } from "./trace.ts";
import type { Drawing } from "./types.ts";

/** One drawing as svg paths, ready to show. */
export interface Paint {
  /** Lifted off everything, last. */
  cut: string;
  dab: string;
  /** Width of the bare rim the upper colour leaves in the lower one. */
  gap: number;
  ink: string;
  isInkOnTop: boolean;
  /** Ink for the folds of a turning stroke. */
  patch: string;
}

const GAP = 4.8;
/** At small sizes the rim is wider, so it stays open. */
const SMALL_GAP = 7.2;

/** A drawing's outlines. `isSmall` leaves out the slits and widens the gaps. */
export const paint = (drawing: Drawing, isSmall = false): Paint => {
  const phase = drawing.ph ?? 0;
  return {
    cut: (drawing.cut ?? [])
      .map((stroke) => outlineOf(stroke, phase, true))
      .join(""),
    dab: drawing.d
      .filter((item) => item.r > 0.4)
      .map((item) => trace(placedOf(item), phase + 1, 0.2))
      .join(""),
    gap: isSmall ? SMALL_GAP : GAP,
    ink: drawing.s.map((stroke) => outlineOf(stroke, phase, isSmall)).join(""),
    isInkOnTop: drawing.top === "s",
    patch: drawing.s.map(patchOf).join(""),
  };
};

/** A paint sorted the way the svg of a mark stacks it (agent-mark.tsx). */
export interface Layers {
  cut: string;
  gap: number;
  over: string;
  overFill: string;
  overPatch: string;
  /** The upper colour again: with a stroke, it bares the lower one around it. */
  rim: string;
  under: string;
  underFill: string;
  underPatch: string;
}

const INK = "var(--agent-ink)";
const DAB = "var(--agent-dab)";

export const layersOf = (drawn: Paint): Layers => {
  const { cut, dab, gap, ink, isInkOnTop, patch } = drawn;
  return isInkOnTop
    ? {
        cut,
        gap,
        over: ink,
        overFill: INK,
        overPatch: patch,
        rim: ink,
        under: dab,
        underFill: DAB,
        underPatch: "",
      }
    : {
        cut,
        gap,
        over: dab,
        overFill: DAB,
        overPatch: "",
        rim: dab,
        under: ink,
        underFill: INK,
        underPatch: patch,
      };
};
