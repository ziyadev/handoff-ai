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
import {
  findAgent,
  leadKey,
  postEvent,
  threadPermissionOf,
} from "./threadCore";
import { stopSession } from "./threadOps";
import type { GateDecision } from "./threadPermissions";
import { permissionGate, planModeRefusal } from "./threadPermissions";

// `merge_pull_request` (lead only): merges a worker's PR through the GitHub
// App. Gate: the thread's permission mode (threadPermissions.ts). Plan mode
// refuses; Bypass permissions (the thread's override or the lead's default
// autonomy) merges without an approval; otherwise an
// approved, unused approval with purpose {kind: "merge", agent} given after
// the PR's latest push (in Bypass a stale one is ignored, never asked
// for again). Always: the PR is ready (not a draft) and its CI
// isn't failing or still running unless the approval says `overrideCi`. In
// Bypass permissions nobody is asked for an override: a failing check stops
// blocking only when the thread's `ci_scope` decision names it AND it fails
// on the default branch's head right now (pre-existing, checked on GitHub
// at merge time). On success the PR card and link
// show merged, a `status` event says "merged PR #n" and the worker's
// session stops.

const MAX_APPROVALS = 20;
const MAX_PR_CARDS = 20;
const LEADING_AT = /^@+/u;
const MAX_FAILED_NAMES = 3;
/** note_decision key that records CI failures as out of scope. */
const CI_SCOPE_DECISION = "ci_scope";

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
  "Merge a worker's pull request on GitHub (squash by default). Refused in Plan mode; in Bypass permissions call it directly (no approval, not even after a new push; don't ask, and never ask people to leave Bypass to merge); otherwise it needs an approved request_approval with purpose {kind: \"merge\", agent} given after the PR's latest push; the PR must be ready for review (mark_pr_ready first) with CI not failing (in Bypass permissions, a failing check named in decision ci_scope that also fails on the default branch doesn't block). Stops the worker's session afterwards.";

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
  /** The thread's `ci_scope` decision text (names out-of-scope checks). */
  ciScope?: string;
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
  /** Bypass permissions: never point at a person's CI override. */
  bypass?: boolean;
  checks: readonly GithubCheck[];
  /** The thread's `ci_scope` decision text (names out-of-scope checks). */
  ciScope?: string;
  /** Checks on the default branch's head (read only when they matter). */
  defaultBranchChecks?: readonly GithubCheck[];
  /** Committer time of the PR head (ms), when known. */
  headCommittedAt?: number;
  number: number;
  pr: { draft: boolean; merged: boolean; state: "closed" | "open" };
}

/** Whether the thread's `ci_scope` decision names this check. */
export const namedInCiScope = (
  check: GithubCheck,
  ciScope: string | undefined
): boolean => {
  const name = check.name.trim().toLowerCase();
  return (
    ciScope !== undefined &&
    name.length > 0 &&
    ciScope.toLowerCase().includes(name)
  );
};

/**
 * A failing check that is out of scope for the thread: `ci_scope` names it
 * and the same check fails on the default branch's head (pre-existing).
 */
export const isPreExistingFailure = (
  check: GithubCheck,
  ciScope: string | undefined,
  defaultBranchChecks: readonly GithubCheck[] | undefined
): boolean =>
  namedInCiScope(check, ciScope) &&
  (defaultBranchChecks ?? []).some(
    (other) => other.name === check.name && other.status === "failed"
  );

/** Checks on the default branch's head; none when it can't be read. */
const defaultBranchChecksOf = async (
  token: string,
  fullName: string,
  branch: string | undefined
): Promise<GithubCheck[]> => {
  if (!branch) {
    return [];
  }
  try {
    const head = await getBranchHead(token, fullName, branch);
    return head ? await listCommitChecks(token, fullName, head.sha) : [];
  } catch {
    // Unreadable = not verified: the failure keeps blocking.
    return [];
  }
};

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
  const stale =
    state.approval !== null &&
    state.headCommittedAt !== undefined &&
    state.approval.resolvedAt < state.headCommittedAt;
  // Bypass permissions needs no approval, so one left over from before a
  // push (or from before the switch to Bypass) is ignored, not a blocker:
  // approvals are off, so the agent couldn't file a fresh one anyway.
  if (stale && !state.bypass) {
    return `The merge approval came before the latest push to ${pr}. Request a new one (purpose {kind: "merge", agent}).`;
  }
  const approval = stale ? null : state.approval;
  if (approval?.overrideCi) {
    return null;
  }
  // Bypass sits on top of approvals: nobody is asked for an override, and
  // a failure the thread verified as pre-existing doesn't block.
  const failed = state.checks.filter(
    (check) =>
      check.status === "failed" &&
      !(
        state.bypass &&
        isPreExistingFailure(check, state.ciScope, state.defaultBranchChecks)
      )
  );
  if (failed.length > 0) {
    const names = failed
      .slice(0, MAX_FAILED_NAMES)
      .map((check) => check.name)
      .join(", ");
    return state.bypass
      ? `CI is failing on ${pr} (${names}). Don't merge it and don't ask for an approval (Bypass permissions). If this thread's change caused it, delegate a fix and merge once it's green. A failure stops blocking only when decision ci_scope names that check and it also fails on the default branch right now. Otherwise say why it can't merge in one message.`
      : `CI is failing on ${pr} (${names}). Fix it first, or ask for a merge approval that explicitly overrides CI (overrideCi: true).`;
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
    const policy = permissionGate(
      await threadPermissionOf(ctx, thread),
      "merge"
    );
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
      ciScope: (thread.decisions ?? []).find(
        (decision) => decision.key === CI_SCOPE_DECISION
      )?.text,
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
    /** Bypass permissions (no CI override from a person). */
    bypass: v.optional(v.boolean()),
    /** The thread's `ci_scope` decision text (names out-of-scope checks). */
    ciScope: v.optional(v.string()),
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
    // Bypass: a failure ci_scope names is pre-existing only if the default
    // branch fails it too, so read its checks just then.
    const needsDefaultBranch =
      args.bypass === true &&
      target.defaultBranch !== undefined &&
      checks.some(
        (check) =>
          check.status === "failed" && namedInCiScope(check, args.ciScope)
      );
    const defaultBranchChecks = needsDefaultBranch
      ? await defaultBranchChecksOf(
          token,
          target.fullName,
          target.defaultBranch
        )
      : undefined;
    const refusal = githubMergeRefusal({
      number: target.number,
      pr,
      checks,
      bypass: args.bypass,
      ciScope: args.ciScope,
      defaultBranchChecks,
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
          `PR #${target.number} got a new push while merging; wait for its CI, then call merge_pull_request again.`,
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
        bypass: gate.policy === "allow",
        ciScope: gate.ciScope,
        method: input.method ?? "squash",
        actorKey: options.agentKey,
      }
    );
    options.turn.actions.push(`Merged PR #${result.number}.`);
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
