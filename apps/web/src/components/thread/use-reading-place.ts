import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  freshPlace,
  recallThread,
  rememberThread,
} from "#/lib/thread-memory.ts";
import type { Activity } from "#/lib/thread-types.ts";
import { entryNode, topEntry } from "#/lib/timeline-dom.ts";
import { firstUnseen, unseenCount } from "#/lib/timeline-rows.ts";
import type { TimelineWindow } from "#/lib/timeline-window.ts";
import { useViewer } from "#/lib/viewer.ts";

/** Room above the "New" line when a thread opens at it. */
const DIVIDER_ROOM_PX = 24;

/** How the timeline should open; see `useStickToBottom`'s `open`. */
export interface OpenedAt {
  /** Entries below that the reader hasn't seen. */
  unread: number;
}

/** An element's top as a scroll position of `scroller`. */
const topIn = (scroller: HTMLElement, element: HTMLElement) =>
  element.getBoundingClientRect().top -
  scroller.getBoundingClientRect().top +
  scroller.scrollTop;

/** Rows get their real height a frame or two after they come into view. */
const SETTLE_FRAMES = 4;

/** Scrolls `offset` px past `row`'s top, again as heights settle around it. */
const placeAt = (scroller: HTMLElement, row: HTMLElement, offset: number) => {
  let frames = 0;
  const place = () => {
    scroller.scrollTop = topIn(scroller, row) + offset;
    frames += 1;
    if (frames < SETTLE_FRAMES) {
      window.requestAnimationFrame(place);
    }
  };
  place();
};

const isVisible = () => document.visibilityState === "visible";

/**
 * Where the reader is in a thread, kept between visits: opening it again
 * returns to the same entry, or to the first entry that is new since they
 * last had the end in view ("New" line, `newId`). The line stays put while
 * they read and goes when they reply.
 */
export const useReadingPlace = ({
  activities,
  ready,
  threadId,
  viewerId,
  window: timelineWindow,
}: {
  activities: readonly Activity[];
  ready: boolean;
  threadId: string | undefined;
  viewerId: string;
  window: TimelineWindow;
}) => {
  const { id: userId } = useViewer();
  const latest = useRef({ activities, timelineWindow, viewerId });
  latest.current = { activities, timelineWindow, viewerId };
  // Undefined until the timeline is in, then the first new entry or null.
  const [newId, setNewId] = useState<string | null | undefined>();
  if (ready && newId === undefined) {
    const { seenAt } = recallThread(userId, threadId);
    setNewId(firstUnseen(activities, seenAt, viewerId) ?? null);
  }

  /** Where to open; undefined means at the end. Called once, with the rows in place. */
  const open = useCallback(
    (scroller: HTMLElement): OpenedAt | undefined => {
      const memory = recallThread(userId, threadId);
      const { activities: items, viewerId: viewer } = latest.current;
      const unread = unseenCount(items, memory.seenAt, viewer);
      const place = freshPlace(memory, Date.now());
      const node = place ? entryNode(scroller, place.id) : null;
      if (place && node) {
        placeAt(scroller, node, place.offset);
        return { unread };
      }
      const first = firstUnseen(items, memory.seenAt, viewer);
      const line = first ? entryNode(scroller, first) : null;
      const end = scroller.scrollHeight - scroller.clientHeight;
      if (!line || topIn(scroller, line) - DIVIDER_ROOM_PX >= end) {
        return;
      }
      placeAt(scroller, line, -DIVIDER_ROOM_PX);
      return { unread };
    },
    [threadId, userId]
  );

  const clearNew = useCallback(() => setNewId(null), []);
  return { clearNew, newId: newId ?? undefined, open, setNewId };
};

/** Keeps the reader's place and what they have seen up to date (useReadingPlace). */
export const useRememberPlace = ({
  activities,
  isAtBottom,
  ready,
  scroller,
  setNewId,
  threadId,
  viewerId,
  window: timelineWindow,
}: {
  activities: readonly Activity[];
  isAtBottom: boolean;
  ready: boolean;
  scroller: HTMLElement | null;
  setNewId: (id: string | null) => void;
  threadId: string | undefined;
  viewerId: string;
  window: TimelineWindow;
}) => {
  const { id: userId } = useViewer();
  const [visible, setVisible] = useState(isVisible);
  const latest = useRef({ activities, isAtBottom, timelineWindow, viewerId });
  latest.current = { activities, isAtBottom, timelineWindow, viewerId };

  // Back from another tab: what came in meanwhile is new. Set before the end
  // of the thread counts as seen again.
  useEffect(() => {
    const onChange = () => {
      if (isVisible()) {
        const { activities: items, viewerId: viewer } = latest.current;
        const { seenAt } = recallThread(userId, threadId);
        const first = firstUnseen(items, seenAt, viewer);
        if (first) {
          setNewId(first);
        }
      }
      setVisible(isVisible());
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [setNewId, threadId, userId]);

  const lastAt = activities.at(-1)?.time;
  useEffect(() => {
    if (ready && visible && isAtBottom && lastAt !== undefined) {
      rememberThread(userId, threadId, { seenAt: lastAt });
    }
  }, [isAtBottom, lastAt, ready, threadId, userId, visible]);

  // On leaving. A layout effect: its cleanup still finds the rows in the page.
  useLayoutEffect(() => {
    if (!(ready && scroller)) {
      return;
    }
    const save = () => {
      const { isAtBottom: atEnd, timelineWindow: loaded } = latest.current;
      const top = atEnd ? undefined : topEntry(scroller);
      rememberThread(userId, threadId, {
        place: top && {
          ...top,
          at: Date.now(),
          window: { before: [...loaded.before], from: loaded.from },
        },
      });
    };
    window.addEventListener("pagehide", save, { capture: true });
    return () => {
      window.removeEventListener("pagehide", save, { capture: true });
      save();
    };
  }, [ready, scroller, threadId, userId]);
};
