import type { MarkSpec } from "../../convex/marks/types";

/** A good mark that isn't in the library. */
export const LIGHTHOUSE: MarkSpec = {
  id: "lighthouse",
  name: "Lighthouse keeper",
  verb: "signals",
  why: "The beam swings round over the tower.",
  tags: ["uptime"],
  parts: [
    {
      shape: { kind: "cut", x: 7, y: 13, w: 10, h: 9, cut: 3, corner: "ne" },
    },
    {
      shape: { kind: "wedge", cx: 12, cy: 11.5, r: 10, from: 180, to: 225 },
      work: true,
      pivot: [12, 11.5],
      end: { rotate: 135 },
      out: { x: -1, y: -1 },
    },
  ],
};

/** A drawing the first round of examples let through: a bar between two lobes. */
export const OBSCENE: MarkSpec = {
  id: "splice",
  name: "Splice",
  verb: "splices",
  why: "The missing piece drops in between two ends.",
  tags: [],
  parts: [
    { shape: { kind: "half", cx: 8, cy: 15, r: 6, face: "w" } },
    { shape: { kind: "half", cx: 16, cy: 15, r: 6, face: "e" } },
    {
      shape: { kind: "block", x: 9, y: 2, w: 6, h: 12 },
      work: true,
      end: { y: 7 },
      out: { y: -1 },
    },
  ],
};
