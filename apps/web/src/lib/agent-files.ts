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
