import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { GithubCheck, MergeMethod } from "./github";
import {
  GithubApiError,
  getBranchHead,
  getPullRequest,
  installationToken,
  listCommitChecks,
  MERGE_PERMISSIONS,
  mergePullRequest as mergeOnGithub,
  requireGithubAppConfig,
} from "./github";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { patchPrActivity, patchPrLinkState } from "./threadCi";
import { findAgent, leadKey, postEvent } from "./threadCore";
import { stopSession } from "./threadOps";
import type { GateDecision } from "./threadPermissions";
import {
  permissionGate,
  planModeRefusal,
  threadPermission,
} from "./threadPermissions";

// `merge_pull_request` (lead only): merges a worker's PR through the GitHub
// App. Gate: the thread's permission mode (threadPermissions.ts). Plan mode
// refuses; Bypass permissions (set on the thread or derived from the lead's
// autonomy) merges without an approval; otherwise an
// approved, unused approval with purpose {kind: "merge", agent} given after
// the PR's latest push. Always: the PR is ready (not a draft) and its CI
// isn't failing or still running unless the approval says `overrideCi`. On success the PR card and link
// show merged, a `status` event says "merged PR #n" and the worker's
// session stops.

const MAX_APPROVALS = 20;
const MAX_PR_CARDS = 20;
const LEADING_AT = /^@+/u;
const MAX_FAILED_NAMES = 3;

export const mergeToolSchema = z.object({
  agent: z
    .string()
    .min(1)
    .describe('The worker whose pull request to merge, e.g. "fixer".'),
  method: z
    .enum(["squash", "merge", "rebase"])
    .optional()
    .describe("Merge method; defaults to squash."),
});

export const MERGE_TOOL_DESCRIPTION =
  "Merge a worker's pull request on GitHub (squash by default). Refused in Plan mode; in Bypass permissions call it directly (no approval, don't ask); otherwise it needs an approved request_approval with purpose {kind: \"merge\", agent} given after the PR's latest push; the PR must be ready for review (mark_pr_ready first) with CI not failing. Stops the worker's session afterwards.";

type ApprovalRow = Extract<Doc<"threadActivities">, { type: "approval" }>;
type PrCardState = "closed" | "draft" | "merged" | "open";

export interface MergeApproval {
  id: Id<"threadActivities">;
  overrideCi: boolean;
  resolvedAt: number;
}

export interface MergeGate {
  agentKey: string;
  approval: MergeApproval | null;
  branch?: string;
  cardState?: PrCardState;
  pending: boolean;
  /** What the thread's permission mode says about merging. */
  policy: GateDecision;
  prNumber?: number;
  sessionId: Id<"sessions">;
}

const handleOf = (value: string) => value.trim().replace(LEADING_AT, "");

/** Whether an approval purpose is a merge approval for this worker. */
export const isMergeApproval = (purpose: unknown, agentKey: string) => {
  if (typeof purpose !== "object" || purpose === null) {
    return false;
  }
  const { kind, agent } = purpose as { agent?: unknown; kind?: unknown };
  return (
    kind === "merge" &&
    typeof agent === "string" &&
    handleOf(agent) === handleOf(agentKey)
  );
};

/** Refusals that need no GitHub call (null = go on). */
export const preMergeRefusal = (gate: MergeGate): string | null => {
  if (gate.policy === "refuse") {
    return planModeRefusal("merging");
  }
  const handle = gate.agentKey;
  if (gate.prNumber === undefined) {
    return `@${handle} has no pull request yet. Open one first.`;
  }
  const pr = `PR #${gate.prNumber}`;
  if (gate.cardState === "merged") {
    return `${pr} is already merged.`;
  }
  if (gate.cardState === "closed") {
    return `${pr} is closed; it can't be merged.`;
  }
  if (gate.cardState === "draft") {
    return `${pr} is a draft: call mark_pr_ready first (once CI passed), then merge.`;
  }
  if (!gate.approval && gate.policy === "approval") {
    return gate.pending
      ? "The merge approval is still pending (people see it above the composer). Call wait until someone answers, or call request_approval again to re-ask with fresh context."
      : `Merging needs its own approval: call request_approval with purpose {kind: "merge", agent: "${handle}"}, then wait. Approvals for other things don't count.`;
  }
  return null;
};

export interface GithubMergeState {
  /** Null = merging without one (Bypass permissions): CI must pass. */
  approval: MergeApproval | null;
  checks: readonly GithubCheck[];
  /** Committer time of the PR head (ms), when known. */
  headCommittedAt?: number;
  number: number;
  pr: { draft: boolean; merged: boolean; state: "closed" | "open" };
}

