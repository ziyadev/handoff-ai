import { useRef } from "react";
import type { Participant } from "#/lib/thread-types.ts";
import { sameFaces } from "#/lib/timeline-rows.ts";

/**
 * The participants as a map that stays the same while only what they are
 * doing changes (status, live step, cost). Entries in the timeline show who
 * someone is, not what they do now, so an agent starting or finishing a turn
 * must not render hundreds of them again.
 */
export const useSteadyParticipants = (
  byId: Map<string, Participant>
): Map<string, Participant> => {
  const steady = useRef(byId);
  if (steady.current !== byId && !sameFaces(steady.current, byId)) {
    steady.current = byId;
  }
  return steady.current;
};
