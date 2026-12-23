import type { Contour } from "./contour";
import { contourOf } from "./contour";
import { actOf, gestureOf } from "./looks";
import type { Act, Drawn, Score, Take } from "./morph";
import { draw, play, scoreOf } from "./morph";
import { small } from "./small";
import { tuningOf } from "./tuned";
import type { MarkSpec, Part, Pose, Shape, State } from "./types";

/**
 * One mark made ready to move at one size. Everything here is worked out the
 * first time it is needed and kept with the spec, so a list of twenty marks
 * pays for each drawing once.
 */
export interface Stage {
  /** A tiny lean, for a mark that has been idle for a while. */
  gesture: () => Score;
  mirror: boolean;
  /** Which part leaves first: the piece, then the machine from near to far. */
  order: number[];
  score: (state: State) => Score;
  /** The one look that stands for a state when nothing may move. */
  still: (state: State) => Score;
  workPart: number;
}

const FULL_GRID = 24;
const KEEP = new Set(["from", "steps", "to"]);

const enlarge = <T extends object>(value: T, by: number): T =>
  Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (typeof item === "number") {
        return [key, KEEP.has(key) ? item : item * by];
      }
      return [
        key,
        Array.isArray(item) ? item.map((each) => enlarge(each, by)) : item,
      ];
    })
  ) as T;

const movedBy = (pose: Pose | undefined, by: number): Pose | undefined =>
  pose && {
    ...pose,
    ...(pose.x && { x: pose.x * by }),
    ...(pose.y && { y: pose.y * by }),
  };

/** The 16-grid redraw, blown up to the full grid so one choreography serves both. */
const smallParts = (mark: MarkSpec): Part[] => {
  const { grid, k, spec } = small(mark);
  const by = FULL_GRID / grid;
  return spec.parts.map((part) => ({
    ...part,
    shape: enlarge<Shape>(part.shape, by),
    ...(part.pivot && {
      pivot: [part.pivot[0] * by, part.pivot[1] * by] as [number, number],
    }),
    cycle: part.cycle?.map((pose) => movedBy(pose, by * k) as Pose),
    end: movedBy(part.end, by * k),
    mid: movedBy(part.mid, by * k),
    out: movedBy(part.out, by * k),
    rest: movedBy(part.rest, by * k),
  }));
};

const middleOf = (contour: Contour): [number, number] => {
  let x = 0;
  let y = 0;
  for (let i = 0; i < contour.length; i += 6) {
    x += contour[i] as number;
    y += contour[i + 1] as number;
  }
  const nodes = contour.length / 6;
  return [x / nodes, y / nodes];
};

const build = (mark: MarkSpec, isSmall: boolean): Stage => {
  const parts = isSmall ? smallParts(mark) : mark.parts;
  const drawn: MarkSpec = { ...mark, parts };
  const tuning = tuningOf(mark);
  const references = parts.map((part) => contourOf(part.shape));
  const workPart = parts.findIndex((part) => part.work);
  const middles = references.map(middleOf);
  const [wx, wy] = middles[workPart] as [number, number];
  const ranked = middles
    .map(([x, y], index) => ({ far: Math.hypot(x - wx, y - wy), index }))
    .sort((a, b) => a.far - b.far)
    .map(({ index }) => index);
  const known = new Map<string, Score>();
  const keep = (key: string, act: () => Act): Score => {
    const score = known.get(key) ?? scoreOf(act(), references);
    known.set(key, score);
    return score;
  };
  return {
    gesture: () =>
      keep("gesture", () => ({ lag: 0, looks: [gestureOf(drawn)], period: 0 })),
    mirror: mark.mirror === true,
    order: parts.map((_, index) => ranked.indexOf(index)),
    score: (state) => keep(state, () => actOf(drawn, state, tuning)),
    still: (state) =>
      keep(`still ${state}`, () => {
        const act = actOf(drawn, state, tuning);
        return { ...act, looks: act.looks.slice(act.still ?? 0).slice(0, 1) };
      }),
    workPart,
  };
};

const stages = new WeakMap<MarkSpec, { large?: Stage; small?: Stage }>();

export const stageOf = (mark: MarkSpec, isSmall = false): Stage => {
  const known = stages.get(mark) ?? {};
  stages.set(mark, known);
  const key = isSmall ? "small" : "large";
  known[key] ??= build(mark, isSmall);
  return known[key];
};

/** A stage's drawing of `take` at `time`. */
export const drawOn = (stage: Stage, take: Take, time: number): Drawn =>
  draw(take, time, stage);

/** The first picture of a state, before anything has moved. */
export const pictureOf = (stage: Stage, state: State): Drawn =>
  drawOn(stage, play(stage.score(state), 0), 0);
