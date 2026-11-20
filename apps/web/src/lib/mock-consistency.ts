// MOCK: dev-only sanity checks that the hand-written mocks (home, inbox,
// signals, decisions) agree with the thread fixtures in
// lib/mock-thread-details/. Each failed rule logs a console.assert message;
// nothing throws. Imported for its side effect in development only.

import type { ThreadStatus } from "#/lib/mock-data.ts";
import { needsYou, signalsToday } from "#/lib/mock-home.ts";
import { mockInbox } from "#/lib/mock-inbox.ts";
import { recentDecisions } from "#/lib/mock-orchestrator.ts";
import { orchestratorById } from "#/lib/mock-orchestrators.ts";
import { mockSignals } from "#/lib/mock-signals.ts";
import { threadCost, threadFixtures } from "#/lib/mock-thread-details/index.ts";
import type { ThreadListStatus } from "#/lib/mock-threads.ts";

const detailStatusFor: Record<ThreadListStatus, ThreadStatus> = {
  running: "progress",
  "needs-you": "progress",
  queued: "todo",
  review: "review",
  done: "done",
  failed: "failed",
};

const CENTS = 100;
const sameCents = (a: number, b: number): boolean =>
  Math.round(a * CENTS) === Math.round(b * CENTS);

const participantIds = (threadId: string): Set<string> =>
  new Set(
    threadFixtures[threadId]?.detail.participants.map((item) => item.id) ?? []
  );

const assertThreadRef = (
  where: string,
  threadId: string,
  authorId?: string
) => {
  console.assert(
    threadId in threadFixtures,
    `[mock] ${where}: unknown thread "${threadId}"`
  );
  if (authorId) {
    console.assert(
      participantIds(threadId).has(authorId),
      `[mock] ${where}: "${authorId}" is not on ${threadId}`
    );
  }
};

/** Rule 5–7: owners, roles, costs and statuses inside each fixture. */
const checkFixture = (threadId: string): void => {
  const fixture = threadFixtures[threadId];
  if (!fixture) {
    return;
  }
  const { detail, list, activities } = fixture;
  const agents = detail.participants.filter((item) => item.kind !== "human");
  console.assert(
    agents.some((agent) => agent.id === "orchestrator"),
    `[mock] ${threadId}: the lead is missing`
  );
  for (const agent of agents) {
    if (agent.kind !== "worker") {
      continue;
    }
    const owner = orchestratorById(agent.orchestratorId);
    console.assert(
      owner?.roleIds.includes(agent.id) ?? false,
      `[mock] ${threadId}: ${agent.id} is not on ${agent.orchestratorId}'s team`
    );
  }
  console.assert(
    sameCents(detail.budget.used, threadCost(fixture)),
    `[mock] ${threadId}: budget.used does not match the participants' spend`
  );
  console.assert(
    detail.status === detailStatusFor[list.status],
    `[mock] ${threadId}: list status "${list.status}" vs detail "${detail.status}"`
  );
  for (const activity of activities) {
    if (activity.type !== "report") {
      continue;
    }
    const team = agents.filter(
      (agent) => agent.orchestratorId === activity.authorId
    );
    const teamCost = team.reduce((sum, agent) => sum + agent.cost, 0);
    console.assert(
      sameCents(activity.cost, teamCost),
      `[mock] ${threadId}: ${activity.authorId}'s report cost is not its team's spend`
    );
  }
};

/** Rule 4: hand-written rows point at real threads and participants. */
const checkReferences = (): void => {
  for (const item of needsYou) {
    assertThreadRef(`needsYou ${item.id}`, item.threadId);
  }
  for (const signal of signalsToday) {
    if (signal.threadId) {
      assertThreadRef(`signalsToday ${signal.id}`, signal.threadId);
    }
  }
  for (const item of mockInbox) {
    assertThreadRef(`inbox ${item.id}`, item.threadId, item.authorId);
  }
  for (const signal of mockSignals) {
    const { thread, routedTo } = signal.decision;
    if (thread) {
      assertThreadRef(`signal ${signal.id}`, thread.id, routedTo);
    }
  }
  for (const decision of recentDecisions) {
    if (decision.thread) {
      assertThreadRef(
        `decision ${decision.id}`,
        decision.thread.id,
        decision.orchestratorId
      );
    }
  }
};

export const checkMockConsistency = (): void => {
  for (const threadId of Object.keys(threadFixtures)) {
    checkFixture(threadId);
  }
  checkReferences();
};

if (import.meta.env?.DEV) {
  checkMockConsistency();
}