/** Refusals after reading the PR on GitHub (null = merge). */
export const githubMergeRefusal = (state: GithubMergeState): string | null => {
  const pr = `PR #${state.number}`;
  if (state.pr.merged) {
    return `${pr} is already merged.`;
  }
  if (state.pr.state === "closed") {
    return `${pr} is closed; it can't be merged.`;
  }
  if (state.pr.draft) {
    return `${pr} is a draft: call mark_pr_ready first (once CI passed), then merge.`;
  }
  if (
    state.approval &&
    state.headCommittedAt !== undefined &&
    state.approval.resolvedAt < state.headCommittedAt
  ) {
    return `The merge approval came before the latest push to ${pr}. Request a new one (purpose {kind: "merge", agent}).`;
  }
  if (state.approval?.overrideCi) {
    return null;
  }
  const failed = state.checks.filter((check) => check.status === "failed");
  if (failed.length > 0) {
    const names = failed
      .slice(0, MAX_FAILED_NAMES)
      .map((check) => check.name)
      .join(", ");
    return `CI is failing on ${pr} (${names}). Fix it first, or ask for a merge approval that explicitly overrides CI (overrideCi: true).`;
  }
  if (state.checks.some((check) => check.status === "running")) {
    return `CI is still running on ${pr}. Wait for it to finish, then merge.`;
  }
  return null;
};

// ---- Reads / writes -----------------------------------------------------------------

export const mergeGate = internalQuery({
  args: { threadId: v.id("threads"), agentKey: v.string() },
  handler: async (
    ctx,
    { threadId, agentKey }
  ): Promise<MergeGate | { error: string }> => {
    const key = handleOf(agentKey);
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return { error: "Thread not found." };
    }
    const lead = await ctx.db.get("orchestrators", thread.leadOrchestratorId);
    const policy = permissionGate(threadPermission(thread, lead), "merge");
    const agent = await findAgent(ctx, threadId, key);
    if (!agent) {
      return { error: `No agent @${key} on this thread.` };
    }
    const session = agent.sessionId
      ? await ctx.db.get("sessions", agent.sessionId)
      : null;
    if (!session) {
      return { error: `@${key} has no session (only workers have PRs).` };
    }
    const cards = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "pr")
      )
      .order("desc")
      .take(MAX_PR_CARDS);
    const card = cards.find(
      (row) => row.type === "pr" && row.number === session.prNumber
    );
    const approvals = (
      await ctx.db
        .query("threadActivities")
        .withIndex("by_threadId_and_type_and_at", (q) =>
          q.eq("threadId", threadId).eq("type", "approval")
        )
        .order("desc")
        .take(MAX_APPROVALS)
    ).filter(
      (row): row is ApprovalRow =>
        row.type === "approval" && isMergeApproval(row.purpose, key)
    );
    const approved = approvals.find(
      (row) => row.state === "approved" && row.consumedAt === undefined
    );
    const purpose = approved?.purpose as { overrideCi?: boolean } | undefined;
    return {
      agentKey: key,
      sessionId: session._id,
      prNumber: session.prNumber,
      branch: session.branch,
      cardState: card?.type === "pr" ? card.state : undefined,
      approval: approved
        ? {
            id: approved._id,
            resolvedAt: approved.resolvedAt ?? approved.at,
            overrideCi: purpose?.overrideCi === true,
          }
        : null,
      pending: approvals.some((row) => row.state === "pending"),
      policy,
    };
  },
});

/** The PR merged: approval used, card + link merged, event, session stopped. */
export const recordMerge = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    approvalId: v.optional(v.id("threadActivities")),
    actorKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, approvalId, actorKey }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const thread = session
      ? await ctx.db.get("threads", session.threadId)
      : null;
    if (!(session && thread) || session.prNumber === undefined) {
      return null;
    }
    if (approvalId) {
      const row = await ctx.db.get("threadActivities", approvalId);
      if (row?.type === "approval" && row.consumedAt === undefined) {
        await ctx.db.patch("threadActivities", approvalId, {
          consumedAt: Date.now(),
        });
      }
    }
    await patchPrActivity(ctx, session, { state: "merged" });
    await patchPrLinkState(ctx, thread._id, session.prNumber, "merged");
    const actor = actorKey ?? (await leadKey(ctx, thread));
    await postEvent(ctx, thread, {
      actorId: actor,
      kind: "status",
      text: `merged PR #${session.prNumber}`,
    });
    await stopSession(ctx, thread, session, actor);
    return null;
  },
});

