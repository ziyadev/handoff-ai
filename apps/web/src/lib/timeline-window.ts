import { replaceEqualDeep } from "@tanstack/react-query";

// The part of a thread's timeline the page holds: the newest entries plus the
// older pages scrolled to (components/thread/use-timeline.ts).

interface Row {
  _id: string;
  at: number;
}

/**
 * Older pages (nearest first) and the newest entries as one list, oldest
 * first. The parts are separate live queries, so for a moment two of them
 * can hold the same entry.
 */
export const joinPages = <T extends Row>(
  newest: readonly T[],
  older: readonly (readonly T[])[]
): T[] => {
  const seen = new Set<string>();
  const joined: T[] = [];
  for (const part of [...older].reverse().concat([newest])) {
    for (const row of part) {
      if (!seen.has(row._id)) {
        seen.add(row._id);
        joined.push(row);
      }
    }
  }
  return joined;
};

/**
 * `rows` with every unchanged entry as the object it was before, whichever
 * query it came from, so only new and edited entries render again.
 */
export const keepIdentity = <T extends Row>(
  previous: ReadonlyMap<string, T>,
  rows: readonly T[]
): T[] =>
  rows.map((row) => {
    const known = previous.get(row._id);
    return known ? replaceEqualDeep(known, row) : row;
  });

export interface TimelineWindow {
  /** Where each older page ends (exclusive), nearest first. */
  before: readonly number[];
  /** Fixed start of the newest part; unset while it is just the latest page. */
  from?: number;
}

export const LATEST: TimelineWindow = { before: [] };

/** Holds the newest part's start, so entries stop sliding out at the top. */
export const holdWindow = (
  window: TimelineWindow,
  oldestAt: number | undefined
): TimelineWindow =>
  window.from !== undefined || oldestAt === undefined
    ? window
    : { ...window, from: oldestAt };

/** Adds the page before everything loaded so far. */
export const extendWindow = (
  window: TimelineWindow,
  oldestAt: number | undefined
): TimelineWindow => {
  if (oldestAt === undefined || window.before.includes(oldestAt)) {
    return window;
  }
  return {
    from: window.from ?? oldestAt,
    before: [...window.before, oldestAt],
  };
};
