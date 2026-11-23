import type { BlockedRun } from "#/components/thread/connection-needed-card.tsx";
import type { RunAs } from "#/lib/sessions.ts";
import type { Activity } from "#/lib/thread-types.ts";
import type { SessionView } from "#/lib/threads.ts";

// Which session a timeline entry belongs to, derived from the thread's runs:
// the n-th delegation to a worker started its n-th run, and a blocked run's
// card sits after the "can't start" status line its agent posted last.

export type RunsFor = (agentId: string) => readonly SessionView[];

export interface TimelineRuns {
  /** Blocked-run cards, by the activity they follow. */
  blockedAfter: ReadonlyMap<string, BlockedRun>;
  /** Whose account each delegation's run uses, by delegation activity id. */
  runAsOf: ReadonlyMap<string, RunAs>;
}

const NEEDS_CONNECTION = "needs_connection";
const CANT_START = "can't start";

const isBlocked = (run: SessionView) =>
  run.state === "failed" && run.errorCode === NEEDS_CONNECTION;

export const timelineRuns = (
  activities: readonly Activity[],
  runsFor: RunsFor
): TimelineRuns => {
  const runAsOf = new Map<string, RunAs>();
  const blockedAfter = new Map<string, BlockedRun>();
  const delegated = new Map<string, number>();
  const lastCantStart = new Map<string, string>();
  for (const item of activities) {
    if (item.type === "delegation") {
      const count = delegated.get(item.toId) ?? 0;
      delegated.set(item.toId, count + 1);
      const run = runsFor(item.toId)[count];
      if (run) {
        runAsOf.set(item.id, run.runAs);
      }
    } else if (
      item.type === "event" &&
      item.actorId &&
      item.text.startsWith(CANT_START)
    ) {
      lastCantStart.set(item.actorId, item.id);
    }
  }
  for (const [agentId, activityId] of lastCantStart) {
    const latest = runsFor(agentId).at(-1);
    if (latest && isBlocked(latest)) {
      blockedAfter.set(activityId, {
        sessionId: latest._id,
        harnessId: latest.harnessId,
        error: latest.error ?? "",
      });
    }
  }
  return { blockedAfter, runAsOf };
};
