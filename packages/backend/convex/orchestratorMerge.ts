import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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
import { isDirectFolder, isLocalRepository } from "./githubModel";
import { mergeLocalBranchRequest } from "./harnessWorker";
import type { PrFile, PrReview } from "./mergeSafety";
import {
  baseFailingNames,
  fetchMergeableState,
  fetchPrFiles,
  fetchPrReviews,
  mergeApprovalsFor,
  reviewRefusal,
  riskRefusal,
  waivedCheckNames,
  waiverAllowed,
} from "./mergeSafety";
import { deleteBranch } from "./orchestratorGitTools";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { ensureCiPoll, patchPrActivity, patchPrLinkState } from "./threadCi";
import {
  findAgent,
  leadKey,
  postEvent,
  threadPermissionOf,
} from "./threadCore";
import { threadKey } from "./threadModel";
import { stopSession } from "./threadOps";
import type { GateDecision } from "./threadPermissions";
import { permissionGate, planModeRefusal } from "./threadPermissions";

// `merge_pull_request` (lead only): merges a worker's PR through the GitHub
// App. Gate: the thread's permission mode (threadPermissions.ts). Plan only mode
// refuses; Never ask mode merges without an approval; otherwise an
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
// 4. CI (ciRules.ciVerdict): passing, or `none` (no CI); never within
//    SETTLE_MS of the PR leaving draft. Without a person's approval a
//    failing check stops blocking only when it also fails on the base branch
//    AND decision ci_scope names it exactly, under the repository's
//    `mergeWhenBaseRed` policy, and never when nothing passing would be
//    left.
// One merge approval from a person, given after the latest push, covers
// every reason a person may override: failing CI (the branch's own or the
// base's, unless the repository blocks merges on a red base), no passing
// checks, expected checks that never report (running ones still block
// until STUCK_RUNNING_MS), risk flags, and a changes-requested review it
// came after. Whenever the gate says "wait with on ci" it makes sure the CI
// poll is running for the PR head (`watchCi`).
// On success the PR card and link show merged, a `status` event says
// "merged PR #n" and the worker's session stops.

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
/**
 * With a person's merge approval, a check still running this long after
 * CI started on the head stops blocking (stuck); before that it blocks.
 */
export const STUCK_RUNNING_MS = 30 * 60_000;
/** How every refusal that wants the lead to wait on CI ends. */
const WAIT_ON_CI = "Call wait with on ci.";
const MERGE_APPROVAL_ASK =
  'request_approval with purpose {kind: "merge", agent}';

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
  "Merge a worker's pull request on GitHub (squash by default). Refused in Plan only mode; in Never ask mode call it directly (no approval needed for a clean PR); otherwise it needs an approved request_approval with purpose {kind: \"merge\", agent} given after the PR's latest push. In every mode the PR must be ready for review (mark_pr_ready first, then wait for CI on the ready PR), with CI finished and passing, no maintainer requesting changes, and no unread review comments. Lockfile, dependency, migration, CI-config or root-config changes and large diffs need a person's merge approval even in Never ask mode. Without one, a failing check stops blocking only when it also fails on the default branch and decision ci_scope names it exactly. One person's merge approval given after the latest push covers every override (failing or never-reporting CI, no passing checks, risk, a red base, a changes-requested review before it): don't ask twice. Stops the worker's session afterwards.";

type PrCardState = "closed" | "draft" | "merged" | "open";
export type MergeWhenBaseRed = "allow_unrelated" | "ask" | "block";

export interface MergeApproval {
  id: Id<"threadActivities">;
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
      ? "The merge approval is still pending (people see it above the composer). Call wait with on approval until someone answers; asking again for the same PR head returns the same card."
      : `Merging needs its own approval: call request_approval with purpose {kind: "merge", agent: "${handle}"}, then wait. Approvals for other things don't count. One merge approval covers failing CI, risk and a red base too.`;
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
  /** Never ask mode: no approval is required to merge a clean PR. */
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
  `${pr} was just marked ready; CI needs to run on the ready PR first. ${WAIT_ON_CI}`;

/** Whether a refusal tells the lead to wait on CI (so CI must be watched). */
export const wantsCiWait = (refusal: string | null): boolean =>
  refusal?.endsWith(WAIT_ON_CI) === true;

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
  return `CI has not finished reporting on ${pr} (waiting on: ${what}). ${WAIT_ON_CI}`;
};

/** When CI started on this head, as the verdict's clock reads it. */
const ciStartOf = (state: GithubMergeState) =>
  state.ci?.since ?? state.headCommittedAt;

