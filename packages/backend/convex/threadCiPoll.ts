import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { CiCheck } from "./ciRules";
import { checksHash, ciVerdict } from "./ciRules";
import type { GithubCheck, GithubPullRequestState } from "./github";
import {
  getBranchHead,
  getPullRequest,
  installationToken,
  listCommitChecks,
  requireGithubAppConfig,
  STATUSES_UNREADABLE_KEY,
} from "./github";
import { wakeOwner } from "./orchestratorWake";
import type { PrSnapshot } from "./threadCi";
import {
  announceCiRunning,
  applyPrSnapshot,
  ciEnded,
  ciNoticeThread,
  notifyCiOutcome,
  notifyNoCiAfterReady,
  notifyStatusesUnreadable,
  patchPrActivity,
  replaceRuns,
  settlingAfterReady,
} from "./threadCi";
import { postEvent } from "./threadCore";
import type { SessionCi } from "./threadModel";
import { CLOSED_THREAD_STATUSES } from "./threadModel";

// The CI poll (docs/threads-runtime-design.md, Triggers 5), the one code
// path that decides a session's CI outcome; webhooks only (re)start it.
// After a push, a PR opening, a completed-run webhook or the PR leaving
// draft, the session's branch is polled: the head commit's check runs and
// commit statuses become `sessionChecks` and the PR card's checks; the
// check set's fingerprint and when it last changed are stored for the merge
// gate (`ci.checksHash`, `ci.settledAt`), and ciRules.ciVerdict decides:
// passing wakes the owning orchestrator once and ends the poll, failing
// wakes it at once and keeps the card current until every check is done,
// none (no check ran for the head) ends quietly (with one wake when the PR
// left draft: the lead may be waiting on CI), pending polls again. For
// SETTLE_MS after the PR leaves draft (`ci.readyAt`) every verdict reads
// as pending, so the lead is woken only once the merge gate's wait after
// "ready" is over. A
// closed thread or a merged or closed PR ends the poll. Every
// 30-60 s for 30 minutes, then every 5 minutes up to 6 hours with one line
// on the thread; at the end, or after 15 minutes without a successful read,
// the owner is woken (`ci-timeout`) to decide.

/** Delay between polls once CI is slow, or failing with checks still running. */
export const SLOW_INTERVAL_MS = 5 * 60_000;
const BASE_INTERVAL_MS = 30_000;
const MAX_INTERVAL_MS = 60_000;
const BACKOFF = 1.5;
/** The fast window: polls back off from 30 s to 60 s. */
export const POLL_MAX_MS = 30 * 60_000;
/** The slow window ends (and the owner decides) this long after the poll started. */
export const SLOW_POLL_MAX_MS = 6 * 60 * 60_000;
/** No successful read of the branch for this long ends the poll. */
export const UNREADABLE_MAX_MS = 15 * 60_000;

/** What the poll reads: the branch, its check runs and statuses, the PR. */
const CI_POLL_PERMISSIONS: Record<string, "read"> = {
  checks: "read",
  contents: "read",
  pull_requests: "read",
  statuses: "read",
};

/** Delay before poll `attempt` (0-based): 30 s, 45 s, then 60 s. */
export const pollDelay = (attempt: number) =>
  Math.min(MAX_INTERVAL_MS, Math.round(BASE_INTERVAL_MS * BACKOFF ** attempt));

// Implemented in threadCi.ts (the webhook path restarts the poll too).
export { FIRST_POLL_MS, scheduleCiPoll } from "./threadCi";

const pollTargetValidator = v.union(
  v.null(),
  v.object({
    fullName: v.string(),
    githubRepoId: v.number(),
    installationId: v.number(),
    branch: v.string(),
    prNumber: v.optional(v.number()),
  })
);

/** What the poll needs (null when this poll chain is retired). */
export const pollTarget = internalQuery({
  args: { sessionId: v.id("sessions"), seq: v.number() },
  returns: pollTargetValidator,
  handler: async (ctx, { sessionId, seq }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (
      !session?.branch ||
      session.ci?.seq !== seq ||
      session.ci.state !== "polling"
    ) {
      return null;
    }
    const repository = session.repositoryId
      ? await ctx.db.get("repositories", session.repositoryId)
      : null;
    const installation = repository
      ? await ctx.db.get("githubInstallations", repository.installationId)
      : null;
    if (!(repository && installation)) {
      return null;
    }
    return {
      fullName: repository.fullName,
      githubRepoId: repository.githubRepoId,
      installationId: installation.installationId,
      branch: session.branch,
      prNumber: session.prNumber,
    };
  },
});

