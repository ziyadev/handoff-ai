import type { Contour, Form } from "./contour";
import { CONTOUR, contourOf, pathOf } from "./contour";
import type { Pt } from "./geometry";

/**
 * Turns looks into movement. A state is one to a few looks the mark cycles
 * through; everything in a look is numbers of the same count, so a mark can
 * go from any look to any other. A change of state is one spring per piece
 * that lets go of where the piece was, speed included, while the new state is
 * already running underneath. That is why nothing waits, stops or jumps, and
 * why it can be interrupted at any moment. Pure: a time in, a drawing out.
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

/** Pieces one part can split into. */
export const SPLIT = 3;
const X = 0;
const Y = 1;
const TURN = 2;
const OUTER = 3;
const INNER = OUTER + CONTOUR;
const SIZE = INNER + CONTOUR;
type Values = Float64Array;

const RAD = Math.PI / 180;

/** The numbers of one figure: place, turn, and its outlines around the place. */
const valuesOf = (
  figure: Figure,
  reference: Contour | undefined
): { contour: Contour; values: Values } => {
  const { form, hole, pivot, at = pivot, turn = 0, sx = 1, sy = 1 } = figure;
  const contour = contourOf(form, reference, figure.isCut);
  const values = new Float64Array(SIZE);
  values[X] = at[0];
  values[Y] = at[1];
  values[TURN] = turn;
  const write = (from: Contour, offset: number): void => {
    for (let i = 0; i < CONTOUR; i += 2) {
      values[offset + i] = ((from[i] as number) - pivot[0]) * sx;
      values[offset + i + 1] = ((from[i + 1] as number) - pivot[1]) * sy;
    }
  };
  write(contour, OUTER);
  if (hole) {
    write(contourOf(hole, contour), INNER);
  } else {
    // A closed hole is a point in the middle, ready to open.
    let x = 0;
    let y = 0;
    for (let i = 0; i < CONTOUR; i += 6) {
      x += values[OUTER + i] as number;
      y += values[OUTER + i + 1] as number;
    }
    for (let i = 0; i < CONTOUR; i += 2) {
      values[INNER + i] = (x * 6) / CONTOUR;
      values[INNER + i + 1] = (y * 6) / CONTOUR;
    }
  }
  return { contour, values };
};

const nearTurn = (from: number, to: number): number =>
  from + ((((to - from + 180) % 360) + 360) % 360) - 180;

interface Cycle {
  frames: Values[];
  /** Whole turns gained per cycle, so a wheel can keep rolling. */
  gain: number;
  /** Lies exactly under the first piece of its part, waiting to split off. */
  isUnder: boolean;
}

/** A state worked out for one mark: numbers per piece per look. */
export interface Score {
  act: Act;
  cycles: Cycle[];
  /** Part index of each piece. */
  owners: number[];
}

/**
 * Works out the numbers of a state. `references` are the outlines of the mark
 * at rest: every look is paired to those, which keeps all states compatible.
 */
export const scoreOf = (act: Act, references: Contour[]): Score => {
  const cycles: Cycle[] = [];
  const owners: number[] = [];
  for (const [part, reference] of references.entries()) {
    const looks = act.looks.map((look) => {
      const figures = look.parts[part] as Figure[];
      const own = figures.map((figure) => valuesOf(figure, reference).values);
      // A spare piece is the whole part once more. Splitting peels them apart.
      while (own.length < SPLIT) {
        own.push(Float64Array.from(own[0] as Values));
      }
      return own;
    });
    for (let piece = 0; piece < SPLIT; piece += 1) {
      const frames = looks.map((look) => look[piece] as Values);
      let before = (frames[0] as Values)[TURN] as number;
      const first = before;
      for (const frame of frames.slice(1)) {
        before = nearTurn(before, frame[TURN] as number);
        frame[TURN] = before;
      }
      cycles.push({
        frames,
        gain: nearTurn(before, first) - first,
        isUnder: act.looks.every(
          (look) => (look.parts[part] as Figure[]).length <= piece
        ),
      });
      owners.push(part);
    }
  }
  return { act, cycles, owners };
};