/**
 * With a person's approval, pending CI stops blocking when nothing is
 * actually running (only expected checks that never reported, or a set not
 * yet timed as settled), or when checks have run past STUCK_RUNNING_MS.
 */
const approvalCoversPending = (
  state: GithubMergeState,
  checks: readonly CiCheck[]
): boolean => {
  const running = checks.some((check) => check.status === "running");
  if (!running) {
    return true;
  }
  const start = ciStartOf(state);
  return start !== undefined && state.now - start >= STUCK_RUNNING_MS;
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
    firstSeenAt: ciStartOf(state),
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
    `Ask a person: request_human, or ${MERGE_APPROVAL_ASK} if they should approve merging anyway (one approval covers it).`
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
      ? ` (${someNames(onBase)} also ${onBase.length === 1 ? "fails" : "fail"} on ${base}, pre-existing; the others are this branch's.)`
      : "";
  return state.bypass
    ? `CI is failing on ${pr} (${someNames(failed)}).${preExisting} If this thread's change caused it, delegate a fix and merge once it's green. A failure stops blocking only when it also fails on ${base} and decision ci_scope names it exactly (checks: [...], or in backticks). Otherwise say why it can't merge in one message.`
    : `CI is failing on ${pr} (${someNames(failed)}).${preExisting} Fix it first, or ask a person to approve merging anyway (${MERGE_APPROVAL_ASK}).`;
};

/**
 * A failing verdict with a person's fresh merge approval: it covers every
 * failure (the branch's own and pre-existing ones) unless the repository
 * blocks merges while the base is red and a failure is on the base; checks
 * still running block until stuck.
 */
const approvedFailingRefusal = (
  state: GithubMergeState,
  checks: readonly CiCheck[],
  failed: readonly string[],
  onBase: readonly string[]
): string | null => {
  if (state.mergeWhenBaseRed === "block" && onBase.length > 0) {
    return redBaseRefusal(state, onBase, []);
  }
  if (approvalCoversPending(state, checks)) {
    return null;
  }
  const rest = checks.map(
    (check): CiCheck =>
      failed.includes(check.name) ? { ...check, status: "passed" } : check
  );
  return pendingRefusal(
    `PR #${state.number}`,
    rest,
    liveVerdict(state, rest, state.now)
  );
};

