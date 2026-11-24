import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import {
  GithubApiError,
  githubFetch,
  installationToken,
  repoPath,
  requireGithubAppConfig,
} from "./github";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import type { UpdateBranchTarget } from "./sessionGit";
import { patchPrActivity, patchPrLinkState } from "./threadCi";
import { leadKey, postEvent } from "./threadCore";
import { planModeRefusal } from "./threadPermissions";

// Orchestrator Git workflow tools (lead only), spread into the non-parked
// turn toolset (orchestratorAgent.buildTurnTools):
// - `update_branch`: brings a worker's pull request up to date with its base
//   by merging the base in (never a rebase: workers can't force-push).

const LEADING_AT = /^@+/u;
const UNKNOWN_RETRIES = 2;
const UNKNOWN_WAIT_MS = 2000;
const UPDATE_PERMISSIONS: Record<string, "read" | "write"> = {
  contents: "write",
  pull_requests: "write",
};
const UP_TO_DATE_STATES = new Set([
  "clean",
  "unstable",
  "has_hooks",
  "blocked",
]);

export const updateBranchSchema = z.object({
  agent: z
    .string()
    .min(1)
    .describe('The worker whose pull request to update, e.g. "fixer".'),
});

export const UPDATE_BRANCH_DESCRIPTION =
  "Bring a worker's pull request branch up to date with its base branch. Merges the base in on GitHub when there are no conflicts; otherwise sends the worker to resolve them. Never ask a worker to rebase.";

export interface PullState {
  baseRef?: string;
  headSha?: string;
  mergeableState?: string;
}

/** The GitHub calls `update_branch` makes; tests replace them. */
export interface GitHubOps {
  getPull: (
    token: string,
    fullName: string,
    number: number
  ) => Promise<PullState>;
  token: (target: {
    githubRepoId: number;
    installationId: number;
  }) => Promise<string>;
  /** True when GitHub accepted the update (202); false on 422. */
  updateBranch: (
    token: string,
    fullName: string,
    number: number,
    expectedHeadSha: string | undefined
  ) => Promise<boolean>;
  wait: (ms: number) => Promise<void>;
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};

export const defaultGitHubOps: GitHubOps = {
  token: async ({ githubRepoId, installationId }) =>
    await installationToken(requireGithubAppConfig(), installationId, {
      repositoryIds: [githubRepoId],
      permissions: UPDATE_PERMISSIONS,
    }),
  getPull: async (token, fullName, number) => {
    const raw = record(
      await githubFetch(`/repos/${repoPath(fullName)}/pulls/${number}`, token)
    );
    return {
      baseRef: text(record(raw.base).ref),
      headSha: text(record(raw.head).sha),
      mergeableState: text(raw.mergeable_state),
    };
  },
  updateBranch: async (token, fullName, number, expectedHeadSha) => {
    try {
      await githubFetch(
        `/repos/${repoPath(fullName)}/pulls/${number}/update-branch`,
        token,
        {
          method: "PUT",
          body: expectedHeadSha ? { expected_head_sha: expectedHeadSha } : {},
        }
      );
      return true;
    } catch (error) {
      if (error instanceof GithubApiError && error.status === 422) {
        return false;
      }
      throw error;
    }
  },
  wait: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

export type UpdateBranchResult =
  | { error: string; ok: false }
  | { note: string; ok: true; state: string };

/** GitHub computes `mergeable_state` lazily: ask again a moment later. */
const readSettledPull = async (
  ops: GitHubOps,
  token: string,
  target: { fullName: string; prNumber: number }
): Promise<PullState> => {
  let pull = await ops.getPull(token, target.fullName, target.prNumber);
  for (
    let attempt = 0;
    attempt < UNKNOWN_RETRIES && pull.mergeableState === "unknown";
    attempt += 1
  ) {
    // biome-ignore lint/performance/noAwaitInLoops: each read waits for GitHub to finish computing.
    await ops.wait(UNKNOWN_WAIT_MS);
    pull = await ops.getPull(token, target.fullName, target.prNumber);
  }
  return pull;
};

const mergeInstruction = (base: string) =>
  `The base branch \`${base}\` has changed and conflicts with your branch. It is already fetched as \`origin/${base}\`. Run \`git merge origin/${base}\` (do not rebase, do not force-push), resolve every conflict keeping both sides' intent, run the tests, and commit the merge.`;

const remoteBranchInstruction = (branch: string) =>
  `Your push of \`${branch}\` was rejected because the branch on GitHub has commits you don't have. Run \`git fetch origin ${branch}\` and \`git merge origin/${branch}\` (do not rebase, do not force-push), resolve every conflict keeping both sides' intent, run the tests, commit the merge and push.`;

/** Sends the worker to merge the base (or its own remote branch) in; says what happened. */
const sendWorker = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: {
    base: string;
    instruction?: string;
    key: string;
    sessionId: Id<"sessions">;
  },
  why: string
): Promise<UpdateBranchResult> => {
  const sent = await ctx.runMutation(internal.sessionGit.sendMergeInstruction, {
    sessionId: input.sessionId,
    text: input.instruction ?? mergeInstruction(input.base),
    authorKey: options.agentKey,
  });
  if (sent !== "sent") {
    return {
      ok: false,
      error: `${why} @${input.key} can't take a message right now (${sent}). Delegate to the role again; it continues on the same branch.`,
    };
  }
  return {
    ok: true,
    state: "dirty",
    note: `${why} Sent @${input.key} to resolve it. Call wait with on worker.`,
  };
};

