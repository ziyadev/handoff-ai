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
import type { BaseHealth } from "./baseHealth";
import { baseHealthFor } from "./baseHealth";
import type { CiCheck, CiProfile, CiVerdictResult } from "./ciRules";
import { checksHash, ciVerdict, SETTLE_MS } from "./ciRules";
import type { MergeMethod } from "./github";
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
import type { PrFile, PrReview } from "./mergeSafety";
import {
  fetchMergeableState,
  fetchPrFiles,
  fetchPrReviews,
  reviewRefusal,
  riskRefusal,
  settledBaseChecks,
  waivedCheckNames,
  waiverAllowed,
} from "./mergeSafety";
import { deleteBranch } from "./orchestratorGitTools";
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
// refuses; Bypass permissions merges without an approval; otherwise an
// approved, unused approval with purpose {kind: "merge", agent} given after
// the PR's latest push (in Bypass a stale one is ignored, never asked for
// again). Then, in every mode, in this order (githubMergeRefusal):
// 1. the PR is open and ready (not a draft);
// 2. reviews: no maintainer's latest review requests changes (unless a
//    person approved the merge after it) and no review feedback is unread
//    (mergeSafety.reviewRefusal);
// 3. risk: lockfiles, manifests, migrations, CI or root config, or a large
//    diff need a person's merge approval given after the latest push
//    (mergeSafety.riskRefusal);
// 4. CI (ciRules.ciVerdict): passing, or `none` (no CI), or an approval
//    that overrides CI; never within SETTLE_MS of the PR leaving draft. A
//    failing check stops blocking only when it also fails on the base branch
//    AND decision ci_scope names it exactly, under the repository's
//    `mergeWhenBaseRed` policy ("ask" = a person's merge approval too), and
//    never when nothing passing would be left.
// On success the PR card and link show merged, a `status` event says
// "merged PR #n" and the worker's session stops.

const MAX_APPROVALS = 20;
const MAX_PR_CARDS = 20;
/** Unread review feedback rows checked by the gate. */
const MAX_FEEDBACK_ROWS = 20;
const LEADING_AT = /^@+/u;
const MAX_FAILED_NAMES = 3;
/** Without a learned CI profile, zero checks on a commit this old is `none`. */
const UNPROFILED_NONE_AFTER_MS = 10 * 60_000;
/** note_decision key that records CI failures as out of scope. */
const CI_SCOPE_DECISION = "ci_scope";
/** mergeable_state values that mean the branch must be updated first. */
const OUT_OF_DATE = new Set(["behind", "dirty"]);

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
  "Merge a worker's pull request on GitHub (squash by default). Refused in Plan mode; in Bypass permissions call it directly (no approval needed for a clean PR); otherwise it needs an approved request_approval with purpose {kind: \"merge\", agent} given after the PR's latest push. In every mode the PR must be ready for review (mark_pr_ready first, then wait for CI on the ready PR), with CI finished and passing, no maintainer requesting changes, and no unread review comments. Lockfile, dependency, migration, CI-config or root-config changes and large diffs need a person's merge approval even in Bypass. A failing check stops blocking only when it also fails on the default branch and decision ci_scope names it exactly. Stops the worker's session afterwards.";

type ApprovalRow = Extract<Doc<"threadActivities">, { type: "approval" }>;
type PrCardState = "closed" | "draft" | "merged" | "open";
export type MergeWhenBaseRed = "allow_unrelated" | "ask" | "block";

export interface MergeApproval {
  id: Id<"threadActivities">;
  overrideCi: boolean;
  resolvedAt: number;
}

/** What the CI poll stored about the session's head (sessions.ci). */
export interface GateCi {
  checksHash?: string;
  readyAt?: number;
  settledAt?: number;
  since?: number;
}

