import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { OLDER_PAGE, TIMELINE_PAGE } from "@handoff/backend/convex/threadModel";
import type { Query } from "@tanstack/react-query";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { freshPlace, recallThread } from "#/lib/thread-memory.ts";
import type { TimelineRow } from "#/lib/threads.ts";
import { keepOpen } from "#/lib/threads.ts";
import type { TimelineWindow } from "#/lib/timeline-window.ts";
import {
  extendWindow,
  holdWindow,
  joinPages,
  keepIdentity,
  LATEST,
} from "#/lib/timeline-window.ts";
import { useViewer } from "#/lib/viewer.ts";

const NO_ROWS: TimelineRow[] = [];

const threadIdOf = (query: Query | undefined) =>
  (query?.queryKey[2] as { threadId?: string } | undefined)?.threadId;

const joinResults = (results: readonly { data?: TimelineRow[] }[]) => ({
  pages: results.map((result) => result.data ?? NO_ROWS),
  pending: results.some((result) => result.data === undefined),
});

/** The rows of the last render, as the same objects while they didn't change. */
const useSameRows = (rows: readonly TimelineRow[]): TimelineRow[] => {
  const known = useRef<ReadonlyMap<string, TimelineRow>>(new Map());
  return useMemo(() => {
    const kept = keepIdentity(known.current, rows);
    known.current = new Map(kept.map((row) => [row._id, row]));
    return kept;
  }, [rows]);
};

/**
 * A thread's timeline, live: the newest TIMELINE_PAGE entries, plus the pages
 * `loadOlder` adds above them. While only the newest page is loaded it slides
 * (old entries leave as new ones arrive); `hold` fixes its start, for a
 * reader who scrolled up.
 */
export const useTimeline = (threadId: Id<"threads"> | undefined) => {
  const [stored, setStored] = useState<{
    of?: Id<"threads">;
    window: TimelineWindow;
  }>({ window: LATEST });
  const { id: userId } = useViewer();
  // Opens as far up as the reader had loaded, if they left mid-thread.
  const opened = useMemo(
    () =>
      freshPlace(recallThread(userId, threadId), Date.now())?.window ?? LATEST,
    [threadId, userId]
  );
  const view = stored.of === threadId ? stored.window : opened;

  const newestQuery =
    threadId && view.from !== undefined
      ? convexQuery(api.threads.timeline, { threadId, from: view.from })
      : convexQuery(
          api.threads.timeline,
          threadId ? { threadId, limit: TIMELINE_PAGE } : "skip"
        );
  const newest = useQuery({
    ...keepOpen(newestQuery),
    // Holding the window asks another query for the same entries.
    placeholderData: (previous, query) =>
      threadIdOf(query as Query | undefined) === threadId
        ? previous
        : undefined,
  });
  const older = useQueries({
    queries: threadId
      ? view.before.map((before) =>
          keepOpen(
            convexQuery(api.threads.timelineBefore, {
              threadId,
              before,
              limit: OLDER_PAGE,
            })
          )
        )
      : [],
    combine: joinResults,
  });

  const head = newest.data ?? NO_ROWS;
  const joined = useMemo(
    () => (older.pages.length > 0 ? joinPages(head, older.pages) : head),
    [head, older.pages]
  );
  const rows = useSameRows(joined);
  // Shown once everything it opens with is in, so the place to open at is too.
  const loaded = useRef(false);
  if (newest.data !== undefined && !older.pending) {
    loaded.current = true;
  }
  const oldestAt = rows[0]?.at;
  const oldestPage = older.pages.at(-1);
  const oldestIsFull = oldestPage
    ? oldestPage.length >= OLDER_PAGE
    : head.length >= TIMELINE_PAGE;

  const change = useCallback(
    (next: (window: TimelineWindow) => TimelineWindow) =>
      setStored((current) => {
        const window = current.of === threadId ? current.window : opened;
        const changed = next(window);
        return changed === window && current.of === threadId
          ? current
          : { of: threadId, window: changed };
      }),
    [opened, threadId]
  );
  const hold = useCallback(
    () => change((window) => holdWindow(window, oldestAt)),
    [change, oldestAt]
  );
  const loadOlder = useCallback(
    () => change((window) => extendWindow(window, oldestAt)),
    [change, oldestAt]
  );

  return {
    hasOlder: older.pending || oldestIsFull,
    hold,
    loadOlder,
    loadingOlder: older.pending,
    /** Entries in the pages above the newest one. */
    olderCount: rows.length - head.length,
    pending: !loaded.current,
    /** What is loaded, to open the same way next time. */
    window: view,
    rows,
  };
};
