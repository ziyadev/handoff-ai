import type { Activity, TurnWork } from "#/lib/thread-types.ts";

// Where a finished turn's "Worked for 1m 12s · 6 steps" goes in the chat:
// over the reply that turn posted (api.threads.turnWorkFor rows).

/** A reply can land a moment after its turn's last step is recorded. */
export const REPLY_GRACE_MS = 5000;

/** One finished turn (api.threads.turnWorkFor). */
export interface FinishedTurn extends TurnWork {
  _id: string;
  agentKey: string;
  endedAt: number;
}

const inWindow = (item: Activity, turn: FinishedTurn) =>
  item.time >= turn.startedAt && item.time <= turn.endedAt + REPLY_GRACE_MS;

const authorOf = (item: Activity): string | undefined =>
  "authorId" in item ? item.authorId : undefined;

/**
 * Each turn's summary, by the id of the row it goes over: the first message
 * its agent posted during the turn, else the first row anyone but the
 * viewer added then (a card, a status line). A turn whose row isn't in the
 * timeline (yet) is left out; one row takes at most one summary.
 */
export const placeTurnWork = (
  activities: readonly Activity[],
  turns: readonly FinishedTurn[],
  viewerId: string | undefined
): Map<string, FinishedTurn> => {
  const placed = new Map<string, FinishedTurn>();
  for (const turn of turns) {
    const free = activities.filter(
      (item) =>
        !placed.has(item.id) &&
        inWindow(item, turn) &&
        authorOf(item) !== viewerId
    );
    const reply =
      free.find(
        (item) => item.type === "message" && item.authorId === turn.agentKey
      ) ?? free[0];
    if (reply) {
      placed.set(reply.id, turn);
    }
  }
  return placed;
};
