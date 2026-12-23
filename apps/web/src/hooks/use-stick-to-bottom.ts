import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { isTypingTarget } from "#/hooks/use-go-shortcuts.ts";

/** Within this many px of the end counts as "at the bottom" (and re-pins). */
export const NEAR_BOTTOM_PX = 120;
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** Rounding slack: a gap this small is the very end. */
const SETTLED_PX = 2;
/** The view closes the gap to a moving end by 1/e in about this long. */
const FOLLOW_MS = 70;
/** After loading, late layout (images, estimated rows) is followed at once. */
const LOADING_MS = 600;
/** Longest time step, so a janky frame doesn't become a leap. */
const MAX_STEP_MS = 50;
const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

export const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia(REDUCED_MOTION_QUERY).matches;

const gapOf = (node: HTMLElement) =>
  node.scrollHeight - node.scrollTop - node.clientHeight;

/** The furthest scrollTop can go; changes when content or viewport resize. */
const endOf = (node: HTMLElement) => node.scrollHeight - node.clientHeight;

const canScrollUp = (node: HTMLElement) =>
  node.scrollTop > 0 && node.scrollHeight > node.clientHeight;

/**
 * One frame of following a moving end: the distance left shrinks by the same
 * share every `FOLLOW_MS`, so growth of any size reads as one motion.
 */
export const followStep = (
  position: number,
  end: number,
  elapsedMs: number
): number => {
  const left = end - position;
  const next =
    position +
    left * (1 - Math.exp(-Math.min(elapsedMs, MAX_STEP_MS) / FOLLOW_MS));
  return Math.abs(end - next) < 0.5 ? end : next;
};

interface StickToBottomOptions {
  /** Items in the list; ones added while the reader is scrolled up count as unread. */
  itemCount: number;
  /**
   * Places the view when the list is ready, somewhere other than the end
   * (where the reader left off). Undefined opens at the end.
   */
  open?: (node: HTMLElement) => { unread: number } | undefined;
  /** False while the list is loading; turning true starts at the bottom. */
  ready?: boolean;
}

interface ScrollToBottomOptions {
  behavior?: "instant" | "smooth";
}

/**
 * Chat-style scrolling: follow new content (and content that grows, like a
 * streaming message) only while the reader is at the bottom. Scrolling up
 * unpins immediately, so a fast stream can't drag the reader back down.
 */
export const useStickToBottom = <
  S extends HTMLElement = HTMLDivElement,
  C extends HTMLElement = HTMLDivElement,
