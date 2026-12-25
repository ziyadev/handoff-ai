// What kind of task a thread is. Most run on a folder or repository (code:
// branches, PRs, merges). A thread with none is research or discussion: the
// agents look into something, post what they found and the task closes. The
// UI hides everything code-shaped for those. Pure.

/** `repo` of a thread or list row that has no folder or repository. */
export const NO_REPO = "No repository";

/** Tag shown on folderless tasks in lists, cards and the thread header. */
export const RESEARCH_TAG = "Research";

/** The composer's "no folder" choice (research / discussion). */
export const NO_FOLDER_LABEL = "No folder";

interface RepoFacts {
  /** UI rows: `NO_REPO` when there is none. */
  repo?: string;
  /** Convex rows. */
  repoFullName?: string | null;
  repositoryId?: string | null;
}

/** The thread runs on no folder or repository (research / discussion). */
export const isFolderless = (thread: RepoFacts): boolean => {
  if (thread.repo !== undefined) {
    return thread.repo === NO_REPO || thread.repo.length === 0;
  }
  return !(thread.repositoryId || thread.repoFullName);
};

const CLOSED = new Set(["done", "failed", "cancelled"]);

/** Done, failed or cancelled: no more work happens unless someone reopens it. */
export const isClosedStatus = (status: string): boolean => CLOSED.has(status);

/**
 * A list status's label. Folderless tasks never wait on a PR or a merge, so
 * "In review" reads as findings to look at.
 */
export const statusLabelFor = (
  status: string,
  label: string,
  folderless: boolean
): string => (folderless && status === "review" ? "Findings ready" : label);

interface TimelineEntry {
  authorId?: string;
  id: string;
  pending?: boolean;
  type: string;
}

/**
 * The agents' answer on a closed research task: the last message an agent
 * posted (or its last report). Undefined when no agent has said anything.
 */
export const findingsEntryId = (
  activities: readonly TimelineEntry[],
  isAgent: (authorId: string) => boolean
): string | undefined => {
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const entry = activities[index];
    if (entry.pending || entry.authorId === undefined) {
      continue;
    }
    const said = entry.type === "message" || entry.type === "report";
    if (said && isAgent(entry.authorId)) {
      return entry.id;
    }
  }
};
