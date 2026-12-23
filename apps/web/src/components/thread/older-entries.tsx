import type { RefObject } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { ThreadState } from "#/components/thread/use-thread-state.ts";
import { Button } from "#/components/ui/button.tsx";
import { entryNode } from "#/lib/timeline-dom.ts";

/** Older entries load this far before the reader gets to them. */
const AHEAD = "8000px 0px 0px 0px";

/**
 * Keeps what the reader sees in place when entries are added above it.
 * Browsers do that themselves (scroll anchoring) except at the very top or
 * where they don't support it; this makes up the difference.
 */
export const useKeepPlace = (
  scroller: HTMLElement | null,
  firstId: string | undefined
) => {
  const placed = useRef<{ id: string; offset: number } | null>(null);
  const top = useRef(0);
  useEffect(() => {
    if (!scroller) {
      return;
    }
    const onScroll = () => {
      top.current = scroller.scrollTop;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [scroller]);
  useLayoutEffect(() => {
    if (!(scroller && firstId)) {
      return;
    }
    const offsetOf = (id: string) => entryNode(scroller, id)?.offsetTop;
    const before = placed.current;
    const now = before ? offsetOf(before.id) : undefined;
    if (before && now !== undefined && before.id !== firstId) {
      const added = now - before.offset;
      const moved = scroller.scrollTop - top.current;
      if (added > 0 && moved < added / 2) {
        scroller.scrollTop = top.current + added;
        top.current = scroller.scrollTop;
      }
    }
    placed.current = { id: firstId, offset: offsetOf(firstId) ?? 0 };
  }, [firstId, scroller]);
};

/** Entries kept ready above the end, so scrolling up has nothing to add. */
const READY_ENTRIES = 700;
/** Let whatever the thread was opened for go first. */
const READY_DELAY_MS = 100;

/** Loads the entries just above in the background once a thread has opened. */
export const useReadyEntries = (
  {
    activities,
    hasOlder,
    loadingOlder,
    loadOlder,
  }: Pick<
    ThreadState,
    "activities" | "hasOlder" | "loadingOlder" | "loadOlder"
  >,
  /** The thread's first paint is done. */
  settled: boolean
) => {
  const wanted =
    settled && hasOlder && !loadingOlder && activities.length < READY_ENTRIES;
  useEffect(() => {
    if (wanted) {
      const timer = window.setTimeout(loadOlder, READY_DELAY_MS);
      return () => window.clearTimeout(timer);
    }
  }, [loadOlder, wanted]);
};

/** The top of a timeline with more above: loads it as the reader gets near. */
export const OlderEntries = ({
  loading,
  onLoad,
  scroller,
}: {
  loading: boolean;
  onLoad: () => void;
  scroller: HTMLElement | null;
}) => {
  const ref: RefObject<HTMLDivElement | null> = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!(node && scroller) || loading) {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && scroller.scrollTop > 0) {
          onLoad();
        }
      },
      { root: scroller, rootMargin: AHEAD }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loading, onLoad, scroller]);
  return (
    <div className="flex h-10 items-center justify-center" ref={ref}>
      <Button
        className="text-fg-3"
        disabled={loading}
        onClick={onLoad}
        size="sm"
        variant="ghost"
      >
        {loading ? "Loading earlier activity…" : "Show earlier activity"}
      </Button>
    </div>
  );
};
