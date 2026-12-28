import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";

// An agent's files (AGENT.md, MEMORY.md, USER.md, skills) as the web shows
// their changes: the thread's "updated itself" line and the Brain section.

export interface FileChange {
  _creationTime: number;
  _id: Id<"agentFileChanges">;
  actorName: string;
  after: string;
  before: string;
  label: string;
  ownerName: string;
  path: string;
  reason: string;
  self: boolean;
  undone: boolean;
}

/** "Video Researcher · updated AGENT.md" when it's a teammate's file. */
export const changeTitle = (change: FileChange, withOwner: boolean): string =>
  withOwner || !change.self
    ? `${change.ownerName} · ${change.label}`
    : change.label;

const HOUR_MS = 3_600_000;
const WEEK_MS = 7 * 24 * HOUR_MS;

/**
 * Changes per agent this past week ("Learned 3 things this week" on team
 * cards): `learnedThisWeek(now)` rounds to the hour so the query stays
 * cached. Match rows by `ownerKind` and `ownerId`.
 */
export const learnedThisWeek = (now: number) =>
  convexQuery(api.agentFiles.learnedSince, {
    since: Math.floor((now - WEEK_MS) / HOUR_MS) * HOUR_MS,
  });

/** "Learned 1 thing this week" / "Learned 4 things this week". */
export const learnedText = (count: number): string =>
  `Learned ${count} ${count === 1 ? "thing" : "things"} this week`;
