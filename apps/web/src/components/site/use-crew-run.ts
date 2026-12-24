import type { MarkId } from "@handoff/backend/convex/marks/stored";
import type { RefObject } from "react";
import { useCallback, useEffect, useState } from "react";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { useInView } from "#/components/site/use-in-view.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";

interface CrewStep {
  /** What the thread has cost once this step ends, in dollars. */
  cost: number;
  id: MarkId;
  line: string;
  name: string;
  /** How the character shows its part of the job. */
  state: MarkState;
}

export const CREW: readonly CrewStep[] = [
  {
    id: "handoff",
    name: "Handoff",
    state: "thinking",
    line: "is planning the work",
    cost: 0.12,
  },
  {
    id: "investigator",
    name: "Investigator",
    state: "working",
    line: "is looking for the cause",
    cost: 0.48,
  },
  {
    id: "fixer",
    name: "Fixer",
    state: "working",
    line: "is writing the change",
    cost: 1.31,
  },
  {
    id: "tests",
    name: "Test writer",
    state: "working",
    line: "is adding tests",
    cost: 1.62,
  },
  {
    id: "reviewer",
    name: "Reviewer",
    state: "working",
    line: "is reading every line",
    cost: 1.84,
  },
];

const STEP_MS = 2200;
const FIRST_MS = 1100;

/** The step that says everyone is done. */
export const DONE = CREW.length;
const RESTING = -1;

/**
 * Plays the crew through one job: step -1 is rest, then each member in turn,
 * then DONE. It plays once by itself when it comes on screen, stops while it
 * is off screen, and starts again on `start`.
 */
export const useCrewRun = (stage: RefObject<Element | null>) => {
  const [step, setStep] = useState(RESTING);
  const isInView = useInView(stage, "-10% 0px");

  useEffect(() => {
    const isWaiting = step === RESTING && prefersReducedMotion();
    if (!isInView || step === DONE || isWaiting) {
      return;
    }
    const timer = window.setTimeout(
      () => setStep((current) => current + 1),
      step === RESTING ? FIRST_MS : STEP_MS
    );
    return () => window.clearTimeout(timer);
  }, [isInView, step]);

  const start = useCallback(() => setStep(0), []);
  return { start, step };
};

export const stateAt = (index: number, step: number): MarkState => {
  if (step > index) {
    return "done";
  }
  return step === index ? (CREW[index]?.state ?? "working") : "idle";
};