/**
 * A failing verdict. With a person's fresh merge approval see
 * `approvedFailingRefusal`. Without one, merge only when every failure is
 * pre-existing on the base branch, named exactly by ci_scope and allowed by
 * the repository's policy, with something still passing and nothing else
 * pending.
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
  if (approval) {
    return approvedFailingRefusal(state, checks, failed, onBase);
  }
  if (onBase.length < failed.length) {
    return failingRefusal(state, failed, onBase);
  }
  const waived = state.waived ?? [];
  const unnamed = failed.filter(
    (checkName) => !waiverAllowed({ checkName, waived })
  );
  const policy = state.mergeWhenBaseRed ?? "ask";
  const selfWaive = policy === "allow_unrelated" && state.bypass === true;
  if (!(policy !== "block" && unnamed.length === 0 && selfWaive)) {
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
    return `Every check on ${pr} is failing or waived, so nothing verifies this change. A person has to approve this merge (${MERGE_APPROVAL_ASK}).`;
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
      return approval && approvalCoversPending(state, checks)
        ? null
        : pendingRefusal(pr, checks, result);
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
  // Never ask mode needs no approval, so one left over from before a
  // push (or from before the switch to Bypass) is ignored, not a blocker.
  if (stale && !state.bypass) {
    return `The merge approval came before the latest push to ${pr}. Request a new one (purpose {kind: "merge", agent}).`;
  }
  /** A person's merge approval given after the latest push. */
  const fresh = stale ? null : state.approval;
  const review = await reviewRefusal({
    number: state.number,
    approval: fresh,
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

/** Names failing on the base branch (mergeSafety.baseFailingNames). */
const baseFailingOf =
  (
    token: string,
    fullName: string,
    health: BaseHealth | undefined,
    branch: string | undefined
  ) =>
  async (): Promise<string[]> =>
    await baseFailingNames({
      token,
      fullName,
      branch,
      health,
      now: Date.now(),
    });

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
    const approvals = await mergeApprovalsFor(ctx, threadId, key);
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
      approval: approvals.approved,
      pending: approvals.pending,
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

/**
 * The merge gate said "wait with on ci": make sure the CI poll is running
 * for the PR head it read (threadCi.ensureCiPoll), so that wait is valid.
 */
export const watchCi = internalMutation({
  args: { sessionId: v.id("sessions"), headSha: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { sessionId, headSha }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (session) {
      await ensureCiPoll(ctx, session, headSha);
    }
    return null;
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

/** Merges with the head sha pinned; GitHub's refusals become tool errors. */
const mergeHeadOnGithub = async (
  token: string,
  target: { defaultBranch?: string; fullName: string; number: number },
  options: { method: MergeMethod; sha?: string }
) => {
  try {
    await mergeOnGithub(token, target.fullName, target.number, options);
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
    /** Never ask mode (no approval needed for a clean PR). */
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
        checkedAt: v.optional(v.number()),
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
          ? { id: args.approvalId, resolvedAt: args.approvalResolvedAt }
          : null,
    });
    if (refusal) {
      if (wantsCiWait(refusal)) {
        await ctx.runMutation(internal.orchestratorMerge.watchCi, {
          sessionId: args.sessionId,
          ...(pr.headSha ? { headSha: pr.headSha } : {}),
        });
      }
      throw mergeFailed(refusal);
    }
    await mergeHeadOnGithub(token, target, {
      method: args.method as MergeMethod,
      sha: pr.headSha,
    });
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
  options.report("Merging the pull request");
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
        bypass: gate.policy === "allow",
        waived: gate.waived,
        ci: gate.ci,
        ciProfile: gate.ciProfile,
        mergeWhenBaseRed: gate.mergeWhenBaseRed,
        baseHealth: {
          state: gate.baseHealth.state,
          failingChecks: gate.baseHealth.failingChecks,
          ...(gate.baseHealth.checkedAt === undefined
            ? {}
            : { checkedAt: gate.baseHealth.checkedAt }),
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

// ---- Local folders (desktop app): merge_local_branch -----------------------------------
// A local repository has no pull requests and no CI: the lead merges a
// worker's pushed `handoff/` branch into the base branch in the user's
// folder through the local runtime (packages/runtime local/local-repos.ts):
// in place when the base is checked out and clean, else in a temporary
// worktree; refused while the checked-out base has uncommitted changes.
// Gate: Plan only refuses; Never ask merges directly; otherwise an
// approved request_approval {kind: "merge", agent}.

export const localMergeToolSchema = z.object({
  agent: z
    .string()
    .min(1)
    .describe('The worker whose branch to merge, e.g. "fixer".'),
});

export const LOCAL_MERGE_TOOL_DESCRIPTION =
  "Merge a worker's pushed branch into the default branch of a local folder repository (desktop app; local folders have no pull requests or CI). Merges in the user's folder with a merge commit; refused while the default branch is checked out there with uncommitted changes, and on conflicts (nothing is changed then). Refused in Plan only mode; in Never ask mode call it directly; otherwise it needs an approved request_approval with purpose {kind: \"merge\", agent}. Read the diff first. Stops the worker's session afterwards.";

export type LocalMergeGate =
  | { error: string }
  | {
      agentKey: string;
      approval: MergeApproval | null;
      base: string;
      branch: string;
      fullName: string;
      localPath: string;
      pending: boolean;
      policy: GateDecision;
      sessionId: Id<"sessions">;
      threadKey: string;
    };

export const localMergeGate = internalQuery({
  args: { threadId: v.id("threads"), agentKey: v.string() },
  handler: async (ctx, { threadId, agentKey }): Promise<LocalMergeGate> => {
    const key = handleOf(agentKey);
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return { error: "Thread not found." };
    }
    const agent = await findAgent(ctx, threadId, key);
    const session = agent?.sessionId
      ? await ctx.db.get("sessions", agent.sessionId)
      : null;
    if (!session) {
      return { error: `@${key} has no session on this thread.` };
    }
    const repository = session.repositoryId
      ? await ctx.db.get("repositories", session.repositoryId)
      : null;
    if (!repository) {
      return { error: "The session's repository was removed." };
    }
    if (isDirectFolder(repository)) {
      return {
        error: `${repository.fullName} is a plain folder: workers change it directly, so their changes are already there. Nothing to merge.`,
      };
    }
    if (!(isLocalRepository(repository) && repository.localPath)) {
      return {
        error: `${repository.fullName} is on GitHub: open a pull request (open_pull_request) and merge it with merge_pull_request instead.`,
      };
    }
    if (!session.branch) {
      return {
        error: `@${key} has no branch yet. Wait for its first turn to finish.`,
      };
    }
    const approvals = await mergeApprovalsFor(ctx, threadId, key);
    return {
      agentKey: key,
      sessionId: session._id,
      branch: session.branch,
      base: repository.defaultBranch,
      fullName: repository.fullName,
      localPath: repository.localPath,
      threadKey: threadKey(thread.number),
      policy: permissionGate(await threadPermissionOf(ctx, thread), "merge"),
      approval: approvals.approved,
      pending: approvals.pending,
    };
  },
});

/** The branch merged locally: approval used, event, session stopped. */
export const recordLocalMerge = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    text: v.string(),
    approvalId: v.optional(v.id("threadActivities")),
    actorKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, text, approvalId, actorKey }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const thread = session
      ? await ctx.db.get("threads", session.threadId)
      : null;
    if (!(session && thread)) {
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
    const actor = actorKey ?? (await leadKey(ctx, thread));
    await postEvent(ctx, thread, { actorId: actor, kind: "status", text });
    await stopSession(ctx, thread, session, actor);
    return null;
  },
});

/** Refusals before the runtime is called (null = go on). */
export const preLocalMergeRefusal = (
  gate: Exclude<LocalMergeGate, { error: string }>
): string | null => {
  if (gate.policy === "refuse") {
    return planModeRefusal("merging");
  }
  if (!gate.approval && gate.policy === "approval") {
    return gate.pending
      ? "The merge approval is still pending (people see it above the composer). Call wait with on approval until someone answers."
      : `Merging into the user's folder needs its own approval: call request_approval with purpose {kind: "merge", agent: "${gate.agentKey}"}, then wait. Approvals for other things don't count.`;
  }
  return null;
};

export type LocalMergeToolResult =
  | { error: string; ok: false }
  | { merged: true; ok: true; result: string };

export const runLocalMergeTool = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof localMergeToolSchema>
): Promise<LocalMergeToolResult> => {
  options.turn.toolCalls.push("merge_local_branch");
  options.report("Merging the branch");
  try {
    const gate: LocalMergeGate = await ctx.runQuery(
      internal.orchestratorMerge.localMergeGate,
      { threadId: options.threadId, agentKey: input.agent }
    );
    if ("error" in gate) {
      return { ok: false, error: gate.error };
    }
    const refusal = preLocalMergeRefusal(gate);
    if (refusal) {
      return { ok: false, error: refusal };
    }
    const merged = await mergeLocalBranchRequest({
      path: gate.localPath,
      branch: gate.branch,
      base: gate.base,
      message: `Merge ${gate.branch} (${gate.threadKey})`,
    });
    if (!merged.ok) {
      return {
        ok: false,
        error:
          merged.code === "conflict"
            ? `${merged.message} Have @${gate.agentKey} merge \`origin/${gate.base}\` into its branch and resolve them (message_worker), then merge again.`
            : merged.message,
      };
    }
    const text = merged.alreadyMerged
      ? `\`${gate.branch}\` was already merged into \`${gate.base}\` in ${gate.localPath}`
      : `merged \`${gate.branch}\` into \`${gate.base}\` in ${gate.localPath} (${merged.commitSha.slice(0, 7)})`;
    await ctx.runMutation(internal.orchestratorMerge.recordLocalMerge, {
      sessionId: gate.sessionId,
      text,
      approvalId: gate.approval?.id,
      actorKey: options.agentKey,
    });
    options.turn.actions.push(
      `Merged ${gate.branch} into ${gate.base} in the local folder.`
    );
    return { ok: true, merged: true, result: text };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** Which merge tools a turn gets, by the workspace's repository kinds. */
export interface MergeToolKinds {
  /** Any GitHub repository: merge_pull_request. */
  github: boolean;
  /** Any local folder (desktop app): merge_local_branch. */
  local: boolean;
}

/** The lead's merge tools (specialists don't merge). */
export const buildMergeTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  kinds: MergeToolKinds = { github: true, local: false }
): ToolSet => {
  if (options.agentKey) {
    return {};
  }
  return {
    ...(kinds.github
      ? {
          merge_pull_request: aiTool({
            description: MERGE_TOOL_DESCRIPTION,
            inputSchema: mergeToolSchema,
            execute: async (input) => await runMergeTool(ctx, options, input),
          }),
        }
      : {}),
    ...(kinds.local
      ? {
          merge_local_branch: aiTool({
            description: LOCAL_MERGE_TOOL_DESCRIPTION,
            inputSchema: localMergeToolSchema,
            execute: async (input) =>
              await runLocalMergeTool(ctx, options, input),
          }),
        }
      : {}),
  };
};
