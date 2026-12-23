import { startTransition, useEffect, useState } from "react";
import { freshPlace, recallThread } from "#/lib/thread-memory.ts";
import type { Activity } from "#/lib/thread-types.ts";
import { firstUnseen, openingStart } from "#/lib/timeline-rows.ts";
import { useViewer } from "#/lib/viewer.ts";

/** Entries added above per frame: a few ms of work, so scrolling keeps its frame. */
const ROWS_PER_FRAME = 5;

/** Runs `work` once the next frame is painted; returns the cancel function. */
const afterPaint = (work: () => void) => {
  // A timer set in a frame runs after that frame is painted.
  let timer: number | undefined;
  const frame = window.requestAnimationFrame(() => {
    timer = window.setTimeout(work);
  });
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
      return afterPaint(() => startTransition(() => setSettled(true)));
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
 * above it every frame until all are there. Older pages come in the same way;
 * rows at the end always show at once. `indexOf` finds the row that holds an
 * entry, `entryAt` a row's first entry.
 */
export const useRowsAbove = (
  openId: string | undefined,
  indexOf: (entryId: string) => number,
  entryAt: (index: number) => string | undefined
): number => {
  const [topId, setTopId] = useState<string | undefined>();
  const known = topId ?? openId;
  // An entry that is gone has nothing to start at: everything shows.
  const start = known === undefined ? 0 : Math.max(0, indexOf(known));
  const next = entryAt(Math.max(0, start - ROWS_PER_FRAME));
  useEffect(() => {
    if (start > 0) {
      return afterPaint(() => setTopId(next));
    }
    // Pinned, so entries loaded above later come in steps too.
    setTopId(next);
  }, [next, start]);
  return start;
};
