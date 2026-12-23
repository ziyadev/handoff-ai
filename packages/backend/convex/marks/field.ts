import { blend, outlineAt, posed, posesOf } from "./figures";
import type { Pt } from "./geometry";
import { box, edgeDist, inradius, inside, toPolygon } from "./geometry";
import { actOf, cornersOf } from "./looks";
import type { Look } from "./morph";
import { workPart } from "./schema";
import { tuningOf } from "./tuned";
import type { MarkSpec, Part, Pose, State } from "./types";
import { STATES } from "./types";

/** A mark as pixels: what covers what, how alike two marks are, how far apart two states look. */

/** Field size: 48 x 48 samples over the 24 grid. */
export const FIELD = 48;
const COARSE = FIELD / 2;
/** How much bigger the piece is while it is held up. */
const HELD_UP = 1.1;

/** The poses a spec is drawn in, before any choreography. */
export type DrawnPose = "end" | "mid" | "out" | "rest";

const poseOf = (part: Part, name: DrawnPose): Pose => {
  const { end, out, rest } = posesOf(part);
  if (name === "mid") {
    return part.mid ?? blend(rest, end, 0.5);
  }
  if (name === "out" && part.work) {
    return {
      ...out,
      sx: (out.sx ?? 1) * HELD_UP,
      sy: (out.sy ?? 1) * HELD_UP,
    };
  }
  return { end, out, rest }[name];
};

const mirrored = (mark: MarkSpec, poly: Pt[]): Pt[] =>
  mark.mirror ? poly.map(([x, y]) => [24 - x, y]) : poly;

/** Outlines of all parts in one of the drawn poses, mirrored like the drawing. */
export const outlines = (mark: MarkSpec, name: DrawnPose): Pt[][] =>
  mark.parts.map((part) =>
    mirrored(
      mark,
      outlineAt(posed(part, poseOf(part, name)), toPolygon(part.shape))
    )
  );

/** Calls `visit` for every sample inside `poly`. */
const eachSample = (poly: Pt[], visit: (index: number) => void): void => {
  const [x0, y0, x1, y1] = box(poly);
  const lastRow = Math.min(FIELD, y1 * 2);
  const lastColumn = Math.min(FIELD, x1 * 2);
  for (let row = Math.max(0, Math.floor(y0 * 2)); row < lastRow; row += 1) {
    for (
      let column = Math.max(0, Math.floor(x0 * 2));
      column < lastColumn;
      column += 1
    ) {
      if (inside(poly, (column + 0.5) / 2, (row + 0.5) / 2)) {
        visit(row * FIELD + column);
      }
    }
  }
};

export interface Coverage {
  ink: Uint8Array;
  work: Uint8Array;
}

/** Which samples the machine and the work piece cover. */
const raster = (polys: Pt[][], workIndex: number): Coverage => {
  const ink = new Uint8Array(FIELD * FIELD);
  const work = new Uint8Array(FIELD * FIELD);
  for (const [index, poly] of polys.entries()) {
    const target = index === workIndex ? work : ink;
    eachSample(poly, (at) => {
      target[at] = 1;
    });
  }
  return { ink, work };
};

const restCoverage = new WeakMap<MarkSpec, Coverage>();
export const coverageOf = (mark: MarkSpec): Coverage => {
  const known = restCoverage.get(mark);
  if (known) {
    return known;
  }
  const fresh = raster(
    outlines(mark, "rest"),
    mark.parts.findIndex((part) => part.work)
  );
  restCoverage.set(mark, fresh);
  return fresh;
};

/** Covered area in square grid units. */
export const areaOf = (samples: Uint8Array): number => {
  let count = 0;
  for (const sample of samples) {
    count += sample;
  }
  return count / 4;
};

/** 1 = the same mark. Counts samples that agree in both place and role. */
export const similarity = (a: MarkSpec, b: MarkSpec): number => {
  const p = coverageOf(a);
  const q = coverageOf(b);
  let score = 0;
  let all = 0;
  for (let i = 0; i < FIELD * FIELD; i += 1) {
    const inP = p.ink[i] || p.work[i];
    const inQ = q.ink[i] || q.work[i];
    if (!(inP || inQ)) {
      continue;
    }
    all += 1;
    const sameRole = p.ink[i] === q.ink[i] && p.work[i] === q.work[i];
    score += (sameRole ? 0.5 : 0) + (inP && inQ ? 0.5 : 0);
  }
  return all ? score / all : 0;
};

/** Area shared by any two outlines, in square grid units. */
const overlapOf = (polys: Pt[][]): number => {
  const boxes = polys.map(box);
  const shared = { samples: 0 };
  for (const [i, poly] of polys.entries()) {
    const p = boxes[i] as ReturnType<typeof box>;
    for (let j = i + 1; j < polys.length; j += 1) {
      const q = boxes[j] as ReturnType<typeof box>;
      if (p[0] > q[2] || q[0] > p[2] || p[1] > q[3] || q[1] > p[3]) {
        continue;
      }
      const other = raster([polys[j] as Pt[]], -1).ink;
      eachSample(poly, (at) => {
        shared.samples += other[at] as number;
      });
    }
  }
  return shared.samples / 4;
};

const lengthOf = (a: Pose, b: Pose): number =>
  Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.y ?? 0) - (b.y ?? 0)) +
  Math.abs((a.rotate ?? 0) - (b.rotate ?? 0)) / 6 +
  (Math.abs((a.sx ?? 1) - (b.sx ?? 1)) + Math.abs((a.sy ?? 1) - (b.sy ?? 1))) *
    5;

