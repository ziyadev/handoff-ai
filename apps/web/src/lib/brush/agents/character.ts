import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { curve, strip, turn, warp } from "../strokes.ts";
import type { Agent, Dab, DabOptions, Drawing, Loop } from "../types.ts";

// Most agents have their own mark and their own gesture for work. What every
// job has in common they share: the same hand writes the tick, the cross, the
// question mark and the two bars of a pause.

interface Character extends Partial<Agent> {
  idle: Loop;
  working: Loop;
}

/** The idle mark itself, standing still. */
const stillOf = ({ f }: Loop): Drawing => f(0);

const scaled = (item: Dab, by: number): Dab => ({
  ...item,
  pts: item.pts?.map(([x, y]) => [x * by, y * by]),
  r: item.r * by,
});

/** Turning it over: the mark sways and its orange part hops along. */
const pondering = (idle: Loop): Loop => ({
  T: 1.8,
  f: (u) => {
    const { d, s, ...rest } = stillOf(idle);
    const sway = turn([50, 90], 2.2 * wave(u));
    const hop = 6 * Math.abs(Math.sin(2 * Math.PI * u));
    return {
      ...rest,
      d: d.map((item) => ({
        ...item,
        x: item.x + 3 * wave(u),
        y: item.y - hop,
      })),
      s: s.map((stroke) => warp(stroke, sway)),
    };
  },
});

/** Nothing to do yet: the orange part closes and opens again. */
const waiting = (idle: Loop): Loop => ({
  T: 2,
  f: (u) => {
    const { d, ...rest } = stillOf(idle);
    const open = key(u, [
      [0, 1],
      [0.35, 1],
      [0.55, 0.4],
      [0.68, 0.4],
      [0.84, 1.08],
      [0.94, 1],
      [1, 1],
    ]);
    return { ...rest, d: d.map((item) => scaled(item, open)) };
  },
});

const question = (piece: DabOptions): Loop => ({
  T: 1.8,
  f: (u) => {
    const lean = key(u, [
      [0, 0],
      [0.4, 0],
      [0.55, 6],
      [0.72, -4],
      [0.86, 0],
      [1, 0],
    ]);
    const x = key(u, [
      [0, 0],
      [0.45, 0],
      [0.6, 5],
      [0.77, -4],
      [0.9, 0],
      [1, 0],
    ]);
    const hook = curve(
      [
        [22, 35, 1.5, 1.5],
        [28, 19, 9, 8],
        [46, 10.5, 14, 11],
        [64, 18, 16, 12],
        [66, 34, 15, 12],
        [55, 50, 10.5, 10],
        [48, 71, 3.5, 4],
      ],
      { dry: 0.25 }
    );
    return {
      d: [dab(49 + x, 90, 12, piece)],
      s: [warp(hook, turn([49, 72], lean))],
    };
  },
});

const done = (piece: DabOptions): Loop => ({
  T: 2.4,
  f: (u) => {
    const b = 0.4 * wave(u);
    return {
      d: [dab(37.5, 39 + b, 14.5, piece)],
      s: [
        curve(
          [
            [5, 46, 3.5, 3.5],
            [16, 59, 9, 8.5],
            [27, 76, 11, 11.5],
            [36, 86 + b, 9, 11],
            [46, 74, 11, 10],
            [60, 51, 12, 11.5],
            [77, 26, 8.5, 8.5],
            [98, 2, 1.6, 1.6],
          ],
          { dry: 0.6 }
        ),
      ],
    };
  },
});

const error = (piece: DabOptions): Loop => ({
  T: 2,
  f: (u) => ({
    d: [dab(50 + 0.8 * wave(u), 90, 11.5, piece)],
    s: [
      curve(
        [
          [14, 11, 11, 11.5],
          [46, 38, 12.5, 12.5],
          [83, 70, 9, 9],
        ],
        { dry: 0.4 }
      ),
      curve(
        [
          [90, 4, 6, 6],
          [53, 41, 11, 11],
          [14, 77, 4.5, 5],
        ],
        { dry: 0.8 }
      ),
    ],
  }),
});

const paused = (piece: DabOptions): Loop => ({
  T: 3,
  f: (u) => {
    const b = 0.3 * wave(u);
    return {
      d: [dab(91.5, 73, 8.5, piece)],
      s: [
        strip(
          [
            [17.5, 15, 43.5, 17],
            [18, 50 + b, 43, 50],
            [18.5, 80, 43.8, 79],
          ],
          { dry: 0 }
        ),
        strip(
          [
            [53.5, 17, 79.5, 14.5],
            [54, 50, 80 - b, 50],
            [53.4, 79, 79, 81],
          ],
          { dry: 0 }
        ),
      ],
    };
  },
});

/** An agent from its own drawings; `piece` is its orange part, on its own. */
export const character = (own: Character, piece: DabOptions = {}): Agent => ({
  done: done(piece),
  error: error(piece),
  paused: paused(piece),
  question: question(piece),
  thinking: pondering(own.idle),
  waiting: waiting(own.idle),
  ...own,
});