/** Where a piece is in its cycle: a smooth closed curve through its looks. */
const readCycle = (
  { frames, gain }: Cycle,
  phase: number,
  out: Values
): void => {
  const count = frames.length;
  if (count === 1) {
    out.set(frames[0] as Values);
    return;
  }
  const lap = Math.floor(phase);
  const u = (phase - lap) * count;
  const i = Math.floor(u) % count;
  const t = u - Math.floor(u);
  const t2 = t * t;
  const t3 = t2 * t;
  const w0 = (-t3 + 2 * t2 - t) / 2;
  const w1 = (3 * t3 - 5 * t2 + 2) / 2;
  const w2 = (-3 * t3 + 4 * t2 + t) / 2;
  const w3 = (t3 - t2) / 2;
  const a = frames[(i + count - 1) % count] as Values;
  const b = frames[i] as Values;
  const c = frames[(i + 1) % count] as Values;
  const d = frames[(i + 2) % count] as Values;
  for (let k = 0; k < SIZE; k += 1) {
    out[k] =
      (a[k] as number) * w0 +
      (b[k] as number) * w1 +
      (c[k] as number) * w2 +
      (d[k] as number) * w3;
  }
  if (gain) {
    const laps = (index: number): number => Math.floor(index / count);
    out[TURN] =
      (out[TURN] as number) +
      gain *
        (lap +
          laps(i - 1) * w0 +
          laps(i) * w1 +
          laps(i + 1) * w2 +
          laps(i + 2) * w3);
  }
};

interface Spring {
  damping: number;
  /** Radians per ms. */
  speed: number;
}
/** Quick off the mark, a hair past, home in about a third of a second. */
const MOVE: Spring = { damping: 0.8, speed: 0.0235 };
/** Form trails place a little, which reads as softness. */
const SHAPE: Spring = { damping: 0.86, speed: 0.0215 };
/** Done lands with a small bounce. */
const LAND: Spring = { damping: 0.62, speed: 0.0225 };
/** A part that splits first draws in, then its pieces set off. */
const DRAW_IN: Spring = { damping: 1, speed: 0.075 };
const SET_OFF: Spring = { damping: 0.88, speed: 0.0195 };
/** Pieces that become one part again meet first, then grow. */
const MEET: Spring = { damping: 1, speed: 0.075 };
const GROW: Spring = { damping: 0.94, speed: 0.0185 };
const TONE: Spring = { damping: 1, speed: 0.022 };
/** ms between one piece leaving and the next. */
const STAGGER = 24;
const STAGGER_MAX = 90;
/** Every spring is home by then. */
export const SETTLED_MS = 560;
const SLOPE_MS = 0.25;

/** How much of the old place, and of the old speed, is left after `t` ms. */
const release = ({ damping, speed }: Spring, t: number): [number, number] => {
  const fade = Math.exp(-damping * speed * t);
  if (damping >= 1) {
    return [fade * (1 + speed * t), fade * t];
  }
  const swing = speed * Math.sqrt(1 - damping * damping);
  const sin = Math.sin(swing * t);
  return [
    fade * (Math.cos(swing * t) + ((damping * speed) / swing) * sin),
    (fade * sin) / swing,
  ];
};

interface Piece {
  /** Leaves this long after the change. */
  delay: number;
  /** What it had to let go of when it left. */
  offset: Values | null;
  slope: Values | null;
  springs: [Spring, Spring];
}

/** One state being played, on top of the one it took over from. */
export interface Take {
  before: Take | null;
  /** Shift of the cycle, so a list of marks doesn't move in step. */
  /** Arrives with a shake; a first picture never does. */
  hasShake: boolean;
  phase: number;
  pieces: Piece[];
  score: Score;
  start: number;
  tones: { offset: number; slope: number }[];
}

const spare = new Float64Array(SIZE);
const spareB = new Float64Array(SIZE);

const goalOf = (take: Take, piece: number, time: number, out: Values): void => {
  const { act, cycles, owners } = take.score;
  const phase =
    act.looks.length > 1
      ? (time - take.start) / act.period +
        take.phase -
        act.lag * (owners[piece] as number)
      : 0;
  readCycle(cycles[piece] as Cycle, phase, out);
};

/** How a part goes over: the spring of its place, then of its form. */
const springsOf = (
  before: Score,
  next: Score,
  first: number
): [Spring, Spring] => {
  // The second piece of a part tells whether it was, or will be, in one.
  const wasWhole = before.cycles[first + 1]?.isUnder;
  const isWhole = next.cycles[first + 1]?.isUnder;
  if (wasWhole && !isWhole) {
    return next.act.arrival === "shake" ? [MOVE, DRAW_IN] : [SET_OFF, DRAW_IN];
  }
  if (isWhole && !wasWhole) {
    return [MEET, GROW];
  }
  return next.act.arrival === "pop" ? [LAND, LAND] : [MOVE, SHAPE];
};

