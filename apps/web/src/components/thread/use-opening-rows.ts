import { startTransition, useEffect, useRef, useState } from "react";
import { freshPlace, recallThread } from "#/lib/thread-memory.ts";
import type { Activity } from "#/lib/thread-types.ts";
import { firstUnseen, openingStart } from "#/lib/timeline-rows.ts";
import { useViewer } from "#/lib/viewer.ts";

/** Rows added above per frame while nothing moves: about a frame of work, for a second at most. */
const ROWS_PER_FRAME = 12;
/** And while the thread scrolls, which needs most of the frame itself. */
const ROWS_WHILE_SCROLLING = 2;
/** Rows below the top one in the first paint; a tall screen shows fewer. */
const FIRST_ROWS = 40;
/** While it scrolls, rows are only added once the top is this close. */
const NEAR_TOP_PX = 6000;
/** The thread counts as scrolling this long after it last moved. */
const SCROLLING_MS = 200;

/**
 * Runs `work` once the next frame is painted, and again after later frames
 * while it returns false (not yet). Returns the cancel function.
 */
const afterPaint = (work: () => boolean) => {
  // A timer set in a frame runs after that frame is painted.
  let timer: number | undefined;
  let frame = 0;
  const wait = () => {
    frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        if (!work()) {
          wait();
        }
      });
    });
  };
  wait();
  return () => {
    window.cancelAnimationFrame(frame);
    window.clearTimeout(timer);
  };
};

/** Whether the first paint of a thread is done; the side panel waits for it. */
export const useSettled = (ready: boolean): boolean => {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (ready) {
      return afterPaint(() => {
        startTransition(() => setSettled(true));
        return true;
      });
    }
  }, [ready]);
  return settled;
};

/** Where a thread opens: the entry its first paint starts at. Fixed once known. */
export const useOpeningEntry = ({
  activities,
  ready,
  threadId,
  viewerId,
}: {
  activities: readonly Activity[];
  ready: boolean;
  threadId: string | undefined;
  viewerId: string;
}): string | undefined => {
  const { id: userId } = useViewer();
  const [entryId, setEntryId] = useState<string | undefined>();
  if (ready && entryId === undefined && activities.length > 0) {
    const memory = recallThread(userId, threadId);
    const start = openingStart(activities, [
      freshPlace(memory, Date.now())?.id,
      firstUnseen(activities, memory.seenAt, viewerId),
    ]);
    setEntryId(activities[start]?.id);
  }
  return entryId;
};

/**
 * The first row to render: the one holding `openId` at first, then a few more
 * above it every frame until all are there. Older pages come in the same way.
 * Opened far up, the rows towards the end (`hidden`) come first, also in
 * steps; from then on rows at the end always show at once. `indexOf` finds the row that holds an
 * entry, `entryAt` a row's first entry. `opened` once everything the thread
 * opened with was shown.
 */
export const useRowsAbove = (
  scroller: HTMLElement | null,
  openId: string | undefined,
  indexOf: (entryId: string) => number,
  entryAt: (index: number) => string | undefined,
  count: number
): { hidden: number; opened: boolean; start: number } => {
  const [opened, setOpened] = useState(false);
  const [topId, setTopId] = useState<string | undefined>();
  const known = topId ?? openId;
  // An entry that is gone has nothing to start at: everything shows.
  const start = known === undefined ? 0 : Math.max(0, indexOf(known));
  const slow = entryAt(Math.max(0, start - ROWS_WHILE_SCROLLING));
  const fast = entryAt(Math.max(0, start - ROWS_PER_FRAME));
  const [left, setLeft] = useState<number | undefined>();
  const hidden =
    known === undefined ? 0 : (left ?? Math.max(0, count - start - FIRST_ROWS));
  const scrolledAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    let top = 0;
    const onMove = () => {
      scrolledAt.current = performance.now();
    };
    // Only upwards: rows added above, and following a reply, scroll it down.
    const onScroll = () => {
      const now = scroller?.scrollTop ?? 0;
      if (now < top) {
        onMove();
      }
      top = now;
    };
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    scroller?.addEventListener("wheel", onMove, { passive: true });
    return () => {
      scroller?.removeEventListener("scroll", onScroll);
      scroller?.removeEventListener("wheel", onMove);
    };
  }, [scroller]);
  useEffect(() => {
    if (known === undefined) {
      return;
    }
    if (hidden > 0) {
      return afterPaint(() => {
        setLeft(Math.max(0, hidden - ROWS_PER_FRAME));
        return true;
      });
    }
    setLeft(0);
    if (start > 0) {
      return afterPaint(() => {
        const scrolling = performance.now() - scrolledAt.current < SCROLLING_MS;
        if (scrolling && scroller && scroller.scrollTop > NEAR_TOP_PX) {
          return false;
        }
        setTopId(scrolling ? slow : fast);
        return true;
      });
    }
    // Pinned, so entries loaded above later come in steps too.
    setTopId(fast);
    setOpened(fast !== undefined);
  }, [fast, hidden, known, scroller, slow, start]);
  return { hidden, opened, start };
};
