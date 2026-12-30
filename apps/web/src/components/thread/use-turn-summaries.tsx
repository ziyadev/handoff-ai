import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useMemo } from "react";
import { WorkSummary } from "#/components/thread/work-steps.tsx";
import type { Activity } from "#/lib/thread-types.ts";
import { placeTurnWork } from "#/lib/turn-work.ts";

/**
 * Finished turns that did real work, folded over the reply each led to:
 * "Worked for 1m 12s · 6 steps" (api.threads.turnWorkFor).
 */
export const useTurnSummaries = (
  threadId: Id<"threads"> | undefined,
  activities: readonly Activity[],
  viewerId: string | undefined
): ReadonlyMap<string, ReactNode> => {
  const { data: turns } = useQuery(
    convexQuery(api.threads.turnWorkFor, threadId ? { threadId } : "skip")
  );
  return useMemo(() => {
    const before = new Map<string, ReactNode>();
    for (const [id, turn] of placeTurnWork(activities, turns ?? [], viewerId)) {
      before.set(
        id,
        <WorkSummary
          agentKey={turn.agentKey}
          endedAt={turn.endedAt}
          key={turn._id}
          turnId={turn._id}
          work={turn}
        />
      );
    }
    return before;
  }, [activities, turns, viewerId]);
};
