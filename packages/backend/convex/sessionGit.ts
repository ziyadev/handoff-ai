import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { installationOf, isLocalRepository } from "./githubModel";
import { scheduleCiPoll } from "./threadCiPoll";
import { forwardToSession, leadKey, threadPermissionOf } from "./threadCore";
import { permissionGate } from "./threadPermissions";

// Which refs a session's run works on, and the reads and writes behind
// `update_branch` (orchestratorGitTools.ts).
// - `branch`: the base everything is compared against (the default branch).
// - `workBranch`: the session's branch (its own, or another worker's when it
//   continues that branch).
// - `startRef`: where a new work branch starts from (delegate `base`).
// - `fetchRefs`: refs the runtime fetches before the turn: every worker
//   branch of the thread, and the thread's pull requests.

export interface RunRepoRefs {
  branch: string;
  fetchRefs?: string[];
  startRef?: string;
  workBranch: string;
}

const MAX_FETCH_REFS = 20;
const MAX_THREAD_SESSIONS = 50;
const SAFE_REF = /^[A-Za-z0-9._/*-]+$/u;

/** The thread's pull requests, as `refs/pull/<n>/head`, lowest number first. */
const pullRefsOf = (sessions: Doc<"sessions">[]): string[] => {
  const numbers = new Set<number>();
  for (const row of sessions) {
    if (row.prNumber !== undefined) {
      numbers.add(row.prNumber);
    }
  }
  return [...numbers]
    .sort((a, b) => a - b)
    .map((number) => `refs/pull/${number}/head`);
};

export const runRepoFor = async (
  ctx: QueryCtx,
  input: {
    repository: Doc<"repositories">;
    session: Doc<"sessions">;
    thread: Doc<"threads">;
  }
): Promise<RunRepoRefs> => {
  const { repository, session, thread } = input;
  const workBranch =
    session.branch ?? `handoff/hnd-${thread.number}-${session.agentKey}`;
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", thread._id))
    .take(MAX_THREAD_SESSIONS);
  const fetchRefs = [
    `refs/heads/handoff/hnd-${thread.number}-*`,
    ...pullRefsOf(sessions),
  ]
    .filter((ref) => SAFE_REF.test(ref))
    .slice(0, MAX_FETCH_REFS);
  const startRef =
    session.baseRef && session.baseRef !== workBranch
      ? session.baseRef
      : undefined;
  return {
    branch: repository.defaultBranch,
    workBranch,
    fetchRefs,
    ...(startRef === undefined ? {} : { startRef }),
  };
};

// ---- update_branch ----------------------------------------------------------------------

const LEADING_AT = /^@+/u;

/** What `update_branch` needs to know about a worker's session. */
export type UpdateBranchTarget =
  | { error: string; ok: false }
  | {
      /** The default branch the pull request merges into (or work is based on). */
      baseBranch: string;
      branch: string;
      fullName: string;
      githubRepoId: number;
      installationId: number;
      ok: true;
      /** Plan only mode: no PR writes. */
      planMode: boolean;
      prNumber?: number;
      /** The last push was refused (`rejected` / `diverged`). */
      pushRefused: boolean;
      sessionId: Id<"sessions">;
    };

export const updateBranchTarget = internalQuery({
  args: { threadId: v.id("threads"), agentKey: v.string() },
  handler: async (ctx, { threadId, agentKey }): Promise<UpdateBranchTarget> => {
    const key = agentKey.trim().replace(LEADING_AT, "");
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return { ok: false, error: "Thread not found." };
    }
    const planMode =
      permissionGate(await threadPermissionOf(ctx, thread), "pull_request") ===
      "refuse";
    const agent = await ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) =>
        q.eq("threadId", threadId).eq("key", key)
      )
      .unique();
    if (!agent) {
      return { ok: false, error: `No agent @${key} on this thread.` };
    }
    const session = agent.sessionId
      ? await ctx.db.get("sessions", agent.sessionId)
      : null;
    if (!session) {
      return {
        ok: false,
        error: `@${key} has no session (only workers have pull requests).`,
      };
    }
    const repository = session.repositoryId
      ? await ctx.db.get("repositories", session.repositoryId)
      : null;
    if (repository && isLocalRepository(repository)) {
      return {
        ok: false,
        error: `${repository.fullName} is a local folder: message_worker @${key} to merge \`origin/${repository.defaultBranch}\` into its branch instead.`,
      };
    }
    const installation = await installationOf(ctx.db, repository);
    if (!(repository && installation)) {
      return {
        ok: false,
        error: "The session's repository isn't connected anymore.",
      };
    }
    const code = session.pushError?.code;
    return {
      ok: true,
      planMode,
      sessionId: session._id,
      branch: session.branch ?? `handoff/hnd-${thread.number}-${key}`,
      prNumber: session.prNumber,
      pushRefused: code === "rejected" || code === "diverged",
      baseBranch: repository.defaultBranch,
      fullName: repository.fullName,
      githubRepoId: installation.githubRepoId,
      installationId: installation.installationId,
    };
  },
});

/** GitHub merged the base into the PR branch: its CI runs again. */
export const recordBranchUpdated = internalMutation({
  args: { sessionId: v.id("sessions"), headSha: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { sessionId, headSha }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (session) {
      await scheduleCiPoll(ctx, session, headSha);
    }
    return null;
  },
});

/** Sends the worker the merge instruction as a follow-up (the lead's message). */
export const sendMergeInstruction = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    text: v.string(),
    authorKey: v.optional(v.string()),
  },
  returns: v.union(
    v.literal("ended"),
    v.literal("human-driving"),
    v.literal("not-started"),
    v.literal("paused"),
    v.literal("remote-control"),
    v.literal("sent")
  ),
  handler: async (ctx, { sessionId, text, authorKey }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session) {
      return "ended" as const;
    }
    const thread = await ctx.db.get("threads", session.threadId);
    const author = authorKey ?? (thread ? await leadKey(ctx, thread) : "lead");
    return await forwardToSession(ctx, session, { authorKey: author, text });
  },
});
