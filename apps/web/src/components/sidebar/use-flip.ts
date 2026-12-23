import type { RefObject } from "react";
import { useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "#/hooks/use-stick-to-bottom.ts";

const MOVE_MS = 220;
const FADE_MS = 160;
const EASE_OUT_QUINT = "cubic-bezier(0.23, 1, 0.32, 1)";

const isMotionReduced = () =>
  prefersReducedMotion() ||
  document.documentElement.dataset.motion === "reduce";

/**
 * Slides `[data-flip]` elements from where they were to where they are now
 * whenever `order` changes, and fades new ones in. Nothing moves on the first
 * render. Elements are matched by their `data-flip` id, so a row may change
 * parents (from "Recent" to "Needs you") and still slide.
 */
export const useFlip = (
  container: RefObject<HTMLElement | null>,
  order: string
) => {
  const tops = useRef<Map<string, number> | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `order` is what moves the rows.
  useLayoutEffect(() => {
    const before = tops.current;
    const after = new Map<string, number>();
    const rows =
      container.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? [];
    const animated = before !== null && before.size > 0 && !isMotionReduced();
    for (const row of rows) {
      const id = row.dataset.flip ?? "";
      const top = row.offsetTop;
      after.set(id, top);
      if (!animated) {
        continue;
      }
      const from = before.get(id);
      if (from === undefined) {
        row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS });
      } else if (from !== top) {
        row.animate(
          [{ transform: `translateY(${from - top}px)` }, { transform: "none" }],
          { duration: MOVE_MS, easing: EASE_OUT_QUINT }
        );
      }
    }
    tops.current = after;
  }, [container, order]);
};
