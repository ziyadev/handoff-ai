import { useEffect, useRef, useState } from "react";

/** Slowest reveal, in characters per second. */
const MIN_CHARS_PER_S = 45;
/** The reveal catches up with what has arrived in about 1 / this seconds. */
const CATCH_UP_PER_S = 5;
const MS_PER_S = 1000;
/**
 * Reveal tick. A timer, not requestAnimationFrame: frames stop entirely in a
 * pane or tab the browser doesn't paint (still "visible" to the page), which
 * left the bubble empty until the message replaced it. Timers keep running
 * (throttled, and each tick catches up by the time that passed).
 */
const TICK_MS = 32;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  (window.matchMedia(REDUCED_MOTION).matches ||
    document.documentElement.dataset.motion === "reduce");

const commonPrefix = (a: string, b: string) => {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) {
    index += 1;
  }
  return index;
};

/**
 * Reveals `target` a few characters at a time, so text that arrives in
 * bursts (a streaming draft) reads as typed. Falls behind by at most a
 * fraction of a second; a target that changes earlier text restarts from
 * the shared prefix. Reduced motion shows `target` as is.
 */
export const useSmoothText = (target: string): string => {
  const [shown, setShown] = useState("");
  const shownRef = useRef("");
  useEffect(() => {
    if (prefersReducedMotion()) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    const keep = commonPrefix(shownRef.current, target);
    if (keep < shownRef.current.length) {
      shownRef.current = target.slice(0, keep);
      setShown(shownRef.current);
    }
    let last = performance.now();
    let carry = 0;
    const tick = () => {
      const remaining = target.length - shownRef.current.length;
      if (remaining <= 0) {
        window.clearInterval(timer);
        return;
      }
      const time = performance.now();
      const elapsed = (time - last) / MS_PER_S;
      last = time;
      const rate = Math.max(MIN_CHARS_PER_S, remaining * CATCH_UP_PER_S);
      carry += rate * elapsed;
      const step = Math.floor(carry);
      if (step > 0) {
        carry -= step;
        shownRef.current = target.slice(
          0,
          Math.min(target.length, shownRef.current.length + step)
        );
        setShown(shownRef.current);
      }
    };
    const timer = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(timer);
  }, [target]);
  return shown;
};
