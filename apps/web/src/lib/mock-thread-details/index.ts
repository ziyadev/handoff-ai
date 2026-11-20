// MOCK: registry of every example thread with a detail page. Thread ids are
// the lowercased key ("hnd-88"); "demo" is kept as an alias for old links.
// One-way dependency: this folder imports lib/mock-thread.ts (types, YOU_ID)
// and the roles/orchestrators mocks, and none of those import it back.

import { hnd80 } from "#/lib/mock-thread-details/hnd-80.ts";
import { hnd83 } from "#/lib/mock-thread-details/hnd-83.ts";
import { hnd84 } from "#/lib/mock-thread-details/hnd-84.ts";
import { hnd85 } from "#/lib/mock-thread-details/hnd-85.ts";
import { hnd86 } from "#/lib/mock-thread-details/hnd-86.ts";
import { hnd87 } from "#/lib/mock-thread-details/hnd-87.ts";
import { hnd88 } from "#/lib/mock-thread-details/hnd-88.ts";
import { hnd91 } from "#/lib/mock-thread-details/hnd-91.ts";
import { hnd92 } from "#/lib/mock-thread-details/hnd-92.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import { sumAgentCost } from "#/lib/mock-thread-details/shared.ts";

export const threadFixtures: Record<string, ThreadFixture> = {
  [hnd88.detail.id]: hnd88,
  [hnd91.detail.id]: hnd91,
  [hnd92.detail.id]: hnd92,
  [hnd83.detail.id]: hnd83,
  [hnd87.detail.id]: hnd87,
  [hnd86.detail.id]: hnd86,
  [hnd85.detail.id]: hnd85,
  [hnd84.detail.id]: hnd84,
  [hnd80.detail.id]: hnd80,
};

const ALIASES: Record<string, string> = { demo: hnd88.detail.id };

/** Canonical thread id for a route param ("demo" → "hnd-88"). */
export const resolveThreadId = (id: string): string => ALIASES[id] ?? id;

export const threadFixture = (id: string): ThreadFixture | undefined =>
  threadFixtures[resolveThreadId(id)];

/**
 * Thread agent id → session id ("fixer" → "ses-fixer-88"). Undefined for
 * orchestrators, which run inside Handoff and have no sandbox session.
 */
export const sessionIdForAgent = (
  threadId: string,
  agentId: string
): string | undefined => {
  const agent = threadFixture(threadId)?.detail.participants.find(
    (item) => item.id === agentId
  );
  return agent && agent.kind !== "human" ? agent.sessionId : undefined;
};

const agentBySession = new Map<string, { agentId: string; threadId: string }>();
for (const [threadId, fixture] of Object.entries(threadFixtures)) {
  for (const participant of fixture.detail.participants) {
    if (participant.kind !== "human" && participant.sessionId) {
      agentBySession.set(participant.sessionId, {
        threadId,
        agentId: participant.id,
      });
    }
  }
}

/** Session id → the thread and agent it belongs to (session ids are global). */
export const threadAgentForSession = (
  sessionId: string
): { agentId: string; threadId: string } | undefined =>
  agentBySession.get(sessionId);

export const agentIdForSession = (sessionId: string): string | undefined =>
  agentBySession.get(sessionId)?.agentId;

/** Total spend on the thread: every participant's own cost, in USD. */
export const threadCost = (fixture: ThreadFixture): number =>
  sumAgentCost(fixture.detail.participants);