export interface MergeGate {
  agentKey: string;
  approval: MergeApproval | null;
  /** CI health of the repository's default branch (baseHealth.ts). */
  baseHealth: BaseHealth;
  branch?: string;
  cardState?: PrCardState;
  ci?: GateCi;
  ciProfile?: CiProfile;
  mergeWhenBaseRed: MergeWhenBaseRed;
  pending: boolean;
  /** What the thread's permission mode says about merging. */
  policy: GateDecision;
  prNumber?: number;
  sessionId: Id<"sessions">;
  /** Review feedback rows not yet delivered to the lead. */
  undeliveredFeedback: boolean;
  /** Exact check names the thread's `ci_scope` decision waives. */
  waived: string[];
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

/** A live check as GitHub reports it (status may gain "skipped" later). */
export interface LiveCheck {
  key?: string;
  name: string;
  status: string;
}

export interface GithubMergeState {
  /** A person's merge approval (any permission mode), if one is unused. */
  approval: MergeApproval | null;
  /** The base branch's name, for messages. */
  baseBranch?: string;
  /** Names failing on the base branch (pre-existing); read only when needed. */
  baseFailing?: () => Promise<readonly string[]>;
  /** Bypass permissions: no approval is required to merge a clean PR. */
  bypass?: boolean;
  checks: readonly LiveCheck[];
  ci?: GateCi;
  ciProfile?: CiProfile;
  /** Committer time of the PR head (ms), when known. */
  headCommittedAt?: number;
  mergeWhenBaseRed?: MergeWhenBaseRed;
  now: number;
  number: number;
  pr: { draft: boolean; merged: boolean; state: "closed" | "open" };
  readFiles: () => Promise<PrFile[]>;
  readReviews: () => Promise<PrReview[]>;
  /** mark_pr_ready ran earlier in this same turn. */
  readyThisTurn?: boolean;
  undeliveredFeedback?: boolean;
  /** Exact check names the thread's `ci_scope` decision waives. */
  waived?: readonly string[];
}

const ciStatusOf = (status: string): CiCheck["status"] => {
  if (status === "failed" || status === "passed" || status === "skipped") {
    return status;
  }
  return "running";
};

/** Live checks in the CI rule's shape (unknown states count as running). */
export const toCiChecks = (checks: readonly LiveCheck[]): CiCheck[] =>
  checks.map((check) => ({
    name: check.name,
    status: ciStatusOf(check.status),
  }));

const quoted = (names: readonly string[]) =>
  names.map((name) => `\`${name}\``).join(", ");

const someNames = (names: readonly string[]) => {
  const shown = names.slice(0, MAX_FAILED_NAMES).join(", ");
  const more = names.length - MAX_FAILED_NAMES;
  return more > 0 ? `${shown} and ${more} more` : shown;
};

const readyRefusal = (pr: string) =>
  `${pr} was just marked ready; CI needs to run on the ready PR first. Call wait with on ci.`;

const pendingRefusal = (
  pr: string,
  checks: readonly CiCheck[],
  result: CiVerdictResult
) => {
  const running = checks
    .filter((check) => check.status === "running")
    .map((check) => check.name);
  const waitingOn = [...new Set([...result.missing, ...running])];
  const what =
    waitingOn.length > 0 ? someNames(waitingOn) : "the checks to settle";
  return `CI has not finished reporting on ${pr} (waiting on: ${what}). Call wait with on ci.`;
};

/** The verdict on the live checks, with what the CI poll stored about them. */
const liveVerdict = (
  state: GithubMergeState,
  checks: readonly CiCheck[],
  lastChangeAt: number | undefined
): CiVerdictResult => {
  const result = ciVerdict({
    checks,
    now: state.now,
    lastChangeAt,
    profile: state.ciProfile,
    firstSeenAt: state.ci?.since ?? state.headCommittedAt,
  });
  // No profile learned yet: zero checks counts as "no CI" only on a commit
  // old enough that any CI would have reported by now.
  const noEvidence = checks.every((check) => check.status === "skipped");
  const oldCommit =
    state.headCommittedAt !== undefined &&
    state.now - state.headCommittedAt >= UNPROFILED_NONE_AFTER_MS;
  if (
    !state.ciProfile &&
    result.verdict === "pending" &&
    noEvidence &&
    oldCommit
  ) {
    return { ...result, verdict: "none" };
  }
  return result;
};

const redBaseRefusal = (
  state: GithubMergeState,
  failed: readonly string[],
  unnamed: readonly string[]
) => {
  const pr = `PR #${state.number}`;
  const base = state.baseBranch ?? "the default branch";
  const lines = [
    `CI is failing on ${pr}: ${quoted(failed)}. ${quoted(failed)} also fail on ${base} (pre-existing). Do not retry the merge and do not have a worker fix them here.`,
  ];
  if (state.mergeWhenBaseRed === "block") {
    lines.push(
      `This repository blocks merges while ${base} is red: ask a person with request_human.`
    );
    return lines.join(" ");
  }
  lines.push(
    'Ask a person: request_human, or request_approval with purpose {kind: "merge", agent} if they should approve merging anyway.'
  );
  if (unnamed.length > 0) {
    lines.push(
      `Record them exactly in decision ci_scope (checks: ${JSON.stringify(unnamed)}) so the approval can waive them.`
    );
  }
  return lines.join(" ");
};

const failingRefusal = (
  state: GithubMergeState,
  failed: readonly string[],
  onBase: readonly string[]
) => {
  const pr = `PR #${state.number}`;
  const base = state.baseBranch ?? "the default branch";
  const preExisting =
    onBase.length > 0
      ? ` (${someNames(onBase)} also fail on ${base}; the others don't.)`
      : "";
  return state.bypass
    ? `CI is failing on ${pr} (${someNames(failed)}).${preExisting} If this thread's change caused it, delegate a fix and merge once it's green. A failure stops blocking only when it also fails on ${base} and decision ci_scope names it exactly (checks: [...], or in backticks). Otherwise say why it can't merge in one message.`
    : `CI is failing on ${pr} (${someNames(failed)}).${preExisting} Fix it first, or ask for a merge approval that explicitly overrides CI (overrideCi: true).`;
};

/**
 * A failing verdict: merge only when every failure is pre-existing on the
 * base branch, named exactly by ci_scope and allowed by the repository's
 * policy, with something still passing and nothing else pending.
 */
const failingCiRefusal = async (
  state: GithubMergeState,
  checks: readonly CiCheck[],
  result: CiVerdictResult,
  lastChangeAt: number | undefined,
  approval: MergeApproval | null
): Promise<string | null> => {
  const pr = `PR #${state.number}`;
  const { failed } = result;
  const baseFailing = new Set(
    state.baseFailing ? await state.baseFailing() : []
  );
  const onBase = failed.filter((name) => baseFailing.has(name));
  if (onBase.length < failed.length) {
    return failingRefusal(state, failed, onBase);
  }
  const waived = state.waived ?? [];
  const unnamed = failed.filter(
    (checkName) => !waiverAllowed({ checkName, waived })
  );
  const policy = state.mergeWhenBaseRed ?? "ask";
  const selfWaive = policy === "allow_unrelated" && state.bypass === true;
  const allowed =
    policy !== "block" &&
    unnamed.length === 0 &&
    (approval !== null || selfWaive);
  if (!allowed) {
    return redBaseRefusal(state, failed, unnamed);
  }
  const rest = checks.map(
    (check): CiCheck =>
      check.status === "failed" ? { ...check, status: "passed" } : check
  );
  const after = liveVerdict(state, rest, lastChangeAt);
  if (after.verdict === "pending") {
    return pendingRefusal(pr, rest, after);
  }
  const verified = checks.some((check) => check.status === "passed");
  if (!verified) {
    return `Every check on ${pr} is failing or waived, so nothing verifies this change. A person has to approve this merge (request_approval with purpose {kind: "merge", agent, overrideCi: true}).`;
  }
  return null;
};

const ciRefusal = async (
  state: GithubMergeState,
  approval: MergeApproval | null
): Promise<string | null> => {
  const pr = `PR #${state.number}`;
  const justReady =
    state.readyThisTurn === true ||
    (state.ci?.readyAt !== undefined &&
      state.now - state.ci.readyAt < SETTLE_MS);
  if (justReady) {
    return readyRefusal(pr);
  }
  if (approval?.overrideCi) {
    return null;
  }
  const checks = toCiChecks(state.checks);
  // Settled only when the CI poll saw this exact set and timed it.
  const lastChangeAt =
    state.ci?.checksHash === checksHash(checks)
      ? state.ci.settledAt
      : state.now;
  const result = liveVerdict(state, checks, lastChangeAt);
  switch (result.verdict) {
    case "passing":
    case "none":
      return null;
    case "pending":
      return pendingRefusal(pr, checks, result);
    default:
      return await failingCiRefusal(
        state,
        checks,
        result,
        lastChangeAt,
        approval
      );
  }
};

/** Refusals after reading the PR on GitHub (null = merge). */
export const githubMergeRefusal = async (
  state: GithubMergeState
): Promise<string | null> => {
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
  // push (or from before the switch to Bypass) is ignored, not a blocker.
  if (stale && !state.bypass) {
    return `The merge approval came before the latest push to ${pr}. Request a new one (purpose {kind: "merge", agent}).`;
  }
  /** A person's merge approval given after the latest push. */
  const fresh = stale ? null : state.approval;
  const review = await reviewRefusal({
    number: state.number,
    approval: state.approval,
    undeliveredFeedback: state.undeliveredFeedback === true,
    readReviews: state.readReviews,
  });
  if (review) {
    return review;
  }
  const risk = await riskRefusal({
    number: state.number,
    approval: fresh,
    readFiles: state.readFiles,
  });
  if (risk) {
    return risk;
  }
  return await ciRefusal(state, fresh);
};

/** Names failing on the base branch: stored health, else a live read. */
const baseFailingOf =
  (
    token: string,
    fullName: string,
    health: BaseHealth | undefined,
    branch: string | undefined
  ) =>
  async (): Promise<string[]> => {
    if (health && health.state !== "unknown") {
      return health.state === "red" ? health.failingChecks : [];
    }
    if (!branch) {
      return [];
    }
    const checks = await settledBaseChecks(token, fullName, branch);
    return checks
      .filter((check) => check.status === "failed")
      .map((check) => check.name);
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
    // Every permission mode, Bypass included: a person's approval waives
    // what Bypass alone can't (risk, a red base, a review).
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
    const feedback = await ctx.db
      .query("prFeedbackItems")
      .withIndex("by_sessionId_and_at", (q) => q.eq("sessionId", session._id))
      .order("desc")
      .take(MAX_FEEDBACK_ROWS);
    const repository = session.repositoryId
      ? await ctx.db.get("repositories", session.repositoryId)
      : null;
    const baseHealth: BaseHealth = repository
      ? await baseHealthFor(ctx, repository._id)
      : { state: "unknown", failingChecks: [] };
    const profile = repository?.ciProfile;
    const { ci } = session;
    return {
      agentKey: key,
      waived: waivedCheckNames(
        (thread.decisions ?? []).find(
          (decision) => decision.key === CI_SCOPE_DECISION
        )
      ),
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
      ci: ci
        ? {
            checksHash: ci.checksHash,
            readyAt: ci.readyAt,
            settledAt: ci.settledAt,
            since: ci.since,
          }
        : undefined,
      ciProfile: profile
        ? {
            checkNames: profile.checkNames,
            required: profile.required,
            hasCi: profile.hasCi,
          }
        : undefined,
      mergeWhenBaseRed: repository?.mergeWhenBaseRed ?? "ask",
      baseHealth,
      undeliveredFeedback: feedback.some(
        (row) => row.deliveredAt === undefined
      ),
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

/** Why GitHub refused the merge call (405 / 409), with the PR's state. */
const githubRefusalMessage = async (
  token: string,
  target: { defaultBranch?: string; fullName: string; number: number },
  error: GithubApiError
): Promise<string> => {
  const pr = `PR #${target.number}`;
  const { mergeableState, base } = await fetchMergeableState(
    token,
    target.fullName,
    target.number
  );
  const baseName = base ?? target.defaultBranch ?? "its base branch";
  if (mergeableState && OUT_OF_DATE.has(mergeableState)) {
    return `${pr} is out of date with ${baseName} (${mergeableState}). Use update_branch.`;
  }
  const state = mergeableState ? ` (mergeable state: ${mergeableState})` : "";
  return error.status === 409
    ? `${pr} got a new push while merging${state}; wait for its CI, then call merge_pull_request again.`
    : `GitHub refused to merge ${pr}${state}: ${error.message}`;
};

const gateCiValidator = v.object({
  checksHash: v.optional(v.string()),
  readyAt: v.optional(v.number()),
  settledAt: v.optional(v.number()),
  since: v.optional(v.number()),
});

/** Best effort: a merged PR's `handoff/` branch is deleted; failures are logged. */
const deleteMergedBranch = async (
  token: string,
  fullName: string,
  branch: string | undefined
) => {
  if (!branch?.startsWith("handoff/")) {
    return;
  }
  try {
    await deleteBranch(token, fullName, branch);
  } catch (error) {
    console.warn(
      `Deleting merged branch ${branch} of ${fullName} failed: ${toolErrorMessage(error)}`
    );
  }
};

/**
 * Checks the PR on GitHub (state, head time vs approval, reviews, risk, CI)
 * and merges it with the head sha pinned; records the merge.
 */
export const mergePullRequest = internalAction({
  args: {
    sessionId: v.id("sessions"),
    branch: v.optional(v.string()),
    /** A person's unused merge approval, in any permission mode. */
    approvalId: v.optional(v.id("threadActivities")),
    approvalResolvedAt: v.optional(v.number()),
    overrideCi: v.boolean(),
    /** Bypass permissions (no approval needed for a clean PR). */
    bypass: v.optional(v.boolean()),
    /** Exact check names the thread's `ci_scope` decision waives. */
    waived: v.optional(v.array(v.string())),
    ci: v.optional(gateCiValidator),
    ciProfile: v.optional(
      v.object({
        checkNames: v.array(v.string()),
        required: v.array(v.string()),
        hasCi: v.boolean(),
      })
    ),
    mergeWhenBaseRed: v.optional(
      v.union(
        v.literal("ask"),
        v.literal("block"),
        v.literal("allow_unrelated")
      )
    ),
    baseHealth: v.optional(
      v.object({
        state: v.union(
          v.literal("green"),
          v.literal("red"),
          v.literal("unknown")
        ),
        failingChecks: v.array(v.string()),
      })
    ),
    undeliveredFeedback: v.optional(v.boolean()),
    /** mark_pr_ready ran earlier in the same turn. */
    readyThisTurn: v.optional(v.boolean()),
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
    const refusal = await githubMergeRefusal({
      number: target.number,
      now: Date.now(),
      pr,
      checks,
      bypass: args.bypass,
      waived: args.waived,
      ci: args.ci,
      ciProfile: args.ciProfile,
      mergeWhenBaseRed: args.mergeWhenBaseRed,
      undeliveredFeedback: args.undeliveredFeedback,
      readyThisTurn: args.readyThisTurn,
      baseBranch: target.defaultBranch,
      baseFailing: baseFailingOf(
        token,
        target.fullName,
        args.baseHealth,
        target.defaultBranch
      ),
      readReviews: () => fetchPrReviews(token, target.fullName, target.number),
      readFiles: () => fetchPrFiles(token, target.fullName, target.number),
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
      if (
        error instanceof GithubApiError &&
        (error.status === 405 || error.status === 409)
      ) {
        throw mergeFailed(
          await githubRefusalMessage(token, target, error),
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
    await deleteMergedBranch(token, target.fullName, args.branch);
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
  // Read before recording this call: mark_pr_ready earlier in this turn.
  const readyThisTurn = options.turn.toolCalls.includes("mark_pr_ready");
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
    if (readyThisTurn && gate.prNumber !== undefined) {
      return { ok: false, error: readyRefusal(`PR #${gate.prNumber}`) };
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
        waived: gate.waived,
        ci: gate.ci,
        ciProfile: gate.ciProfile,
        mergeWhenBaseRed: gate.mergeWhenBaseRed,
        baseHealth: {
          state: gate.baseHealth.state,
          failingChecks: gate.baseHealth.failingChecks,
        },
        undeliveredFeedback: gate.undeliveredFeedback,
        readyThisTurn,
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
