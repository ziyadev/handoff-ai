import type { BlockedRun } from "#/components/thread/harness-blocked-card.tsx";
import { isHarnessBlockCode } from "#/lib/harness-blocks.ts";
import type { Activity } from "#/lib/thread-types.ts";
import type { SessionView } from "#/lib/threads.ts";

// Where a blocked run's card sits in the timeline: after the "can't start" /
// "stopped:" status line its agent posted last.

export type RunsFor = (agentId: string) => readonly SessionView[];

export interface TimelineRuns {
  /** Blocked-run cards, by the activity they follow. */
  blockedAfter: ReadonlyMap<string, BlockedRun>;
}

/** Status lines a blocked run's agent posts (never started / stopped mid-run). */
const BLOCK_PREFIXES = ["can't start", "stopped:"] as const;

const isBlockLine = (text: string) =>
  BLOCK_PREFIXES.some((prefix) => text.startsWith(prefix));

const blockedRunOf = (run: SessionView): BlockedRun | null => {
  if (run.state !== "failed" || !isHarnessBlockCode(run.errorCode)) {
    return null;
  }
  return {
    code: run.errorCode,
    error: run.error ?? "",
    harnessId: run.harnessId,
    limitResetsAt: run.limitResetsAt,
    sessionId: run._id,
  };
};

export const timelineRuns = (
  activities: readonly Activity[],
  runsFor: RunsFor
): TimelineRuns => {
  const blockedAfter = new Map<string, BlockedRun>();
  const lastCantStart = new Map<string, string>();
  for (const item of activities) {
    if (item.type === "event" && item.actorId && isBlockLine(item.text)) {
      lastCantStart.set(item.actorId, item.id);
    }
  }
  for (const [agentId, activityId] of lastCantStart) {
    const latest = runsFor(agentId).at(-1);
    const blocked = latest ? blockedRunOf(latest) : null;
    if (blocked) {
      blockedAfter.set(activityId, blocked);
    }
  }
  return { blockedAfter };
};
