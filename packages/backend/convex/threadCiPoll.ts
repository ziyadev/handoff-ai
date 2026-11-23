import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { GithubCheck, GithubPullRequestState } from "./github";
import {
  getBranchHead,
  getPullRequest,
  installationToken,
  listCommitChecks,
  requireGithubAppConfig,
} from "./github";
import type { PrSnapshot } from "./threadCi";
import {
  announceCiRunning,
  applyPrSnapshot,
  ciNoticeThread,
  notifyCiOutcome,
  patchPrActivity,
  replaceRuns,
} from "./threadCi";
import { postEvent } from "./threadCore";
import type { SessionCi } from "./threadModel";

// Pull-based CI fallback (docs/threads-runtime-design.md, Triggers 5).
// GitHub webhooks can't reach a local deployment without a tunnel, so after
// a worker pushes (and after a PR opens) the session's branch is polled:
// the head commit's check runs + commit statuses become `sessionChecks`,
// the PR card's checks and diff stats are refreshed, and the owning
// orchestrator is woken once when CI completes (deduped with the webhook
// path by threadCi.notifyCiOutcome). Polls every ~30-60 s with backoff for
// up to 30 min; a commit with no checks 3 min after it was made means the
// repo has no CI ("none"), which the orchestrator context says plainly.

/** First poll after a push (CI needs a moment to register runs). */
export const FIRST_POLL_MS = 20_000;
const BASE_INTERVAL_MS = 30_000;
const MAX_INTERVAL_MS = 60_000;
const BACKOFF = 1.5;
/** No checks this long after the head commit = no CI configured. */
export const NO_CHECKS_GRACE_MS = 3 * 60_000;
/** Give up polling after this long. */
export const POLL_MAX_MS = 30 * 60_000;

/** Delay before poll `attempt` (0-based): 30 s, 45 s, then 60 s. */
export const pollDelay = (attempt: number) =>
  Math.min(MAX_INTERVAL_MS, Math.round(BASE_INTERVAL_MS * BACKOFF ** attempt));

/**
 * Starts (or restarts) the CI poll for a session's branch: a new `seq`
 * retires any running poll chain. No-op without a branch or repository.
 */
export const scheduleCiPoll = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  headSha?: string
) => {
  if (!(session.branch && session.repositoryId)) {
    return;
  }
  const seq = (session.ci?.seq ?? 0) + 1;
  const ci: SessionCi = {
    seq,
    state: "polling",
    since: Date.now(),
    attempt: 0,
    ...(headSha ? { headSha } : {}),
    ...(session.ci?.notified ? { notified: session.ci.notified } : {}),
    ...(session.ci?.announced ? { announced: session.ci.announced } : {}),
  };
  await ctx.db.patch("sessions", session._id, { ci });
  await ctx.scheduler.runAfter(FIRST_POLL_MS, internal.threadCiPoll.poll, {
    sessionId: session._id,
    seq,
  });
};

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
    v.literal("running")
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

/**
 * Says on the thread that the poll gave up on the session's PR (the
 * orchestrator isn't woken for it), so nobody waits on it silently: CI
 * didn't finish in time, or no poll could read the branch at all. Same
 * guards as the CI-running line (open PR, open thread).
 */
const noteCiTimeout = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  unreadable: boolean
) => {
  const thread = await ciNoticeThread(ctx, session);
  if (!thread) {
    return;
  }
  const pr = `PR #${session.prNumber}`;
  await postEvent(ctx, thread, {
    kind: "status",
    text: unreadable
      ? `couldn't read CI status for ${pr}; stopped watching it`
      : `CI on ${pr} didn't finish within ${POLL_MAX_MS / 60_000} minutes; stopped watching it`,
  });
};

/**
 * Applies one poll result and decides what's next: `complete` (all checks
 * done, owner woken once), `none` (no checks after the grace period),
 * `timeout`, or `continue` (next poll scheduled with backoff). Exported for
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
  const session = await ctx.db.get("sessions", input.sessionId);
  const ci = session?.ci;
  if (!(session && ci) || ci.seq !== input.seq || ci.state !== "polling") {
    return "stale";
  }
  if (input.pr) {
    await applyPrSnapshot(ctx, session, input.pr);
  }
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
  if (input.headSha && !input.error) {
    const summary = await replaceRuns(
      ctx,
      session,
      input.headSha,
      input.checks
    );
    await patchPrActivity(ctx, session, { checks: summary });
    await announceCiRunning(ctx, session._id, input.headSha, summary, {
      isHead: true,
    });
    if (summary.total > 0 && summary.done === summary.total) {
      await notifyCiOutcome(ctx, session._id, input.headSha, summary);
      await finish("complete");
      return "complete";
    }
    // Grace from the push (or the head commit, if later): workers commit as
    // they go, so an older commit can reach GitHub only now.
    const madeAt = Math.max(input.committedAt ?? 0, ci.since);
    if (summary.total === 0 && input.now - madeAt >= NO_CHECKS_GRACE_MS) {
      await finish("none");
      return "none";
    }
  }
  const read = Boolean(input.headSha && !input.error);
  if (input.now - ci.since >= POLL_MAX_MS) {
    await finish("timeout");
    await noteCiTimeout(ctx, session, !(read || ci.readAt !== undefined));
    return "timeout";
  }
  // Re-read: announceCiRunning may have marked the commit announced.
  const latest = (await ctx.db.get("sessions", session._id))?.ci ?? ci;
  await ctx.db.patch("sessions", session._id, {
    ci: {
      ...latest,
      attempt: ci.attempt + 1,
      polledAt: input.now,
      ...(read ? { readAt: input.now } : {}),
      ...(input.headSha ? { headSha: input.headSha } : {}),
    },
  });
  await ctx.scheduler.runAfter(
    pollDelay(ci.attempt),
    internal.threadCiPoll.poll,
    { sessionId: session._id, seq: input.seq }
  );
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
          permissions: {
            checks: "read",
            contents: "read",
            pull_requests: "read",
          },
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
        permissions: {
          checks: "read",
          contents: "read",
          pull_requests: "read",
        },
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
