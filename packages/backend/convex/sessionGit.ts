import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

// Which refs a session's run works on: the base branch, the work branch,
// and (later) the ref a new work branch starts from and extra refs to
// fetch (delegate `base` / `continue_branch`). Stub: filled in by
// workstream C2; today the repository's default branch and the session's
// own work branch.

export interface RunRepoRefs {
  branch: string;
  fetchRefs?: string[];
  startRef?: string;
  workBranch: string;
}

export const runRepoFor = async (
  _ctx: QueryCtx,
  input: {
    repository: Doc<"repositories">;
    session: Doc<"sessions">;
    thread: Doc<"threads">;
  }
): Promise<RunRepoRefs> => {
  const { repository, session, thread } = input;
  return await Promise.resolve({
    branch: repository.defaultBranch,
    workBranch:
      session.branch ?? `handoff/hnd-${thread.number}-${session.agentKey}`,
  });
};