/** Gently in and out: 0 to 1. */
const soft = (t: number): number => t * t * (3 - 2 * t) * 0.8 + t * 0.2;

/** Where a part is after `share` of its route from one pose to another. */
const along = (part: Part, [a, b]: [Pose, Pose], share: number): Pose => {
  const stops = [a, ...cornersOf(part, a, b), b];
  const marks = [0];
  for (const [i, stop] of stops.slice(1).entries()) {
    marks.push((marks[i] as number) + lengthOf(stops[i] as Pose, stop));
  }
  const all = marks.at(-1) || 1;
  const leg = Math.max(
    1,
    marks.findIndex((mark) => mark / all >= share)
  );
  const from = (marks[leg - 1] as number) / all;
  const to = (marks[leg] as number) / all;
  const at = (u: number): Pose => blend(a, b, u);
  const t = soft((share - from) / (to - from || 1));
  const line = blend(stops[leg - 1] as Pose, stops[leg] as Pose, t);
  return { ...at(from + (to - from) * t), x: line.x, y: line.y };
};

const DRAWN: DrawnPose[] = ["rest", "end", "mid", "out"];
const SHARES = [0.25, 0.5, 0.75];

/**
 * How far parts plough through each other when a mark is moved along its drawn
 * lines: between any two poses, and out along the working stroke. A machine
 * that works on paper gives every later look a clear stage.
 */
export const roughestCrossing = (mark: MarkSpec): number => {
  let worst = 0;
  const look = (poses: Pose[]): void => {
    const polys = mark.parts.map((part, i) =>
      outlineAt(posed(part, poses[i]), toPolygon(part.shape))
    );
    worst = Math.max(worst, overlapOf(polys));
  };
  for (const a of DRAWN) {
    for (const b of DRAWN) {
      for (const share of a === b ? [0] : SHARES) {
        look(
          mark.parts.map((part) =>
            along(part, [poseOf(part, a), poseOf(part, b)], share)
          )
        );
      }
    }
  }
  const strokes = mark.parts.map((part) => {
    const { cycle, rest } = posesOf(part);
    return [rest, ...cycle];
  });
  const stops = Math.max(...strokes.map((stroke) => stroke.length));
  for (let at = 0; at < stops - 1; at += 0.25) {
    look(
      strokes.map((stroke) => {
        const own = (at / (stops - 1)) * (stroke.length - 1);
        const from = Math.floor(own);
        const next = stroke[from + 1] ?? stroke[from];
        return blend(stroke[from] as Pose, next as Pose, soft(own - from));
      })
    );
  }
  return worst;
};

const WALL = 1.45;

/** What is left of the work piece inside an even wall, in square grid units: room to open into a ring. */
export const heartOf = (mark: MarkSpec): number => {
  const part = workPart(mark);
  const poly = outlineAt(posed(part, part.rest), toPolygon(part.shape));
  const wall = Math.min(WALL, inradius(toPolygon(part.shape)) * 0.625);
  let samples = 0;
  eachSample(poly, (at) => {
    const point: Pt = [
      ((at % FIELD) + 0.5) / 2,
      (Math.floor(at / FIELD) + 0.5) / 2,
    ];
    samples += edgeDist(poly, point) > wall ? 1 : 0;
  });
  return samples / 4;
};

/** What each part of a look covers. */
const coversOf = (look: Look): Uint8Array[] =>
  look.parts.map((pieces) => {
    const cover = new Uint8Array(FIELD * FIELD);
    for (const piece of pieces) {
      const own = raster([outlineAt(piece)], -1).ink;
      if (piece.hole) {
        eachSample(outlineAt({ ...piece, form: piece.hole }), (at) => {
          own[at] = 0;
        });
      }
      for (const [at, sample] of own.entries()) {
        cover[at] = (cover[at] as number) || sample;
      }
    }
    return cover;
  });

/** Tone picture at 24 x 24, as the eye gets it in a sidebar: ink and work per pixel. */
const pictureOf = (mark: MarkSpec, state: State): Float32Array => {
  const { looks, still = 0 } = actOf(mark, state, tuningOf(mark));
  const look = looks[still] as Look;
  const out = new Float32Array(COARSE * COARSE * 2);
  for (const [index, cover] of coversOf(look).entries()) {
    const isWork = mark.parts[index]?.work;
    const tone = isWork ? look.work : look.ink;
    for (const [sample, isCovered] of cover.entries()) {
      if (isCovered) {
        const row = Math.floor(sample / FIELD / 2);
        const column = Math.floor((sample % FIELD) / 2);
        const at = (row * COARSE + column) * 2 + (isWork ? 1 : 0);
        out[at] = (out[at] as number) + tone / 4;
      }
    }
  }
  return out;
};

export interface StatePair {
  a: State;
  b: State;
  px: number;
}

/** How many pixels differ between every two states at 24px, closest pair first. */
export const stateDistances = (mark: MarkSpec): StatePair[] => {
  const pictures = STATES.map((state) => pictureOf(mark, state));
  const pairs: StatePair[] = [];
  for (const [i, p] of pictures.entries()) {
    for (let j = i + 1; j < pictures.length; j += 1) {
      const q = pictures[j] as Float32Array;
      let px = 0;
      for (const [k, tone] of p.entries()) {
        px += Math.abs(tone - (q[k] as number));
      }
      pairs.push({ a: STATES[i] as State, b: STATES[j] as State, px });
    }
  }
  return pairs.sort((a, b) => a.px - b.px);
};
