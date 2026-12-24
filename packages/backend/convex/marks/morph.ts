import type { Form } from "./contour";
import type { Pt } from "./geometry";

/**
 * What a mark's flat shapes do in a state, as data. The checks of a generated
 * mark compare these looks; what people see is painted by the web app
 * (apps/web/src/lib/brush).
 */

/** One outline somewhere on the 24 grid. */
export interface Figure {
  /** Where `pivot` ends up. Defaults to the pivot. */
  at?: Pt;
  form: Form;
  /** A second outline cut out of the first. */
  hole?: Form;
  /** Cut out of the part's own shape, so its outline pairs by place. */
  isCut?: boolean;
  /** The point of the form that is placed, turned and scaled about. */
  pivot: Pt;
  /** Scale before turning. */
  sx?: number;
  sy?: number;
  /** Degrees, clockwise. */
  turn?: number;
}

export interface Look {
  /** Tone of the machine and of the work piece. */
  ink: number;
  /** For each part of the mark, the pieces it shows as: one, or a few when it splits. */
  parts: Figure[][];
  work: number;
}

export interface Act {
  /** Kept short: a wobble of the whole mark as it arrives. */
  arrival?: "pop" | "shake";
  /** How far each next piece runs behind in the cycle, as a share of it. */
  lag: number;
  looks: Look[];
  /** ms for one cycle; a single look stands still. */
  period: number;
  /** The look that stands for the state when nothing may move. Defaults to the first. */
  still?: number;
}