/** Numbers of one piece at `time`. */
const pieceAt = (
  take: Take,
  piece: number,
  time: number,
  out: Values
): void => {
  const { delay, offset, slope, springs } = take.pieces[piece] as Piece;
  const age = time - take.start - delay;
  if (age < 0 && take.before) {
    pieceAt(take.before, piece, time, out);
    return;
  }
  goalOf(take, piece, time, out);
  if (!(offset && slope) || age > SETTLED_MS) {
    return;
  }
  const [place, placeSpeed] = release(springs[0], age);
  const [shape, shapeSpeed] = release(springs[1], age);
  for (let k = 0; k < OUTER; k += 1) {
    out[k] =
      (out[k] as number) +
      (offset[k] as number) * place +
      (slope[k] as number) * placeSpeed;
  }
  for (let k = OUTER; k < SIZE; k += 1) {
    out[k] =
      (out[k] as number) +
      (offset[k] as number) * shape +
      (slope[k] as number) * shapeSpeed;
  }
};

const toneAt = (take: Take, index: 0 | 1, time: number): number => {
  const [look] = take.score.act.looks as [Look];
  const goal = index ? look.work : look.ink;
  const tone = take.tones[index];
  const age = time - take.start;
  if (!tone || age > SETTLED_MS) {
    return goal;
  }
  const [place, speed] = release(TONE, age);
  return Math.max(
    0,
    Math.min(1, goal + tone.offset * place + tone.slope * speed)
  );
};

const slopeOf = (
  take: Take,
  piece: number,
  time: number,
  value: Values
): Values => {
  const slope = new Float64Array(SIZE);
  pieceAt(take, piece, time + SLOPE_MS, slope);
  for (let k = 0; k < SIZE; k += 1) {
    slope[k] = ((slope[k] as number) - (value[k] as number)) / SLOPE_MS;
  }
  return slope;
};

/** Drops the history of a take that no longer shows, so fast changes don't pile up. */
const forget = (take: Take, time: number): Take => {
  const age = time - take.start;
  if (age > SETTLED_MS + STAGGER_MAX || !take.before) {
    return { ...take, before: null };
  }
  return age > STAGGER_MAX
    ? { ...take, before: { ...take.before, before: null } }
    : take;
};

/** Plays `score` from `start`, taking over from `before` wherever that is. */
export const play = (
  score: Score,
  start: number,
  before: Take | null = null,
  options: { order?: number[]; phase?: number } = {}
): Take => {
  const { order = [], phase = 0 } = options;
  const previous = before && forget(before, start);
  const take: Take = {
    before: previous,
    hasShake: previous !== null && score.act.arrival === "shake",
    phase,
    pieces: [],
    score,
    start,
    tones: [],
  };
  for (const owner of score.owners) {
    const piece = take.pieces.length;
    const rank = order[owner] ?? owner;
    const delay = previous ? Math.min(STAGGER_MAX, rank * STAGGER) : 0;
    const springs = springsOf(
      (previous ?? take).score,
      score,
      piece - (piece % SPLIT)
    );
    take.pieces.push({ delay, offset: null, slope: null, springs });
    if (!previous) {
      continue;
    }
    const leaves = start + delay;
    const offset = new Float64Array(SIZE);
    pieceAt(previous, piece, leaves, offset);
    const slope = slopeOf(previous, piece, leaves, offset);
    goalOf(take, piece, leaves, spare);
    goalOf(take, piece, leaves + SLOPE_MS, spareB);
    // Take the short way round, whatever the old state had wound up to.
    const goal = spare[TURN] as number;
    const near = nearTurn(goal, offset[TURN] as number);
    for (let k = 0; k < SIZE; k += 1) {
      const now = spare[k] as number;
      slope[k] =
        (slope[k] as number) - ((spareB[k] as number) - now) / SLOPE_MS;
      offset[k] = (k === TURN ? near : (offset[k] as number)) - now;
    }
    take.pieces[piece] = { delay, offset, slope, springs };
  }
  if (previous) {
    const [look] = score.act.looks as [Look];
    for (const index of [0, 1] as const) {
      const now = toneAt(previous, index, start);
      take.tones.push({
        offset: now - (index ? look.work : look.ink),
        slope: (toneAt(previous, index, start + SLOPE_MS) - now) / SLOPE_MS,
      });
    }
  }
  return take;
};