const checkValidator = v.object({
  key: v.string(),
  name: v.string(),
  status: v.union(
    v.literal("failed"),
    v.literal("passed"),
    v.literal("running"),
    v.literal("skipped")
  ),
});

const prSnapshotValidator = v.object({
  additions: v.number(),
  deletions: v.number(),
  files: v.number(),
  title: v.string(),
  state: v.union(
    v.literal("draft"),
    v.literal("open"),
    v.literal("merged"),
    v.literal("closed")
  ),
});

export const toPrSnapshot = (pr: GithubPullRequestState): PrSnapshot => {
  let state: PrSnapshot["state"] = pr.draft ? "draft" : "open";
  if (pr.merged) {
    state = "merged";
  } else if (pr.state === "closed") {
    state = "closed";
  }
  return {
    additions: pr.additions,
    deletions: pr.deletions,
    files: pr.changedFiles,
    title: pr.title,
    state,
  };
};

export type PollOutcome =
  | "complete"
  | "continue"
  | "none"
  | "stale"
  | "timeout";

const MAX_RUNNING_ROWS = 50;
const MAX_RUNNING_SHOWN = 8;
const HOUR_MS = 60 * 60_000;

/** "6 hours", "1 hour", "15 minutes". */
export const durationText = (ms: number): string => {
  const hours = ms / HOUR_MS;
  if (Number.isInteger(hours)) {
    return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  const minutes = Math.round(ms / 60_000);
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
};

const DECIDE_LINE =
  "Decide: wait longer with wait on timer, or ask a person with request_human.";

/**
 * The thread to tell about this session's CI: its PR is still open (or it
 * has none yet) and the thread isn't closed. Null otherwise.
 */
const ciWakeThread = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<Doc<"threads"> | null> => {
  if (session.prNumber !== undefined) {
    return await ciNoticeThread(ctx, session);
  }
  const thread = await ctx.db.get("threads", session.threadId);
  return thread && !CLOSED_THREAD_STATUSES.has(thread.status) ? thread : null;
};

/** Names of the session's checks still running at the last read. */
const runningNames = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">
): Promise<string[]> => {
  const rows = await ctx.db
    .query("sessionChecks")
    .withIndex("by_sessionId_and_runKey", (q) => q.eq("sessionId", sessionId))
    .take(MAX_RUNNING_ROWS);
  return [
    ...new Set(
      rows.filter((row) => row.status === "running").map((row) => row.name)
    ),
  ];
};

/**
 * The poll gave up: one line on the thread (open PR, open thread) and a
 * `ci-timeout` wake so the owner decides what to do: CI didn't finish in
 * the slow window, or the branch couldn't be read for 15 minutes.
 */
const timeOut = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  reason: { error?: string; unreadable: boolean }
) => {
  const thread = await ciWakeThread(ctx, session);
  if (!thread) {
    return;
  }
  if (session.prNumber !== undefined) {
    const pr = `PR #${session.prNumber}`;
    await postEvent(ctx, thread, {
      kind: "status",
      text: reason.unreadable
        ? `couldn't read CI status for ${pr}; stopped watching it`
        : `CI on ${pr} didn't finish within ${durationText(SLOW_POLL_MAX_MS)}; stopped watching it`,
    });
  }
  const branch = session.branch ?? "its branch";
  let text = `CI status for ${branch} could not be read for ${durationText(UNREADABLE_MAX_MS)} (${reason.error ?? "no response from GitHub"}).`;
  if (!reason.unreadable) {
    const running = await runningNames(ctx, session._id);
    const shown = running.slice(0, MAX_RUNNING_SHOWN).join(", ");
    text = `CI on ${branch} did not finish in ${durationText(SLOW_POLL_MAX_MS)}${shown ? ` (still running: ${shown})` : ""}.`;
  }
  await wakeOwner(ctx, session.threadId, session.agentKey, {
    kind: "ci-timeout",
    text: `${text} ${DECIDE_LINE}`,
    payload: {
      sessionId: session._id,
      agentKey: session.agentKey,
      headSha: session.ci?.headSha ?? null,
      unreadable: reason.unreadable,
    },
  });
};

