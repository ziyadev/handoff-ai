import { useEffect, useRef, useState } from "react";

/** Where a row is in its life: on screen, or fading out with its last value. */
export type PresenceState = "shown" | "exiting";

export interface PresenceItem<T> {
  key: string;
  value: T;
}

export interface PresentItem<T> extends PresenceItem<T> {
  state: PresenceState;
}

export interface PresenceTiming<T> {
  /** A pending row is not promoted while this returns false. */
  canShow?: (value: T) => boolean;
  /** Remove an exiting row after this long (match the CSS exit transition). */
  exitMs: number;
  /** Once shown, keep a row at least this long. */
  minVisibleMs: number;
  /** A row appears only once its item has been present this long. */
  showAfterMs: number | ((value: T) => number);
}

interface Entry<T> {
  exitingSince?: number;
  firstSeenAt: number;
  present: boolean;
  shownAt?: number;
  value: T;
}

const alwaysShow = () => true;

const NO_DEADLINE = Number.POSITIVE_INFINITY;

/** Records the items present now; unseen keys start their show delay. */
const mergeIncoming = <T>(
  map: Map<string, Entry<T>>,
  items: readonly PresenceItem<T>[],
  now: number
) => {
  const incoming = new Set<string>();
  for (const item of items) {
    incoming.add(item.key);
    const entry = map.get(item.key);
    if (entry) {
      entry.value = item.value;
      entry.present = true;
      entry.exitingSince = undefined;
    } else {
      map.set(item.key, { firstSeenAt: now, present: true, value: item.value });
    }
  }
  for (const [key, entry] of map) {
    if (!incoming.has(key)) {
      entry.present = false;
    }
  }
};

/** A present entry: promote it once its delay is up. Returns its next deadline. */
const stepPresent = <T>(
  entry: Entry<T>,
  now: number,
  timing: PresenceTiming<T>
): number => {
  if (entry.shownAt !== undefined) {
    return NO_DEADLINE;
  }
  const { showAfterMs } = timing;
  const showAt =
    entry.firstSeenAt +
    (typeof showAfterMs === "function"
      ? showAfterMs(entry.value)
      : showAfterMs);
  if (now < showAt) {
    return showAt;
  }
  if ((timing.canShow ?? alwaysShow)(entry.value)) {
    entry.shownAt = now;
  }
  return NO_DEADLINE;
};

/**
 * A departed entry that was shown: start its exit once it has been visible
 * long enough. Returns its next deadline, or undefined once it should go.
 */
const stepDeparted = <T>(
  entry: Entry<T>,
  shownAt: number,
  now: number,
  timing: PresenceTiming<T>
): number | undefined => {
  if (entry.exitingSince === undefined) {
    const exitAt = shownAt + timing.minVisibleMs;
    if (now < exitAt) {
      return exitAt;
    }
    entry.exitingSince = now;
  }
  const goneAt = entry.exitingSince + timing.exitMs;
  return now < goneAt ? goneAt : undefined;
};

/** Advances every entry to `now`; returns the earliest deadline still ahead. */
const advance = <T>(
  map: Map<string, Entry<T>>,
  now: number,
  timing: PresenceTiming<T>
): number => {
  let nextDeadline = NO_DEADLINE;
  for (const [key, entry] of map) {
    if (entry.present) {
      nextDeadline = Math.min(nextDeadline, stepPresent(entry, now, timing));
      continue;
    }
    const deadline =
      entry.shownAt === undefined
        ? undefined
        : stepDeparted(entry, entry.shownAt, now, timing);
    if (deadline === undefined) {
      map.delete(key);
    } else {
      nextDeadline = Math.min(nextDeadline, deadline);
    }
  }
  return nextDeadline;
};

const visibleRows = <T>(map: Map<string, Entry<T>>): PresentItem<T>[] => {
  const rows: PresentItem<T>[] = [];
  for (const [key, entry] of map) {
    if (entry.shownAt !== undefined) {
      rows.push({
        key,
        state: entry.exitingSince === undefined ? "shown" : "exiting",
        value: entry.value,
      });
    }
  }
  return rows;
};

/**
 * Smooths a live list of items into rows that appear only after a short
 * delay, stay a minimum time once shown, and linger in an "exiting" state
 * (keeping their last value) before they unmount. Items that come and go
 * inside the show delay never render.
 *
 * `signature` must change whenever the items' keys or values change.
 */
export const usePresenceTransition = <T>(
  items: readonly PresenceItem<T>[],
  signature: string,
  timing: PresenceTiming<T>
): PresentItem<T>[] => {
  const entries = useRef(new Map<string, Entry<T>>());
  const latest = useRef({ items, timing });
  latest.current = { items, timing };
  const [rows, setRows] = useState<PresentItem<T>[]>([]);
  const [wake, setWake] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `signature` stands in for `items`; `wake` re-runs the pass when a deadline passes.
  useEffect(() => {
    const now = Date.now();
    const map = entries.current;
    mergeIncoming(map, latest.current.items, now);
    const nextDeadline = advance(map, now, latest.current.timing);
    setRows(visibleRows(map));
    if (nextDeadline === NO_DEADLINE) {
      return;
    }
    const timer = window.setTimeout(
      () => setWake((count) => count + 1),
      Math.max(0, nextDeadline - now)
    );
    return () => window.clearTimeout(timer);
  }, [signature, wake]);

  return rows;
};

/**
 * Follows `value`, but a new `keyOf(value)` replaces the shown one only after
 * the shown one has been on screen for `holdMs` (counted from mount too).
 * Updates that keep the same key apply at once.
 */
export const useHeldValue = <T>(
  value: T,
  keyOf: (value: T) => string,
  holdMs: number
): T => {
  const [shown, setShown] = useState(value);
  const shownAt = useRef(Date.now());
  const nextKey = keyOf(value);
  const shownKey = keyOf(shown);

  useEffect(() => {
    if (nextKey === shownKey) {
      if (value !== shown) {
        setShown(value);
      }
      return;
    }
    const wait = Math.max(0, shownAt.current + holdMs - Date.now());
    const timer = window.setTimeout(() => {
      shownAt.current = Date.now();
      setShown(value);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [holdMs, nextKey, shown, shownKey, value]);

  return nextKey === shownKey ? value : shown;
};