const mergeFailed = (message: string, cause?: unknown) => {
  const failure = new ConvexError(`merge_pull_request: ${message}`);
  if (cause !== undefined) {
    failure.cause = cause;
  }
  return failure;
};

/**
 * Checks the PR on GitHub (draft, head time vs approval, CI) and merges it
 * with the head sha pinned; records the merge.
 */
export const mergePullRequest = internalAction({
  args: {
    sessionId: v.id("sessions"),
    branch: v.optional(v.string()),
    /** Absent = merging without an approval (Bypass permissions). */
    approvalId: v.optional(v.id("threadActivities")),
    approvalResolvedAt: v.optional(v.number()),
    overrideCi: v.boolean(),
    method: v.union(
      v.literal("squash"),
      v.literal("merge"),
      v.literal("rebase")
    ),
    actorKey: v.optional(v.string()),
  },
  returns: v.object({ number: v.number(), merged: v.boolean() }),
  handler: async (ctx, args): Promise<{ merged: boolean; number: number }> => {
    const target = await ctx.runQuery(internal.threadRuns.loadReadyTarget, {
      sessionId: args.sessionId,
    });
    if (!target.ok) {
      throw mergeFailed(target.error);
    }
    const token = await installationToken(
      requireGithubAppConfig(),
      target.installationId,
      { repositoryIds: [target.githubRepoId], permissions: MERGE_PERMISSIONS }
    );
    const pr = await getPullRequest(token, target.fullName, target.number);
    if (!pr) {
      throw mergeFailed(`PR #${target.number} wasn't found on GitHub.`);
    }
    const head = args.branch
      ? await getBranchHead(token, target.fullName, args.branch)
      : null;
    const checks = pr.headSha
      ? await listCommitChecks(token, target.fullName, pr.headSha)
      : [];
    const refusal = githubMergeRefusal({
      number: target.number,
      pr,
      checks,
      headCommittedAt:
        head && (!pr.headSha || head.sha === pr.headSha)
          ? head.committedAt
          : undefined,
      approval:
        args.approvalId && args.approvalResolvedAt !== undefined
          ? {
              id: args.approvalId,
              resolvedAt: args.approvalResolvedAt,
              overrideCi: args.overrideCi,
            }
          : null,
    });
    if (refusal) {
      throw mergeFailed(refusal);
    }
    try {
      await mergeOnGithub(token, target.fullName, target.number, {
        method: args.method as MergeMethod,
        sha: pr.headSha,
      });
    } catch (error) {
      if (error instanceof GithubApiError && error.status === 409) {
        throw mergeFailed(
          `PR #${target.number} got a new push while merging; check it and ask again.`,
          error
        );
      }
      throw mergeFailed(
        error instanceof Error ? error.message : "GitHub refused the merge.",
        error
      );
    }
    await ctx.runMutation(internal.orchestratorMerge.recordMerge, {
      sessionId: args.sessionId,
      approvalId: args.approvalId,
      actorKey: args.actorKey,
    });
    return { number: target.number, merged: true };
  },
});

// ---- Tool ------------------------------------------------------------------------------

export type MergeToolResult =
  | { error: string; ok: false }
  | { merged: true; number: number; ok: true };

export const runMergeTool = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof mergeToolSchema>
): Promise<MergeToolResult> => {
  options.turn.toolCalls.push("merge_pull_request");
  try {
    await options.report("Merging the pull request");
  } catch {
    // Best effort.
  }
  try {
    const gate: MergeGate | { error: string } = await ctx.runQuery(
      internal.orchestratorMerge.mergeGate,
      { threadId: options.threadId, agentKey: input.agent }
    );
    if ("error" in gate) {
      return { ok: false, error: gate.error };
    }
    const refusal = preMergeRefusal(gate);
    if (refusal) {
      return { ok: false, error: refusal };
    }
    const result = await ctx.runAction(
      internal.orchestratorMerge.mergePullRequest,
      {
        sessionId: gate.sessionId,
        branch: gate.branch,
        approvalId: gate.approval?.id,
        approvalResolvedAt: gate.approval?.resolvedAt,
        overrideCi: gate.approval?.overrideCi ?? false,
        method: input.method ?? "squash",
        actorKey: options.agentKey,
      }
    );
    return { ok: true, merged: true, number: result.number };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** The lead's merge tool (specialists don't merge). */
export const buildMergeTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions
): ToolSet =>
  options.agentKey
    ? {}
    : {
        merge_pull_request: aiTool({
          description: MERGE_TOOL_DESCRIPTION,
          inputSchema: mergeToolSchema,
          execute: async (input) => await runMergeTool(ctx, options, input),
        }),
      };