/** One line when the fast window ends with CI still running. */
const noteSlowCi = async (ctx: MutationCtx, session: Doc<"sessions">) => {
  const thread = await ciNoticeThread(ctx, session);
  if (!thread) {
    return;
  }
  await postEvent(ctx, thread, {
    kind: "status",
    text: `CI on PR #${session.prNumber} is still running; checking every ${durationText(SLOW_INTERVAL_MS)}`,
  });
};

type ChecksOutcome = "complete" | "failing" | "none" | "pending";

/**
 * Stores one read of the head commit's checks (rows, card, CI-running
 * line, fingerprint, settle time, verdict) and wakes the owner on a
 * passing or failing verdict. `failing` = failed with checks still running.
 */
const applyChecks = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  ci: SessionCi,
  input: {
    checks: GithubCheck[];
    committedAt?: number;
    headSha: string;
    now: number;
  }
): Promise<ChecksOutcome> => {
  const { headSha, now } = input;
  const stored = input.checks.flatMap((check) =>
    check.status === "skipped"
      ? []
      : [{ key: check.key, name: check.name, status: check.status }]
  );
  const summary = await replaceRuns(ctx, session, headSha, stored);
  await patchPrActivity(ctx, session, { checks: summary });
  await announceCiRunning(ctx, session._id, headSha, summary, {
    isHead: true,
  });
  const checks: CiCheck[] = input.checks.map(({ name, status }) => ({
    name,
    status,
  }));
  const hash = checksHash(checks);
  const changed =
    ci.headSha !== headSha ||
    ci.checksHash !== hash ||
    ci.settledAt === undefined;
  const settledAt = changed ? now : (ci.settledAt ?? now);
  const repository = session.repositoryId
    ? await ctx.db.get("repositories", session.repositoryId)
    : null;
  const profile = repository?.ciProfile;
  const verdictInput = {
    now,
    lastChangeAt: settledAt,
    profile: profile
      ? {
          checkNames: profile.checkNames,
          required: profile.required,
          hasCi: profile.hasCi,
        }
      : undefined,
    firstSeenAt: Math.max(input.committedAt ?? 0, ci.since),
  };
  const result = ciVerdict({ checks, ...verdictInput });
  // Statuses GitHub won't list keep CI pending; once everything readable
  // passed, say why so a person can grant the permission.
  const statusesUnreadable = input.checks.some(
    (check) => check.key === STATUSES_UNREADABLE_KEY
  );
  const readablePassed =
    statusesUnreadable &&
    result.verdict === "pending" &&
    ciVerdict({
      checks: input.checks
        .filter((check) => check.key !== STATUSES_UNREADABLE_KEY)
        .map(({ name, status }) => ({ name, status })),
      ...verdictInput,
    }).verdict === "passing";
  // Re-read: announceCiRunning may have marked the commit announced.
  const latest = (await ctx.db.get("sessions", session._id))?.ci ?? ci;
  // Just left draft: hold the verdict until the settle window passes (a new
  // run may start); then the head's checks count as they are, even when
  // they were already complete before "ready" and no new run starts.
  const verdict = settlingAfterReady(latest, now) ? "pending" : result.verdict;
  await ctx.db.patch("sessions", session._id, {
    ci: {
      ...latest,
      headSha,
      checksHash: hash,
      settledAt,
      verdict,
      readAt: now,
      polledAt: now,
    },
  });
  switch (verdict) {
    case "passing":
      await notifyCiOutcome(
        ctx,
        session._id,
        headSha,
        { ...summary, state: "passing" },
        { notRun: result.notRun }
      );
      return "complete";
    case "failing": {
      await notifyCiOutcome(
        ctx,
        session._id,
        headSha,
        { ...summary, state: "failing" },
        { failed: result.failed }
      );
      const done = checks.every((check) => check.status !== "running");
      return done ? "complete" : "failing";
    }
    case "none":
      if (latest.readyAt !== undefined) {
        await notifyNoCiAfterReady(ctx, session._id, headSha);
      }
      return "none";
    default:
      if (readablePassed) {
        await notifyStatusesUnreadable(ctx, session._id, headSha);
      }
      return "pending";
  }
};