const isSettling = (take: Take, time: number): boolean =>
  take.before !== null && time - take.start < SETTLED_MS + STAGGER_MAX;

/** Whether anything still moves at `time`. */
export const isMoving = (take: Take, time: number): boolean =>
  take.score.act.looks.length > 1 || isSettling(take, time);

/** Longest stretch along the way, and what speed (units per ms) gives it. */
const STRETCH = 0.2;
const STRETCH_SPEED = 0.09;

export interface Drawn {
  ink: string;
  inkTone: number;
  work: string;
  workTone: number;
}

/** A hole narrower than this isn't cut. */
const PINHOLE = 0.5;

const placed = new Float64Array(CONTOUR * 2);

const SHAKE_MS = 420;
const SHAKE_WAIT = 90;

/** Sideways nudge of the whole mark as an error lands. It rings out even when the next state cuts in. */
const shakeAt = (take: Take, time: number): number => {
  const earlier = take.before ? shakeAt(take.before, time) : 0;
  const age = time - take.start - SHAKE_WAIT;
  return take.hasShake && age > 0 && age < SHAKE_MS
    ? earlier + Math.sin(age / 17) * 1.15 * (1 - age / SHAKE_MS) ** 2
    : earlier;
};

/** Longer along the way a piece is going, thinner across. Never a slant. */
const stretchOf = (
  take: Take,
  piece: number,
  time: number,
  now: Values
): [number, number] => {
  pieceAt(take, piece, time + SLOPE_MS, spareB);
  const dx = ((spareB[X] as number) - (now[X] as number)) / SLOPE_MS;
  const dy = ((spareB[Y] as number) - (now[Y] as number)) / SLOPE_MS;
  const speed = Math.hypot(dx, dy);
  if (!speed) {
    return [1, 1];
  }
  const pull = STRETCH * (1 - Math.exp(-speed / STRETCH_SPEED));
  const long = 1 + pull;
  const thin = 1 / (1 + pull * 0.8);
  return [
    thin + (long - thin) * (dx / speed) ** 2,
    thin + (long - thin) * (dy / speed) ** 2,
  ];
};

/** The whole mark at `time`, as two paths: the machine and the work piece. */
export const draw = (
  take: Take,
  time: number,
  options: { mirror?: boolean; workPart: number }
): Drawn => {
  const now = spare;
  const settling = isSettling(take, time);
  const moving = settling || take.score.act.looks.length > 1;
  const shake = shakeAt(take, time);
  let ink = "";
  let work = "";
  for (const [piece, owner] of take.score.owners.entries()) {
    if (!settling && take.score.cycles[piece]?.isUnder) {
      continue;
    }
    pieceAt(take, piece, time, now);
    const [sxx, syy] = moving ? stretchOf(take, piece, time, now) : [1, 1];
    const turn = (now[TURN] as number) * RAD;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const a = sxx * cos;
    const b = -sxx * sin;
    const c = syy * sin;
    const d = syy * cos;
    const ox = (now[X] as number) + shake;
    const oy = now[Y] as number;
    for (let i = 0; i < CONTOUR * 2; i += 2) {
      const x = now[OUTER + i] as number;
      const y = now[OUTER + i + 1] as number;
      const px = ox + a * x + b * y;
      placed[i] = options.mirror ? 24 - px : px;
      placed[i + 1] = oy + c * x + d * y;
    }
    let path = pathOf(placed);
    const hole = placed.subarray(CONTOUR);
    const opening = Math.hypot(
      (hole[0] as number) - (hole[CONTOUR / 2] as number),
      (hole[1] as number) - (hole[CONTOUR / 2 + 1] as number)
    );
    if (opening > PINHOLE) {
      path += pathOf(placed, CONTOUR, true);
    }
    if (owner === options.workPart) {
      work += path;
    } else {
      ink += path;
    }
  }
  return {
    ink,
    inkTone: toneAt(take, 0, time),
    work,
    workTone: toneAt(take, 1, time),
  };
};
