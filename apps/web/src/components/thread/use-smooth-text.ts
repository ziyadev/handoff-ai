import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "#/hooks/use-stick-to-bottom.ts";
import type { Reveal } from "#/lib/streaming-markdown.ts";
import {
  commonPrefixLength,
  revealAfterChange,
  stepReveal,
  wordEnd,
} from "#/lib/streaming-markdown.ts";

/**
 * Reveal tick. A timer, not requestAnimationFrame: frames stop entirely in a
 * pane or tab the browser doesn't paint (still "visible" to the page), which
 * left the bubble empty until the message replaced it. Timers keep running
 * (throttled, and each tick catches up by the time that passed).
 */
const TICK_MS = 33;
/** With nothing new for this long, the last word counts as whole. */
const PAUSE_MS = 300;
/** A reply this far along when the page opens shows at once. */
const SHOW_AT_ONCE = 80;

const isReduced = () =>
  prefersReducedMotion() ||
  document.documentElement.dataset.motion === "reduce";

/**
 * Reveals `target` word by word at an even speed, so text that arrives in
 * bursts (a streaming reply) reads as written. It runs a fraction of a second
 * behind; a target that changes earlier text goes on from the shared start.
 * `ended`: no more text is coming. Reduced motion shows `target` as is.
 */
export const useSmoothText = (target: string, ended: boolean): string => {
  const [end, setEnd] = useState(() =>
    target.length > SHOW_AT_ONCE ? target.length : 0
  );
  const latest = useRef({ changedAt: 0, ended, target });
  const reveal = useRef<Reveal>({ length: end });
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const now = performance.now();
    const shared = commonPrefixLength(latest.current.target, target);
    latest.current = { changedAt: now, ended, target };
    if (isReduced()) {
      reveal.current = { length: target.length };
      setEnd(target.length);
      return;
    }
    const revealed = reveal.current.length;
    const from = revealAfterChange(revealed, shared, target, ended);
    if (from !== revealed && from === target.length) {
      // The finished message differs from the draft on screen: it takes
      // over as is.
      window.clearInterval(timer.current);
      timer.current = undefined;
      reveal.current = { length: from };
      setEnd(from);
      return;
    }
    if (from !== revealed) {
      reveal.current = { ...reveal.current, length: from };
    }
    if (timer.current !== undefined) {
      return;
    }
    let last = now;
    const tick = () => {
      const time = performance.now();
      const { changedAt, ended: isEnded, target: text } = latest.current;
      reveal.current = stepReveal(reveal.current, text.length, time - last);
      last = time;
      const whole = isEnded || time - changedAt > PAUSE_MS;
      const { length } = reveal.current;
      setEnd(wordEnd(text, length, whole));
      if (whole && length >= text.length) {
        window.clearInterval(timer.current);
        timer.current = undefined;
        // The next words start at their own speed.
        reveal.current = { length };
      }
    };
    timer.current = window.setInterval(tick, TICK_MS);
  }, [ended, target]);

  useEffect(
    () => () => {
      window.clearInterval(timer.current);
      timer.current = undefined;
    },
    []
  );
  return target.slice(0, end);
};
