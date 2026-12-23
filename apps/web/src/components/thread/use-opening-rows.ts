import { startTransition, useDeferredValue, useEffect, useState } from "react";
import { freshPlace, recallThread } from "#/lib/thread-memory.ts";
import type { Activity } from "#/lib/thread-types.ts";
import { firstUnseen, openingStart } from "#/lib/timeline-rows.ts";
import { useViewer } from "#/lib/viewer.ts";

/**
 * Opens a thread in two steps: first the entries it opens at (enough for a
 * tall screen) with the header and composer, then, once those are on screen,
 * the entries above them and the side panel (`settled`). The second step is
 * a transition, so typing or leaving again interrupts it. Older pages come in
 * the same way; new entries at the end are always shown at once.
 */
export const useOpeningRows = ({
  activities,
  ready,
  threadId,
  viewerId,
}: {
  activities: Activity[];
  ready: boolean;
  threadId: string | undefined;
  viewerId: string;
}) => {
  const { id: userId } = useViewer();
  const [settled, setSettled] = useState(false);
  const [startId, setStartId] = useState<string | undefined>();
  if (ready && startId === undefined && activities.length > 0) {
    const memory = recallThread(userId, threadId);
    const start = openingStart(activities, [
      freshPlace(memory, Date.now())?.id,
      firstUnseen(activities, memory.seenAt, viewerId),
    ]);
    setStartId(activities[start]?.id);
  }
  useEffect(() => {
    if (!ready) {
      return;
    }
    // A timer set in a frame runs after that frame is painted.
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => startTransition(() => setSettled(true)));
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [ready]);
  const topId = useDeferredValue(settled ? activities[0]?.id : startId);
  const start = activities.findIndex((item) => item.id === topId);
  return { rows: start > 0 ? activities.slice(start) : activities, settled };
};