/**
 * Schedules the chain's next poll: backoff in the fast window, every 5
 * minutes once slow (with one line on the thread) or while failing checks
 * are still running.
 */
const scheduleNextPoll = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  ci: SessionCi,
  input: {
    failingRunning: boolean;
    headSha?: string;
    now: number;
    read: boolean;
    seq: number;
  }
) => {
  const slow = input.now - ci.since >= POLL_MAX_MS;
  const latest = (await ctx.db.get("sessions", session._id))?.ci ?? ci;
  const startsSlow = slow && latest.slowSince === undefined;
  await ctx.db.patch("sessions", session._id, {
    ci: {
      ...latest,
      attempt: ci.attempt + 1,
      polledAt: input.now,
      ...(input.read ? { readAt: input.now } : {}),
      ...(input.headSha ? { headSha: input.headSha } : {}),
      ...(startsSlow ? { slowSince: input.now } : {}),
    },
  });
  if (startsSlow) {
    await noteSlowCi(ctx, session);
  }
  await ctx.scheduler.runAfter(
    slow || input.failingRunning ? SLOW_INTERVAL_MS : pollDelay(ci.attempt),
    internal.threadCiPoll.poll,
    { sessionId: session._id, seq: input.seq }
  );
};

/**
 * Applies one poll result and decides what's next: `complete` (verdict
 * passing, or failing with every check done; owner woken once), `none`
 * (no CI), `timeout` (slow window over or branch unreadable for 15
 * minutes; owner woken), or `continue` (next poll scheduled). Exported for
 * tests; `applyPoll` is the registered mutation.
 */
export const applyPollResult = async (
  ctx: MutationCtx,
  input: {
    checks: GithubCheck[];
    committedAt?: number;
    error?: string;
    headSha?: string;
    now: number;
    pr?: PrSnapshot;
    seq: number;
    sessionId: Id<"sessions">;
  }
): Promise<PollOutcome> => {
  const isCurrent = (row: Doc<"sessions"> | null) =>
    row?.ci?.seq === input.seq && row.ci.state === "polling";
  const initial = await ctx.db.get("sessions", input.sessionId);
  if (!(initial && isCurrent(initial))) {
    return "stale";
  }
  if (input.pr) {
    await applyPrSnapshot(ctx, initial, input.pr);
  }
  // The PR leaving draft restarts the poll (a new chain).
  const session = await ctx.db.get("sessions", input.sessionId);
  const ci = session?.ci;
  if (!(session && ci && isCurrent(session))) {
    return "stale";
  }
  // The thread closed or the PR was merged or closed: stop watching.
  const ended = await ciEnded(ctx, session);
  const finish = async (state: SessionCi["state"]) => {
    const fresh = await ctx.db.get("sessions", session._id);
    if (fresh?.ci?.seq === input.seq) {
      await ctx.db.patch("sessions", session._id, {
        ci: {
          ...fresh.ci,
          state: fresh.ci.state === "complete" ? "complete" : state,
          polledAt: input.now,
          ...(input.headSha ? { headSha: input.headSha } : {}),
        },
      });
    }
  };
  if (ended) {
    await finish("complete");
    return "complete";
  }
  const read = input.headSha !== undefined && !input.error;
  let failingRunning = false;
  if (input.headSha !== undefined && read) {
    const outcome = await applyChecks(ctx, session, ci, {
      checks: input.checks,
      committedAt: input.committedAt,
      headSha: input.headSha,
      now: input.now,
    });
    if (outcome === "complete" || outcome === "none") {
      await finish(outcome);
      return outcome;
    }
    failingRunning = outcome === "failing";
  }
  const lastRead = read ? input.now : (ci.readAt ?? ci.since);
  const unreadable = input.now - lastRead >= UNREADABLE_MAX_MS;
  const elapsed = input.now - ci.since;
  if (unreadable || elapsed >= SLOW_POLL_MAX_MS) {
    await finish("timeout");
    const fresh = (await ctx.db.get("sessions", session._id)) ?? session;
    await timeOut(ctx, fresh, { unreadable, error: input.error });
    return "timeout";
  }
  await scheduleNextPoll(ctx, session, ci, {
    failingRunning,
    headSha: input.headSha,
    now: input.now,
    read,
    seq: input.seq,
  });
  return "continue";
};