/**
 * A diverged push on a session with a PR: the work branch's remote moved, so
 * merging the base on GitHub would not help. The worker merges its remote.
 */
const sendRemoteMerge = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: {
    key: string;
    sessionId: Id<"sessions">;
    target: { baseBranch: string; branch: string };
  }
): Promise<UpdateBranchResult> => {
  const { key, sessionId, target } = input;
  const result = await sendWorker(
    ctx,
    options,
    {
      key,
      sessionId,
      base: target.baseBranch,
      instruction: remoteBranchInstruction(target.branch),
    },
    `@${key}'s push of \`${target.branch}\` was refused: the branch on GitHub has newer commits.`
  );
  if (result.ok) {
    options.turn.actions.push(
      `Sent @${key} to merge origin/${target.branch} into its branch.`
    );
  }
  return result;
};

const refusalFor = (target: UpdateBranchTarget): string | null => {
  if (!target.ok) {
    return target.error;
  }
  if (target.planMode) {
    return planModeRefusal("updating a pull request branch");
  }
  return null;
};

export const runUpdateBranch = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof updateBranchSchema>,
  ops: GitHubOps = defaultGitHubOps
): Promise<UpdateBranchResult> => {
  options.turn.toolCalls.push("update_branch");
  const key = input.agent.trim().replace(LEADING_AT, "");
  try {
    const target: UpdateBranchTarget = await ctx.runQuery(
      internal.sessionGit.updateBranchTarget,
      { threadId: options.threadId, agentKey: key }
    );
    const refusal = refusalFor(target);
    if (refusal || !target.ok) {
      return { ok: false, error: refusal ?? "update_branch refused." };
    }
    const worker = { key, sessionId: target.sessionId };
    if (target.pushRefused && target.prNumber !== undefined) {
      return await sendRemoteMerge(ctx, options, { ...worker, target });
    }
    if (target.prNumber === undefined) {
      if (!target.pushRefused) {
        return {
          ok: false,
          error: `@${key} has no pull request yet: open a pull request first.`,
        };
      }
      return await sendWorker(
        ctx,
        options,
        { ...worker, base: target.baseBranch },
        `@${key}'s branch \`${target.branch}\` couldn't be pushed because \`${target.baseBranch}\` moved.`
      );
    }
    const token = await ops.token(target);
    const pull = await readSettledPull(ops, token, {
      fullName: target.fullName,
      prNumber: target.prNumber,
    });
    const base = pull.baseRef ?? target.baseBranch;
    const state = pull.mergeableState ?? "unknown";
    if (state === "behind") {
      const updated = await ops.updateBranch(
        token,
        target.fullName,
        target.prNumber,
        pull.headSha
      );
      if (updated) {
        await ctx.runMutation(internal.sessionGit.recordBranchUpdated, {
          sessionId: target.sessionId,
          headSha: pull.headSha,
        });
        options.turn.actions.push(
          `Merged ${base} into PR #${target.prNumber}'s branch.`
        );
        return {
          ok: true,
          state,
          note: `Merged ${base} into the branch on GitHub. CI will run again; call wait with on ci.`,
        };
      }
    }
    if (state === "behind" || state === "dirty") {
      const result = await sendWorker(
        ctx,
        options,
        { ...worker, base },
        `Conflicts with ${base}.`
      );
      if (result.ok) {
        options.turn.actions.push(
          `Sent @${key} to merge ${base} into PR #${target.prNumber}.`
        );
      }
      return result;
    }
    if (UP_TO_DATE_STATES.has(state)) {
      return {
        ok: true,
        state,
        note: `The branch is already up to date with ${base} (${state}).`,
      };
    }
    return {
      ok: false,
      error: `GitHub hasn't worked out PR #${target.prNumber}'s state yet (${state}). Try update_branch again in a moment.`,
    };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

export const buildGitTools = (
  ctx: ActionCtx,
  bridge: McpBridgeOptions
): ToolSet =>
  bridge.agentKey
    ? {}
    : {
        update_branch: aiTool({
          description: UPDATE_BRANCH_DESCRIPTION,
          inputSchema: updateBranchSchema,
          execute: async (input) => await runUpdateBranch(ctx, bridge, input),
        }),
      };

// ---- Branch cleanup --------------------------------------------------------------------------

const HANDOFF_BRANCH_PREFIX = "handoff/";
const CANCEL_PERMISSIONS: Record<string, "read" | "write"> = {
  contents: "write",
  pull_requests: "write",
};

/**
 * Deletes a `handoff/` branch on GitHub. A 404 (already gone) or 422 (the
 * repository deletes head branches itself) counts as success. Never touches
 * any other branch.
 */
export const deleteBranch = async (
  token: string,
  fullName: string,
  branch: string
): Promise<void> => {
  if (!branch.startsWith(HANDOFF_BRANCH_PREFIX)) {
    throw new Error(`Refusing to delete ${branch}: not a handoff/ branch.`);
  }
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  try {
    await githubFetch(
      `/repos/${repoPath(fullName)}/git/refs/heads/${ref}`,
      token,
      { method: "DELETE" }
    );
  } catch (error) {
    if (
      error instanceof GithubApiError &&
      (error.status === 404 || error.status === 422)
    ) {
      return;
    }
    throw error;
  }
};

// ---- Cancelled thread: close its draft PRs -----------------------------------------------------

export const loadCancelTarget = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.null(),
    v.object({
      number: v.number(),
      branch: v.optional(v.string()),
      fullName: v.string(),
      githubRepoId: v.number(),
      installationId: v.number(),
    })
  ),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const repository = session?.repositoryId
      ? await ctx.db.get("repositories", session.repositoryId)
      : null;
    const installation = repository
      ? await ctx.db.get("githubInstallations", repository.installationId)
      : null;
    if (!(session && repository && installation && session.prNumber)) {
      return null;
    }
    return {
      number: session.prNumber,
      branch: session.branch,
      fullName: repository.fullName,
      githubRepoId: repository.githubRepoId,
      installationId: installation.installationId,
    };
  },
});