>({
  itemCount,
  open,
  ready = true,
}: StickToBottomOptions) => {
  // Callback refs (as state) so the effects re-attach when the list mounts later.
  const [scrollNode, scrollRef] = useState<S | null>(null);
  const [contentNode, contentRef] = useState<C | null>(null);
  const pinned = useRef<boolean>(true);
  /** The frame that moves the view towards the end, while it follows. */
  const following = useRef<number | undefined>(undefined);
  const readyAt = useRef<number>(0);
  const lastTop = useRef<number>(0);
  const lastEnd = useRef<number>(0);
  const prevCount = useRef<number>(itemCount);
  const wasReady = useRef<boolean>(false);
  const [isAtBottom, setIsAtBottom] = useState<boolean>(true);
  const [unreadCount, setUnreadCount] = useState<number>(0);

  const pin = useCallback(() => {
    pinned.current = true;
    setIsAtBottom(true);
    setUnreadCount(0);
  }, []);

  const stopFollowing = useCallback(() => {
    if (following.current !== undefined) {
      window.cancelAnimationFrame(following.current);
      following.current = undefined;
    }
  }, []);

  /** Stop following (before a programmatic jump away from the bottom). */
  const release = useCallback(() => {
    pinned.current = false;
    stopFollowing();
  }, [stopFollowing]);

  const jumpInstantly = useCallback(
    (node: HTMLElement) => {
      stopFollowing();
      node.scrollTop = node.scrollHeight;
      lastTop.current = node.scrollTop;
      lastEnd.current = endOf(node);
    },
    [stopFollowing]
  );

  /**
   * Glides to the end and keeps after it while it moves (`lastEnd`, kept by
   * the resize observer, so a frame never forces layout). The reader's own
   * scrolling stops it at once.
   */
  const follow = useCallback(
    (node: HTMLElement) => {
      const far = lastEnd.current - node.scrollTop > node.clientHeight;
      if (prefersReducedMotion()) {
        jumpInstantly(node);
        return;
      }
      if (far) {
        // Only the last screen is travelled.
        node.scrollTop = lastEnd.current - node.clientHeight;
      }
      if (following.current !== undefined) {
        return;
      }
      let position = node.scrollTop;
      lastTop.current = position;
      let last = performance.now();
      const step = (now: number) => {
        // Entries added above moved everything down, the view with it.
        const shifted = node.scrollTop;
        if (shifted > position + SETTLED_PX) {
          position = shifted;
        }
        position = followStep(position, lastEnd.current, now - last);
        last = now;
        lastTop.current = position;
        node.scrollTop = position;
        following.current =
          position === lastEnd.current
            ? undefined
            : window.requestAnimationFrame(step);
      };
      following.current = window.requestAnimationFrame(step);
    },
    [jumpInstantly]
  );

  const scrollToBottom = useCallback(
    ({ behavior = "smooth" }: ScrollToBottomOptions = {}) => {
      const node = scrollNode;
      if (!node) {
        return;
      }
      pin();
      if (behavior === "instant") {
        jumpInstantly(node);
        return;
      }
      lastEnd.current = endOf(node);
      follow(node);
    },
    [follow, jumpInstantly, pin, scrollNode]
  );

  // Scroll position + user intent (wheel, touch, keys) decide whether to follow.
  useEffect(() => {
    const node = scrollNode;
    if (!node) {
      return;
    }
    let touchY = 0;
    const onScroll = () => {
      const top = node.scrollTop;
      const gap = gapOf(node);
      const movedUp = top < lastTop.current - SETTLED_PX;
      if (following.current !== undefined && !movedUp) {
        return;
      }
      lastTop.current = top;
      if (movedUp && gap > SETTLED_PX) {
        release();
      } else if (gap <= NEAR_BOTTOM_PX) {
        pinned.current = true;
        setUnreadCount(0);
      }
      setIsAtBottom(gap <= NEAR_BOTTOM_PX);
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && canScrollUp(node)) {
        release();
      }
    };
    const onTouchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY ?? touchY;
      // Finger moving down drags the content down: the reader scrolls up.
      if (y > touchY + SETTLED_PX && canScrollUp(node)) {
        release();
      }
      touchY = y;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        UP_KEYS.has(event.key) &&
        !isTypingTarget(event.target) &&
        canScrollUp(node)
      ) {
        release();
      }
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    node.addEventListener("wheel", onWheel, { passive: true });
    node.addEventListener("touchstart", onTouchStart, { passive: true });
    node.addEventListener("touchmove", onTouchMove, { passive: true });
    node.addEventListener("keydown", onKeyDown);
    return () => {
      node.removeEventListener("scroll", onScroll);
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("touchstart", onTouchStart);
      node.removeEventListener("touchmove", onTouchMove);
      node.removeEventListener("keydown", onKeyDown);
    };
  }, [release, scrollNode]);

  // Content or viewport resized (new item, streaming text, a card expanding,
  // a typing row, the composer growing): keep the end in view while pinned.
  useEffect(() => {
    const node = scrollNode;
    const content = contentNode;
    if (!(node && content) || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      const end = endOf(node);
      if (end === lastEnd.current) {
        return;
      }
      lastEnd.current = end;
      if (!pinned.current) {
        setIsAtBottom(gapOf(node) <= NEAR_BOTTOM_PX);
        return;
      }
      const settled = end - node.scrollTop <= SETTLED_PX;
      if (settled || performance.now() - readyAt.current < LOADING_MS) {
        jumpInstantly(node);
        return;
      }
      follow(node);
    });
    observer.observe(content);
    observer.observe(node);
    return () => observer.disconnect();
  }, [contentNode, follow, jumpInstantly, scrollNode]);

  // Loaded (first time, or after switching lists): start at the newest item,
  // or where `open` says.
  useLayoutEffect(() => {
    if (!ready) {
      return;
    }
    pin();
    readyAt.current = performance.now();
    if (!scrollNode) {
      return;
    }
    const placed = open?.(scrollNode);
    if (!placed) {
      jumpInstantly(scrollNode);
      return;
    }
    pinned.current = false;
    lastTop.current = scrollNode.scrollTop;
    lastEnd.current = endOf(scrollNode);
    setIsAtBottom(gapOf(scrollNode) <= NEAR_BOTTOM_PX);
    setUnreadCount(placed.unread);
  }, [ready, jumpInstantly, open, pin, scrollNode]);

  // Count items that arrive while the reader is scrolled up.
  useEffect(() => {
    const added = itemCount - prevCount.current;
    prevCount.current = itemCount;
    const justLoaded = ready && !wasReady.current;
    wasReady.current = ready;
    if (ready && !justLoaded && added > 0 && !pinned.current) {
      setUnreadCount((count) => count + added);
    }
  }, [itemCount, ready]);

  useEffect(() => stopFollowing, [stopFollowing]);

  return {
    contentRef,
    isAtBottom,
    release,
    scrollRef,
    scrollToBottom,
    unreadCount,
  };
};