export const applyPoll = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    seq: v.number(),
    headSha: v.optional(v.string()),
    committedAt: v.optional(v.number()),
    checks: v.array(checkValidator),
    pr: v.optional(prSnapshotValidator),
    error: v.optional(v.string()),
  },
  returns: v.union(
    v.literal("complete"),
    v.literal("continue"),
    v.literal("none"),
    v.literal("stale"),
    v.literal("timeout")
  ),
  handler: async (ctx, args) =>
    await applyPollResult(ctx, { ...args, now: Date.now() }),
});

/** Reads the branch head, its checks and the PR from GitHub, then applies them. */
export const poll = internalAction({
  args: { sessionId: v.id("sessions"), seq: v.number() },
  returns: v.null(),
  handler: async (ctx, { sessionId, seq }) => {
    const target: {
      branch: string;
      fullName: string;
      githubRepoId: number;
      installationId: number;
      prNumber?: number;
    } | null = await ctx.runQuery(internal.threadCiPoll.pollTarget, {
      sessionId,
      seq,
    });
    if (!target) {
      return null;
    }
    try {
      const token = await installationToken(
        requireGithubAppConfig(),
        target.installationId,
        {
          repositoryIds: [target.githubRepoId],
          permissions: CI_POLL_PERMISSIONS,
        }
      );
      const [head, pr] = await Promise.all([
        getBranchHead(token, target.fullName, target.branch),
        target.prNumber === undefined
          ? null
          : getPullRequest(token, target.fullName, target.prNumber),
      ]);
      const checks = head
        ? await listCommitChecks(token, target.fullName, head.sha)
        : [];
      await ctx.runMutation(internal.threadCiPoll.applyPoll, {
        sessionId,
        seq,
        headSha: head?.sha,
        committedAt: head?.committedAt,
        checks,
        pr: pr ? toPrSnapshot(pr) : undefined,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("CI poll failed", sessionId, message);
      await ctx.runMutation(internal.threadCiPoll.applyPoll, {
        sessionId,
        seq,
        checks: [],
        error: message.slice(0, 300),
      });
    }
    return null;
  },
});

/**
 * Dev check: what the poll would see for `branch` of a repository (head,
 * checks, PR), without writing anything.
 * `bunx convex run threadCiPoll:peek '{"repositoryId": "...", "branch": "main"}'`
 */
export const peek = internalAction({
  args: {
    repositoryId: v.id("repositories"),
    branch: v.string(),
    prNumber: v.optional(v.number()),
  },
  returns: v.any(),
  handler: async (
    ctx,
    { repositoryId, branch, prNumber }
  ): Promise<{
    checks: GithubCheck[];
    head: { committedAt?: number; sha: string } | null;
    pr: PrSnapshot | null;
  } | null> => {
    const repo: {
      fullName: string;
      githubRepoId: number;
      installationId: number;
    } | null = await ctx.runQuery(internal.threadCiPoll.repoTarget, {
      repositoryId,
    });
    if (!repo) {
      return null;
    }
    const token = await installationToken(
      requireGithubAppConfig(),
      repo.installationId,
      {
        repositoryIds: [repo.githubRepoId],
        permissions: CI_POLL_PERMISSIONS,
      }
    );
    const head = await getBranchHead(token, repo.fullName, branch);
    const checks = head
      ? await listCommitChecks(token, repo.fullName, head.sha)
      : [];
    const pr =
      prNumber === undefined
        ? null
        : await getPullRequest(token, repo.fullName, prNumber);
    return { head, checks, pr: pr ? toPrSnapshot(pr) : null };
  },
});

export const repoTarget = internalQuery({
  args: { repositoryId: v.id("repositories") },
  returns: v.union(
    v.null(),
    v.object({
      fullName: v.string(),
      githubRepoId: v.number(),
      installationId: v.number(),
    })
  ),
  handler: async (ctx, { repositoryId }) => {
    const repository = await ctx.db.get("repositories", repositoryId);
    const installation = repository
      ? await ctx.db.get("githubInstallations", repository.installationId)
      : null;
    return repository && installation
      ? {
          fullName: repository.fullName,
          githubRepoId: repository.githubRepoId,
          installationId: installation.installationId,
        }
      : null;
  },
});