export const markCancelledPrClosed = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const thread = session
      ? await ctx.db.get("threads", session.threadId)
      : null;
    if (!(session && thread) || session.prNumber === undefined) {
      return null;
    }
    await patchPrActivity(ctx, session, { state: "closed" });
    await patchPrLinkState(ctx, thread._id, session.prNumber, "closed");
    await postEvent(ctx, thread, {
      actorId: await leadKey(ctx, thread),
      kind: "status",
      text: `closed draft PR #${session.prNumber} because the thread was cancelled`,
    });
    return null;
  },
});

/** Comments on, closes and deletes the branch of a cancelled thread's draft PR. */
export const closeCancelledPullRequest = internalAction({
  args: { sessionId: v.id("sessions"), threadKey: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId, threadKey }) => {
    try {
      const target = await ctx.runQuery(
        internal.orchestratorGitTools.loadCancelTarget,
        { sessionId }
      );
      if (!target) {
        return null;
      }
      const token = await installationToken(
        requireGithubAppConfig(),
        target.installationId,
        {
          repositoryIds: [target.githubRepoId],
          permissions: CANCEL_PERMISSIONS,
        }
      );
      const repo = repoPath(target.fullName);
      await githubFetch(
        `/repos/${repo}/issues/${target.number}/comments`,
        token,
        {
          method: "POST",
          body: {
            body: `Closed by Handoff: thread ${threadKey} was cancelled.`,
          },
        }
      );
      await githubFetch(`/repos/${repo}/pulls/${target.number}`, token, {
        method: "PATCH",
        body: { state: "closed" },
      });
      await ctx.runMutation(
        internal.orchestratorGitTools.markCancelledPrClosed,
        {
          sessionId,
        }
      );
      if (target.branch?.startsWith(HANDOFF_BRANCH_PREFIX)) {
        await deleteBranch(token, target.fullName, target.branch);
      }
    } catch (error) {
      console.error(
        `Closing the draft PR of cancelled thread ${threadKey} failed: ${toolErrorMessage(error)}`
      );
    }
    return null;
  },
});
