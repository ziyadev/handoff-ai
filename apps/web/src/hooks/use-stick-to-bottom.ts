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
/** A smooth scroll that hasn't reached the end by now stops forcing the pin. */
const FORCE_TIMEOUT_MS = 1200;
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

interface StickToBottomOptions {
  /** Items in the list; ones added while the reader is scrolled up count as unread. */
  itemCount: number;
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
  ready = true,
}: StickToBottomOptions) => {
  // Callback refs (as state) so the effects re-attach when the list mounts later.
  const [scrollNode, scrollRef] = useState<S | null>(null);
  const [contentNode, contentRef] = useState<C | null>(null);
  const pinned = useRef<boolean>(true);
  /** A smooth scroll to the end is in flight; its scroll events don't unpin. */
  const forcing = useRef<boolean>(false);
  const forceTimer = useRef<number | undefined>(undefined);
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

  const stopForcing = useCallback(() => {
    forcing.current = false;
    window.clearTimeout(forceTimer.current);
  }, []);

  /** Stop following (before a programmatic jump away from the bottom). */
  const release = useCallback(() => {
    pinned.current = false;
    stopForcing();
  }, [stopForcing]);

  const jumpInstantly = useCallback((node: HTMLElement) => {
    node.scrollTop = node.scrollHeight;
    lastTop.current = node.scrollTop;
    lastEnd.current = endOf(node);
  }, []);

  /** Re-derive pinned / isAtBottom from where the scroller actually is. */
  const sync = useCallback(() => {
    if (!scrollNode) {
      return;
    }
    const near = gapOf(scrollNode) <= NEAR_BOTTOM_PX;
    pinned.current = near;
    setIsAtBottom(near);
    if (near) {
      setUnreadCount(0);
    }
  }, [scrollNode]);

  const scrollToBottom = useCallback(
    ({ behavior = "smooth" }: ScrollToBottomOptions = {}) => {
      const node = scrollNode;
      if (!node) {
        return;
      }
      pin();
      stopForcing();
      if (behavior === "instant" || prefersReducedMotion()) {
        jumpInstantly(node);
        return;
      }
      forcing.current = true;
      forceTimer.current = window.setTimeout(() => {
        forcing.current = false;
        sync();
      }, FORCE_TIMEOUT_MS);
      node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
    },
    [jumpInstantly, pin, scrollNode, stopForcing, sync]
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
      const movedUp = top < lastTop.current - 1;
      lastTop.current = top;
      if (forcing.current) {
        if (gap <= SETTLED_PX) {
          stopForcing();
        }
        return;
      }
      if (movedUp && gap > SETTLED_PX) {
        pinned.current = false;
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
  }, [release, scrollNode, stopForcing]);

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
      if (forcing.current) {
        node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
        return;
      }
      jumpInstantly(node);
    });
    observer.observe(content);
    observer.observe(node);
    return () => observer.disconnect();
  }, [contentNode, jumpInstantly, scrollNode]);

  // Loaded (first time, or after switching lists): start at the newest item.
  useLayoutEffect(() => {
    if (!ready) {
      return;
    }
    pin();
    if (scrollNode) {
      jumpInstantly(scrollNode);
    }
  }, [ready, jumpInstantly, pin, scrollNode]);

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

  useEffect(() => stopForcing, [stopForcing]);

  return {
    contentRef,
    isAtBottom,
    release,
    scrollRef,
    scrollToBottom,
    unreadCount,
  };
};
