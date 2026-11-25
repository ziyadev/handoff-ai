import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  env,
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
import { handoffError } from "./handoffTools/actor";
import { actorValidator } from "./handoffTools/types";
import { wakeOwner } from "./orchestratorWake";
import { appendSessionItems, findAgent, postEvent } from "./threadCore";
import { reviewCommentValidator } from "./threadModel";
import { setThreadStatus } from "./threadOps";
import { fenceUntrusted } from "./untrusted";

// PR review feedback loop (prWatches, prFeedbackItems). The product's review
// step happens on GitHub: a person's review or comment on a worker's PR must
// reach the thread before anyone merges.
// - `watchPr` starts watching a session's PR once it is recorded.
// - `routeFeedback` takes the review and comment webhooks; `sweep` (cron,
//   every minute, and once after a watch starts) polls watched PRs for deployments GitHub can't reach;
//   `refreshNow` polls one session's PR on demand. Both end in `record`.
// - `record` filters (trusted author association, not the App itself, not
//   empty), dedupes and stores items, then schedules `flush` after a short
//   window so a review and its inline comments arrive as one wake.
// - `flush` posts one thread event and one `review` transcript item, moves a
//   done thread back to review and wakes the worker's owner.
// - Read tools for the lead and the worker, and `submit_review` for a
//   reviewer worker, are at the bottom.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const FIRST_POLL_MS = MINUTE_MS;
export const POLL_INTERVAL_MS = 3 * MINUTE_MS;
export const WEBHOOK_POLL_INTERVAL_MS = 30 * MINUTE_MS;
export const WEBHOOK_FRESH_MS = HOUR_MS;
export const WATCH_MAX_AGE_MS = 30 * DAY_MS;
export const SWEEP_BATCH = 25;
const POLL_STAGGER_MS = 200;
export const FLUSH_DELAY_MS = 20 * SECOND_MS;
/** Polls re-read this much before the last poll (webhook and API lag). */
const POLL_OVERLAP_MS = MINUTE_MS;

export const ITEM_BODY_MAX = 4000;
const FLUSH_BATCH = 50;
const UNDELIVERED_SCAN = 100;
const WATCH_SCAN_MAX = 500;
const MAX_INSTALLATION_ROWS = 20;
const FEEDBACK_PER_SESSION = 30;
const FEEDBACK_CHARS_MAX = 20_000;
const SESSIONS_PER_BRANCH = 10;
const GITHUB_PAGE = 100;
const REVIEW_COMMENTS_MAX = 20;
const FOLDED_BODY_MAX = 60_000;

/** Wake text is stored up to 2,000 characters (orchestratorWake). */
const WAKE_TEXT_MAX = 2000;
export const DIGEST_MAX = 1900;
const DIGEST_REVIEW_BODY_MAX = 1200;
const DIGEST_COMMENT_MAX = 300;
const DIGEST_COMMENTS_MAX = 15;
const READ_BODY_MAX = 1000;
const FULL_BODY_MAX = 4000;

const LEADING_AT = /^@+/u;
const REVIEW_SOURCE = "github-review";
const ALLOWED_ASSOCIATIONS: ReadonlySet<string> = new Set([
  "OWNER",
  "MEMBER",
  "COLLABORATOR",
]);
/** Review states that count even without a body (the verdict is the content). */
const VERDICT_STATES: ReadonlySet<string> = new Set([
  "APPROVED",
  "CHANGES_REQUESTED",
  "DISMISSED",
]);

// ---- Items ----------------------------------------------------------------------------

export const feedbackKindValidator = v.union(
  v.literal("review"),
  v.literal("review_comment"),
  v.literal("issue_comment")
);

export const feedbackItemValidator = v.object({
  githubId: v.string(),
  kind: feedbackKindValidator,
  author: v.string(),
  association: v.string(),
  state: v.optional(v.string()),
  body: v.string(),
  path: v.optional(v.string()),
  line: v.optional(v.number()),
  url: v.string(),
  at: v.number(),
});
export type FeedbackItem = Infer<typeof feedbackItemValidator>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const str = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const num = (value: unknown): number | undefined =>
  typeof value === "number" ? value : undefined;

const timeOf = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? undefined : parsed;
};

const idOf = (value: unknown): string | undefined => {
  if (typeof value === "number") {
    return String(value);
  }
  return typeof value === "string" ? value : undefined;
};

const loginOf = (raw: Record<string, unknown>): string | undefined =>
  isRecord(raw.user) ? str(raw.user.login) : undefined;

/** A review (webhook `review` object or REST review). */
export const reviewItem = (
  raw: unknown,
  options: { dismissed?: boolean; now?: number } = {}
): FeedbackItem | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const id = idOf(raw.id);
  const author = loginOf(raw);
  if (!(id && author)) {
    return null;
  }
  const dismissed = options.dismissed === true;
  const state = dismissed ? "DISMISSED" : (str(raw.state) ?? "").toUpperCase();
  return {
    githubId: dismissed ? `review:${id}:dismissed` : `review:${id}`,
    kind: "review",
    author,
    association: str(raw.author_association) ?? "NONE",
    state,
    body: str(raw.body) ?? "",
    url: str(raw.html_url) ?? "",
    at: dismissed
      ? (options.now ?? Date.now())
      : (timeOf(raw.submitted_at) ?? options.now ?? Date.now()),
  };
};

/** An inline review comment (webhook `comment` or REST pull comment). */
export const reviewCommentItem = (raw: unknown): FeedbackItem | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const id = idOf(raw.id);
  const author = loginOf(raw);
  if (!(id && author)) {
    return null;
  }
  const path = str(raw.path);
  const line = num(raw.line) ?? num(raw.original_line);
  return {
    githubId: `review_comment:${id}`,
    kind: "review_comment",
    author,
    association: str(raw.author_association) ?? "NONE",
    body: str(raw.body) ?? "",
    ...(path === undefined ? {} : { path }),
    ...(line === undefined ? {} : { line }),
    url: str(raw.html_url) ?? "",
    at: timeOf(raw.created_at) ?? Date.now(),
  };
};

/** A conversation comment on the PR (webhook or REST issue comment). */
export const issueCommentItem = (raw: unknown): FeedbackItem | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const id = idOf(raw.id);
  const author = loginOf(raw);
  if (!(id && author)) {
    return null;
  }
  return {
    githubId: `issue_comment:${id}`,
    kind: "issue_comment",
    author,
    association: str(raw.author_association) ?? "NONE",
    body: str(raw.body) ?? "",
    url: str(raw.html_url) ?? "",
    at: timeOf(raw.created_at) ?? Date.now(),
  };
};

export interface ParsedFeedback {
  /** Installation that delivered the event (absent when the payload has none). */
  installationId?: number;
  items: FeedbackItem[];
  prNumber: number;
  repoFullName: string;
  /** GitHub repository id (absent when the payload has none). */
  repoId?: number;
}

const parsed = (
  payload: Record<string, unknown>,
  prNumber: number | undefined,
  items: (FeedbackItem | null)[]
): ParsedFeedback | null => {
  const repository = isRecord(payload.repository) ? payload.repository : {};
  const repoFullName = str(repository.full_name);
  const kept = items.filter((item): item is FeedbackItem => item !== null);
  if (!repoFullName || prNumber === undefined || kept.length === 0) {
    return null;
  }
  const installationId = isRecord(payload.installation)
    ? num(payload.installation.id)
    : undefined;
  const repoId = num(repository.id);
  return {
    repoFullName,
    prNumber,
    items: kept,
    ...(installationId === undefined ? {} : { installationId }),
    ...(repoId === undefined ? {} : { repoId }),
  };
};

/**
 * The feedback in a GitHub webhook: `pull_request_review` (submitted or
 * dismissed), `pull_request_review_comment` (created) and `issue_comment`
 * (created, on a pull request). Null for anything else. Never throws.
 */
export const parseFeedbackEvent = (
  eventName: string | null,
  payload: unknown
): ParsedFeedback | null => {
  if (!isRecord(payload)) {
    return null;
  }
  const action = str(payload.action);
  const pullRequest = isRecord(payload.pull_request)
    ? payload.pull_request
    : {};
  if (eventName === "pull_request_review") {
    if (action !== "submitted" && action !== "dismissed") {
      return null;
    }
    return parsed(payload, num(pullRequest.number), [
      reviewItem(payload.review, { dismissed: action === "dismissed" }),
    ]);
  }
  if (eventName === "pull_request_review_comment" && action === "created") {
    return parsed(payload, num(pullRequest.number), [
      reviewCommentItem(payload.comment),
    ]);
  }
  if (eventName === "issue_comment" && action === "created") {
    const issue = isRecord(payload.issue) ? payload.issue : {};
    if (!isRecord(issue.pull_request)) {
      return null;
    }
    return parsed(payload, num(issue.number), [
      issueCommentItem(payload.comment),
    ]);
  }
  return null;
};

/** The App's own bot login (`<slug>[bot]`, lowercase), when configured. */
const appBotLogin = (): string | null => {
  const slug = env.GITHUB_APP_SLUG;
  return slug ? `${slug}[bot]`.toLowerCase() : null;
};

/**
 * Whether an item may reach the thread: a trusted association (review text
 * from anyone else on a public repository is a prompt-injection path), not
 * the App's own, and not an empty container. A COMMENTED review without a
 * body only holds inline comments; approvals and change requests count
 * without one.
 */
export const acceptItem = (
  item: FeedbackItem,
  botLogin: string | null
): boolean => {
  if (!ALLOWED_ASSOCIATIONS.has(item.association)) {
    return false;
  }
  if (botLogin !== null && item.author.toLowerCase() === botLogin) {
    return false;
  }
  if (item.body.trim() !== "") {
    return true;
  }
  return item.kind === "review" && VERDICT_STATES.has(item.state ?? "");
};

// ---- Watching -------------------------------------------------------------------------

/**
 * Starts (or refreshes) the watch on a session's PR. Feedback older than the
 * watch is not delivered: a new PR starts at now, the same PR keeps its mark.
 */
export const watchPr = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<void> => {
  if (session.prNumber === undefined || !session.repositoryId) {
    return;
  }
  const now = Date.now();
  const existing = await ctx.db
    .query("prWatches")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", session._id))
    .first();
  const fields = {
    threadId: session.threadId,
    organizationId: session.organizationId,
    repositoryId: session.repositoryId,
    prNumber: session.prNumber,
    state: "open" as const,
    nextPollAt: now + FIRST_POLL_MS,
  };
  if (!existing) {
    await ctx.db.insert("prWatches", {
      sessionId: session._id,
      ...fields,
      lastSeenAt: now,
    });
    // The sweep is bounded (SWEEP_BATCH), so an extra run is cheap; it makes
    // the first poll land at nextPollAt instead of up to a cron period later.
    await ctx.scheduler.runAfter(FIRST_POLL_MS, internal.prFeedback.sweep, {});
    return;
  }
  await ctx.db.patch("prWatches", existing._id, {
    ...fields,
    ...(existing.prNumber === session.prNumber ? {} : { lastSeenAt: now }),
  });
};

const watchesForRepository = async (
  ctx: MutationCtx,
  repositoryId: Id<"repositories">,
  prNumber: number
): Promise<Doc<"prWatches">[]> => {
  const rows = await ctx.db
    .query("prWatches")
    .withIndex("by_repositoryId_and_prNumber", (q) =>
      q.eq("repositoryId", repositoryId).eq("prNumber", prNumber)
    )
    .take(SESSIONS_PER_BRANCH);
  return rows.filter((row) => row.state === "open");
};

/**
 * Open watches on a PR in the repositories the delivering installation and
 * GitHub repo id resolve to (one per workspace that added the repository).
 */
const watchesForIds = async (
  ctx: MutationCtx,
  installationId: number,
  repoId: number,
  prNumber: number
): Promise<Doc<"prWatches">[]> => {
  const installations = await ctx.db
    .query("githubInstallations")
    .withIndex("by_installationId", (q) =>
      q.eq("installationId", installationId)
    )
    .take(MAX_INSTALLATION_ROWS);
  const organizations = [
    ...new Set(installations.map((row) => row.organizationId)),
  ];
  const repositories = await Promise.all(
    organizations.map((organizationId) =>
      ctx.db
        .query("repositories")
        .withIndex("by_organizationId_and_githubRepoId", (q) =>
          q.eq("organizationId", organizationId).eq("githubRepoId", repoId)
        )
        .first()
    )
  );
  const found = await Promise.all(
    repositories.map((repository) =>
      repository
        ? watchesForRepository(ctx, repository._id, prNumber)
        : Promise.resolve([])
    )
  );
  return found.flat();
};

/** Open watches on a PR found by repository name (case-insensitive). */
const watchesForName = async (
  ctx: MutationCtx,
  repoFullName: string,
  prNumber: number
): Promise<Doc<"prWatches">[]> => {
  const open = await ctx.db
    .query("prWatches")
    .withIndex("by_state_and_nextPollAt", (q) => q.eq("state", "open"))
    .take(WATCH_SCAN_MAX);
  const wanted = repoFullName.toLowerCase();
  const found: Doc<"prWatches">[] = [];
  const names = new Map<Id<"repositories">, string | undefined>();
  for (const watch of open) {
    if (watch.prNumber !== prNumber) {
      continue;
    }
    if (!names.has(watch.repositoryId)) {
      // biome-ignore lint/performance/noAwaitInLoops: one read per distinct repository.
      const repository = await ctx.db.get("repositories", watch.repositoryId);
      names.set(watch.repositoryId, repository?.fullName.toLowerCase());
    }
    if (names.get(watch.repositoryId) === wanted) {
      found.push(watch);
    }
  }
  return found;
};

const alreadyStored = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  githubId: string
): Promise<boolean> => {
  const rows = await ctx.db
    .query("prFeedbackItems")
    .withIndex("by_githubId", (q) => q.eq("githubId", githubId))
    .take(SESSIONS_PER_BRANCH);
  return rows.some((row) => row.sessionId === sessionId);
};

/**
 * Stores the accepted, new items for every open watch on the PR and starts
 * the delivery window (a later item in the window supersedes the flush).
 * Returns how many rows were inserted.
 */
export const record = internalMutation({
  args: {
    repositoryId: v.optional(v.id("repositories")),
    repoFullName: v.optional(v.string()),
    /** Webhook ids: resolve by these, and by name only when absent. */
    installationId: v.optional(v.number()),
    repoId: v.optional(v.number()),
    prNumber: v.number(),
    items: v.array(feedbackItemValidator),
    /** Set by the webhook path: the watch then polls less often. */
    viaWebhook: v.optional(v.boolean()),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    let watches: Doc<"prWatches">[] = [];
    if (args.repositoryId) {
      watches = await watchesForRepository(
        ctx,
        args.repositoryId,
        args.prNumber
      );
    } else if (args.installationId !== undefined && args.repoId !== undefined) {
      watches = await watchesForIds(
        ctx,
        args.installationId,
        args.repoId,
        args.prNumber
      );
    } else if (args.repoFullName) {
      watches = await watchesForName(ctx, args.repoFullName, args.prNumber);
    }
    const botLogin = appBotLogin();
    const accepted = args.items.filter((item) => acceptItem(item, botLogin));
    const now = Date.now();
    let inserted = 0;
    for (const watch of watches) {
      let added = 0;
      for (const item of accepted) {
        // biome-ignore lint/performance/noAwaitInLoops: a few items per watch.
        if (await alreadyStored(ctx, watch.sessionId, item.githubId)) {
          continue;
        }
        await ctx.db.insert("prFeedbackItems", {
          sessionId: watch.sessionId,
          threadId: watch.threadId,
          organizationId: watch.organizationId,
          prNumber: args.prNumber,
          ...item,
          body: item.body.slice(0, ITEM_BODY_MAX),
        });
        added += 1;
      }
      inserted += added;
      const flushSeq = (watch.flushSeq ?? 0) + (added > 0 ? 1 : 0);
      await ctx.db.patch("prWatches", watch._id, {
        ...(added > 0 ? { flushSeq } : {}),
        ...(args.viaWebhook ? { webhookSeenAt: now } : {}),
      });
      if (added > 0) {
        await ctx.scheduler.runAfter(
          FLUSH_DELAY_MS,
          internal.prFeedback.flush,
          { watchId: watch._id, flushSeq }
        );
      }
    }
    return inserted;
  },
});

/** The webhook path (signalIngest.routeCiToThreads). Never throws. */
export const routeFeedback = async (
  ctx: Pick<ActionCtx, "runMutation">,
  eventName: string | null,
  payload: unknown
): Promise<void> => {
  try {
    const feedback = parseFeedbackEvent(eventName, payload);
    if (!feedback) {
      return;
    }
    await ctx.runMutation(internal.prFeedback.record, {
      repoFullName: feedback.repoFullName,
      ...(feedback.installationId === undefined
        ? {}
        : { installationId: feedback.installationId }),
      ...(feedback.repoId === undefined ? {} : { repoId: feedback.repoId }),
      prNumber: feedback.prNumber,
      items: feedback.items,
      viaWebhook: true,
    });
  } catch (error) {
    console.warn("prFeedback: routing failed", error);
  }
};

// ---- Polling --------------------------------------------------------------------------

/**
 * Cron: polls the open watches that are due (at most SWEEP_BATCH, staggered),
 * and closes the watches of failed, cancelled or very old threads.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("prWatches")
      .withIndex("by_state_and_nextPollAt", (q) =>
        q.eq("state", "open").lte("nextPollAt", now)
      )
      .take(SWEEP_BATCH);
    let index = 0;
    for (const watch of due) {
      // biome-ignore lint/performance/noAwaitInLoops: at most SWEEP_BATCH rows.
      const thread = await ctx.db.get("threads", watch.threadId);
      const abandoned =
        !thread ||
        thread.status === "cancelled" ||
        thread.status === "failed" ||
        now - watch._creationTime > WATCH_MAX_AGE_MS;
      if (abandoned) {
        await ctx.db.patch("prWatches", watch._id, { state: "closed" });
        continue;
      }
      const recentWebhook =
        watch.webhookSeenAt !== undefined &&
        now - watch.webhookSeenAt < WEBHOOK_FRESH_MS;
      await ctx.db.patch("prWatches", watch._id, {
        nextPollAt:
          now + (recentWebhook ? WEBHOOK_POLL_INTERVAL_MS : POLL_INTERVAL_MS),
      });
      await ctx.scheduler.runAfter(
        index * POLL_STAGGER_MS,
        internal.prFeedback.poll,
        { watchId: watch._id }
      );
      index += 1;
    }
    return null;
  },
});

/** Polls one session's PR now (the stall detector, a person asking). */
export const refreshNow = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const watch = await ctx.db
      .query("prWatches")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .first();
    if (watch?.state !== "open") {
      return null;
    }
    await ctx.db.patch("prWatches", watch._id, { nextPollAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.prFeedback.poll, {
      watchId: watch._id,
    });
    return null;
  },
});

const repoTargetValidator = v.object({
  fullName: v.string(),
  githubRepoId: v.number(),
  installationId: v.number(),
});
type RepoTarget = Infer<typeof repoTargetValidator>;

const loadRepoTarget = async (
  ctx: QueryCtx,
  repositoryId: Id<"repositories">
): Promise<RepoTarget | null> => {
  const repository = await ctx.db.get("repositories", repositoryId);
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
  };
};

const pollTargetFields = v.object({
  repositoryId: v.id("repositories"),
  prNumber: v.number(),
  lastSeenAt: v.number(),
  repo: repoTargetValidator,
});

/** What a poll needs (null when the watch is closed or its repository is gone). */
export const pollTarget = internalQuery({
  args: { watchId: v.id("prWatches") },
  returns: v.union(v.null(), pollTargetFields),
  handler: async (ctx, { watchId }) => {
    const watch = await ctx.db.get("prWatches", watchId);
    if (watch?.state !== "open") {
      return null;
    }
    const repo = await loadRepoTarget(ctx, watch.repositoryId);
    if (!repo) {
      return null;
    }
    return {
      repositoryId: watch.repositoryId,
      prNumber: watch.prNumber,
      lastSeenAt: watch.lastSeenAt ?? watch._creationTime,
      repo,
    };
  },
});

/** Moves the poll mark forward; closes the watch when the PR is done. */
export const finishPoll = internalMutation({
  args: {
    watchId: v.id("prWatches"),
    seenAt: v.number(),
    closed: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { watchId, seenAt, closed }) => {
    const watch = await ctx.db.get("prWatches", watchId);
    if (!watch) {
      return null;
    }
    await ctx.db.patch("prWatches", watchId, {
      lastSeenAt: Math.max(watch.lastSeenAt ?? 0, seenAt),
      ...(closed ? { state: "closed" as const } : {}),
    });
    return null;
  },
});

const listOf = async (path: string, token: string): Promise<unknown[]> => {
  const body = await githubFetch(path, token);
  return Array.isArray(body) ? body : [];
};

interface PolledFeedback {
  closed: boolean;
  items: FeedbackItem[];
}

/** Reviews, inline comments and conversation comments newer than `since`. */
export const readPrFeedback = async (
  token: string,
  fullName: string,
  prNumber: number,
  since: number
): Promise<PolledFeedback> => {
  const base = `/repos/${repoPath(fullName)}`;
  const sinceQuery = `since=${encodeURIComponent(new Date(since).toISOString())}&per_page=${GITHUB_PAGE}`;
  const [pull, reviews, inline, conversation] = await Promise.all([
    githubFetch(`${base}/pulls/${prNumber}`, token),
    listOf(`${base}/pulls/${prNumber}/reviews?per_page=${GITHUB_PAGE}`, token),
    listOf(`${base}/pulls/${prNumber}/comments?${sinceQuery}`, token),
    listOf(`${base}/issues/${prNumber}/comments?${sinceQuery}`, token),
  ]);
  const closed =
    isRecord(pull) && (pull.state === "closed" || pull.merged === true);
  const items: FeedbackItem[] = [];
  for (const raw of reviews) {
    const item = reviewItem(raw);
    // The REST list has no dismissal time: webhooks carry dismissals.
    if (item && item.state !== "DISMISSED") {
      items.push(item);
    }
  }
  for (const raw of inline) {
    const item = reviewCommentItem(raw);
    if (item) {
      items.push(item);
    }
  }
  for (const raw of conversation) {
    const item = issueCommentItem(raw);
    if (item) {
      items.push(item);
    }
  }
  return { closed, items: items.filter((item) => item.at > since) };
};

/** Reads one watched PR from GitHub and records what's new. */
export const poll = internalAction({
  args: { watchId: v.id("prWatches") },
  returns: v.null(),
  handler: async (ctx, { watchId }) => {
    const target: Infer<typeof pollTargetFields> | null = await ctx.runQuery(
      internal.prFeedback.pollTarget,
      { watchId }
    );
    if (!target) {
      return null;
    }
    const startedAt = Date.now();
    try {
      const token = await installationToken(
        requireGithubAppConfig(),
        target.repo.installationId,
        {
          repositoryIds: [target.repo.githubRepoId],
          permissions: { pull_requests: "read", issues: "read" },
        }
      );
      const feedback = await readPrFeedback(
        token,
        target.repo.fullName,
        target.prNumber,
        target.lastSeenAt
      );
      if (feedback.items.length > 0) {
        await ctx.runMutation(internal.prFeedback.record, {
          repositoryId: target.repositoryId,
          prNumber: target.prNumber,
          items: feedback.items,
        });
      }
      await ctx.runMutation(internal.prFeedback.finishPoll, {
        watchId,
        seenAt: startedAt - POLL_OVERLAP_MS,
        closed: feedback.closed,
      });
    } catch (error) {
      // The next sweep tries again.
      console.warn(
        "prFeedback: poll failed",
        watchId,
        error instanceof GithubApiError ? error.status : "error"
      );
    }
    return null;
  },
});

// ---- Delivery -------------------------------------------------------------------------

type FeedbackRow = Doc<"prFeedbackItems">;

type Verdict = "approve" | "comment" | "request-changes";

const verdictOf = (state: string | undefined): Verdict => {
  if (state === "CHANGES_REQUESTED") {
    return "request-changes";
  }
  return state === "APPROVED" ? "approve" : "comment";
};

const STATE_LABELS: Record<string, string> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes requested",
  DISMISSED: "dismissed",
};

const stateLabel = (state: string | undefined): string =>
  STATE_LABELS[state ?? ""] ?? "commented";

const isInline = (item: FeedbackItem): boolean =>
  item.path !== undefined && item.line !== undefined;

/** The item that sets the tone: a change request, else an approval, else the latest review. */
const primaryItem = <T extends FeedbackItem>(items: readonly T[]): T => {
  const reviews = items.filter((item) => item.kind === "review");
  const pick = (state: string) =>
    [...reviews].reverse().find((item) => item.state === state);
  return (
    pick("CHANGES_REQUESTED") ??
    pick("APPROVED") ??
    reviews.at(-1) ??
    (items.at(-1) as T)
  );
};

const flat = (text: string, max: number): string => {
  const clean = text.trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
};

/**
 * The untrusted-fenced digest in the wake text: the review body, each inline
 * comment as "`path:line` — text", then conversation comments. At most
 * `limit` characters including the fence.
 */
export const feedbackDigest = (
  items: readonly FeedbackItem[],
  limit: number = DIGEST_MAX
): string => {
  const primary = primaryItem(items);
  const lines: string[] = [];
  for (const item of items) {
    if (item.kind === "review" && item.body.trim() !== "") {
      lines.push(
        `@${item.author} (${stateLabel(item.state)}): ${flat(item.body, DIGEST_REVIEW_BODY_MAX)}`
      );
    }
  }
  const inline = items.filter(isInline);
  for (const item of inline.slice(0, DIGEST_COMMENTS_MAX)) {
    const who = item.author === primary.author ? "" : `@${item.author} `;
    lines.push(
      `${who}\`${item.path}:${item.line}\` — ${flat(item.body, DIGEST_COMMENT_MAX)}`
    );
  }
  if (inline.length > DIGEST_COMMENTS_MAX) {
    lines.push(`(${inline.length - DIGEST_COMMENTS_MAX} more inline comments)`);
  }
  for (const item of items) {
    if (item.kind === "issue_comment") {
      lines.push(
        `@${item.author} commented: ${flat(item.body, DIGEST_COMMENT_MAX)}`
      );
    }
  }
  let text = lines.join("\n");
  let fenced = fenceUntrusted(REVIEW_SOURCE, text);
  // Neutralising a closing tag lengthens the text, so clip until it fits.
  while (fenced.length > limit && text.length > 0) {
    text = text.slice(0, Math.max(0, text.length - (fenced.length - limit)));
    fenced = fenceUntrusted(REVIEW_SOURCE, text);
  }
  return fenced;
};

interface WakeCopy {
  kind: "pr-approved" | "pr-review";
  text: string;
}

const wakeCopy = (
  items: readonly FeedbackItem[],
  prNumber: number
): WakeCopy => {
  const primary = primaryItem(items);
  const approvalOnly = items.every(
    (item) => item.kind === "review" && item.state === "APPROVED"
  );
  if (approvalOnly) {
    return {
      kind: "pr-approved",
      text: `@${primary.author} approved PR #${prNumber}.`,
    };
  }
  const head = `Review feedback on PR #${prNumber} from @${primary.author} (${stateLabel(primary.state)}). Address every point or say why not; do not merge while changes are requested.`;
  const tail =
    "Send it to the worker with message_worker (tell it to call get_pr_feedback for the full comments), then wait.";
  const room = WAKE_TEXT_MAX - head.length - tail.length - 2;
  return {
    kind: "pr-review",
    text: `${head}\n${feedbackDigest(items, Math.min(DIGEST_MAX, room))}\n${tail}`,
  };
};

const eventText = (
  items: readonly FeedbackItem[],
  prNumber: number
): string => {
  const primary = primaryItem(items);
  const count = items.filter(isInline).length;
  const pr = `PR #${prNumber}`;
  if (primary.state === "CHANGES_REQUESTED") {
    return `@${primary.author} requested changes on ${pr} (${count} ${count === 1 ? "comment" : "comments"})`;
  }
  if (primary.state === "APPROVED") {
    return `@${primary.author} approved ${pr}`;
  }
  if (primary.state === "DISMISSED") {
    return `@${primary.author}'s review of ${pr} was dismissed`;
  }
  return `@${primary.author} commented on ${pr}`;
};

const prCardState = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  prNumber: number
): Promise<string | undefined> => {
  const cards = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "pr")
    )
    .order("desc")
    .take(SESSIONS_PER_BRANCH * 2);
  const card = cards.find(
    (row) => row.type === "pr" && row.number === prNumber
  );
  return card?.type === "pr" ? card.state : undefined;
};

const undeliveredItems = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">
): Promise<FeedbackRow[]> => {
  const recent = await ctx.db
    .query("prFeedbackItems")
    .withIndex("by_sessionId_and_at", (q) => q.eq("sessionId", sessionId))
    .order("desc")
    .take(UNDELIVERED_SCAN);
  return recent
    .filter((row) => row.deliveredAt === undefined)
    .slice(0, FLUSH_BATCH)
    .reverse();
};

const deliver = async (
  ctx: MutationCtx,
  watch: Doc<"prWatches">,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  items: readonly FeedbackRow[]
): Promise<void> => {
  const primary = primaryItem(items);
  const inline = items.filter(isInline);
  const body =
    primary.kind === "review"
      ? primary.body
      : items
          .filter((item) => item.kind === "issue_comment")
          .map((item) => `@${item.author}: ${item.body}`)
          .join("\n\n");
  await appendSessionItems(ctx, session, [
    {
      type: "review",
      authorId: `github:${primary.author}`,
      verdict: verdictOf(primary.state),
      comments: inline.map((item) => ({
        path: item.path ?? "",
        line: item.line ?? 0,
        body: item.body,
      })),
      ...(body.trim() === "" ? {} : { text: body }),
    },
  ]);
  if (thread.status === "done") {
    await setThreadStatus(ctx, thread, "review", undefined);
  }
  await postEvent(ctx, thread, {
    kind: "review",
    text: eventText(items, watch.prNumber),
  });
  const copy = wakeCopy(items, watch.prNumber);
  await wakeOwner(ctx, thread._id, session.agentKey, {
    kind: copy.kind,
    text: copy.text,
    payload: {
      sessionId: session._id,
      agentKey: session.agentKey,
      prNumber: watch.prNumber,
    },
  });
};

/**
 * Delivers the feedback that arrived in the window, once: only the flush
 * scheduled by the latest `record` (`flushSeq`) does anything. A closed
 * watch or a merged or closed PR marks the items delivered and wakes nobody.
 */
export const flush = internalMutation({
  args: { watchId: v.id("prWatches"), flushSeq: v.number() },
  returns: v.null(),
  handler: async (ctx, { watchId, flushSeq }) => {
    const watch = await ctx.db.get("prWatches", watchId);
    if (!watch || watch.flushSeq !== flushSeq) {
      return null;
    }
    const items = await undeliveredItems(ctx, watch.sessionId);
    if (items.length === 0) {
      return null;
    }
    const now = Date.now();
    for (const item of items) {
      // biome-ignore lint/performance/noAwaitInLoops: at most FLUSH_BATCH rows.
      await ctx.db.patch("prFeedbackItems", item._id, { deliveredAt: now });
    }
    const session = await ctx.db.get("sessions", watch.sessionId);
    const thread = await ctx.db.get("threads", watch.threadId);
    if (!(session && thread) || watch.state === "closed") {
      return null;
    }
    if (thread.status === "cancelled" || thread.status === "failed") {
      return null;
    }
    const card = await prCardState(ctx, thread._id, watch.prNumber);
    if (card === "merged" || card === "closed") {
      return null;
    }
    await deliver(ctx, watch, session, thread, items);
    return null;
  },
});

// ---- Read tools -----------------------------------------------------------------------

const workerSessionOf = async (
  ctx: QueryCtx,
  actor: typeof actorValidator.type
): Promise<Doc<"sessions">> => {
  if (actor.kind !== "worker") {
    throw handoffError("forbidden", "Only a worker session can do that.");
  }
  const session = await ctx.db.get("sessions", actor.sessionId);
  if (
    !session ||
    session.organizationId !== actor.organizationId ||
    session.threadId !== actor.threadId ||
    session.agentKey !== actor.agentKey
  ) {
    throw handoffError("not_found", "This session doesn't exist.");
  }
  return session;
};

/**
 * The session whose branch this one builds on (`baseRef` or a shared
 * branch) on the same thread: a reviewer reads the feedback of the PR it
 * reviews. Its latest run when the worker ran again.
 */
const linkedSession = async (
  ctx: QueryCtx,
  session: Doc<"sessions">
): Promise<Doc<"sessions"> | null> => {
  const branch = session.baseRef ?? session.sharedBranchOf;
  if (!branch) {
    return null;
  }
  const rows = await ctx.db
    .query("sessions")
    .withIndex("by_branch", (q) => q.eq("branch", branch))
    .take(SESSIONS_PER_BRANCH);
  const owners = rows.filter(
    (row) => row.threadId === session.threadId && row._id !== session._id
  );
  owners.sort((a, b) => b.startedAt - a.startedAt);
  return owners[0] ?? null;
};

const sessionItems = async (
  ctx: QueryCtx,
  sessionId: Id<"sessions">
): Promise<FeedbackItem[]> => {
  const rows = await ctx.db
    .query("prFeedbackItems")
    .withIndex("by_sessionId_and_at", (q) => q.eq("sessionId", sessionId))
    .order("desc")
    .take(FEEDBACK_PER_SESSION);
  return rows.map((row) => ({
    githubId: row.githubId,
    kind: row.kind,
    author: row.author,
    association: row.association,
    ...(row.state === undefined ? {} : { state: row.state }),
    body: row.body,
    ...(row.path === undefined ? {} : { path: row.path }),
    ...(row.line === undefined ? {} : { line: row.line }),
    url: row.url,
    at: row.at,
  }));
};

const feedbackOf = async (
  ctx: QueryCtx,
  session: Doc<"sessions">,
  sinceMs: number | undefined
) => {
  const linked = await linkedSession(ctx, session);
  const own = await sessionItems(ctx, session._id);
  const others = linked ? await sessionItems(ctx, linked._id) : [];
  const items = [...own, ...others]
    .filter((item) => sinceMs === undefined || item.at >= sinceMs)
    .sort((a, b) => a.at - b.at);
  return {
    prNumber: session.prNumber ?? linked?.prNumber,
    items,
  };
};

const feedbackResultValidator = v.object({
  prNumber: v.optional(v.number()),
  items: v.array(feedbackItemValidator),
});

/** A worker's own session feedback, plus the PR it reviews (never another session's). */
export const sessionFeedback = internalQuery({
  args: { actor: actorValidator },
  returns: feedbackResultValidator,
  handler: async (ctx, { actor }) =>
    await feedbackOf(ctx, await workerSessionOf(ctx, actor), undefined),
});

/** The lead's view of a worker's PR feedback (`read_pr_feedback`). */
export const leadFeedback = internalQuery({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    since: v.optional(v.number()),
  },
  returns: v.union(v.object({ error: v.string() }), feedbackResultValidator),
  handler: async (ctx, { threadId, agentKey, since }) => {
    const key = agentKey.trim().replace(LEADING_AT, "");
    const agent = await findAgent(ctx, threadId, key);
    const session = agent?.sessionId
      ? await ctx.db.get("sessions", agent.sessionId)
      : null;
    if (!session || session.threadId !== threadId) {
      return { error: `No worker @${key} with a session on this thread.` };
    }
    return await feedbackOf(ctx, session, since);
  },
});

const itemLine = (item: FeedbackItem, bodyMax: number): string => {
  const where =
    item.path === undefined
      ? ""
      : ` ${item.path}${item.line === undefined ? "" : `:${item.line}`}`;
  const state = item.state ? ` (${stateLabel(item.state)})` : "";
  const at = new Date(item.at).toISOString();
  return `[${at}] @${item.author}${state}${where}: ${item.body.slice(0, bodyMax)}${item.url ? ` <${item.url}>` : ""}`;
};

/** Feedback items as untrusted text (the latest review per reviewer first). */
export const formatFeedback = (
  items: readonly FeedbackItem[],
  bodyMax: number
): string => {
  if (items.length === 0) {
    return "No review feedback has reached this PR yet.";
  }
  const latest = new Map<string, FeedbackItem>();
  for (const item of items) {
    if (item.kind === "review") {
      latest.set(item.author, item);
    }
  }
  const reviewers = [...latest.values()].map(
    (item) => `@${item.author}: ${stateLabel(item.state)}`
  );
  const header =
    reviewers.length > 0
      ? `Latest review per reviewer: ${reviewers.join("; ")}\n`
      : "";
  const lines = items.map((item) => itemLine(item, bodyMax)).join("\n");
  return fenceUntrusted(
    REVIEW_SOURCE,
    `${header}${lines}`.slice(0, FEEDBACK_CHARS_MAX)
  );
};

/** `get_pr_feedback`'s text (full bodies). */
export const workerFeedbackText = (
  result: Infer<typeof feedbackResultValidator>
): string => formatFeedback(result.items, FULL_BODY_MAX);

/** `read_pr_feedback`'s text. */
export const leadFeedbackText = (
  result: Infer<typeof feedbackResultValidator>
): string =>
  `${result.prNumber === undefined ? "No PR yet." : `PR #${result.prNumber}.`}\n${formatFeedback(result.items, READ_BODY_MAX)}`;

// ---- submit_review --------------------------------------------------------------------

/** The PR a reviewer worker reviews: its own, else the one on the branch it builds on. */
const reviewTarget = async (
  ctx: QueryCtx,
  session: Doc<"sessions">
): Promise<{
  prNumber: number;
  repositoryId: Id<"repositories">;
} | null> => {
  const owner =
    session.prNumber === undefined
      ? await linkedSession(ctx, session)
      : session;
  if (!owner || owner.prNumber === undefined || !owner.repositoryId) {
    return null;
  }
  return { prNumber: owner.prNumber, repositoryId: owner.repositoryId };
};

const submittedCommentsValidator = v.array(reviewCommentValidator);

/**
 * Worker tool `submit_review`: posts the review on the PR as a COMMENT
 * review (the App authored the PR, so GitHub won't let it approve or
 * request changes), or keeps it in the session when there is no PR yet.
 */
export const submitReview = internalMutation({
  args: {
    actor: actorValidator,
    summary: v.string(),
    comments: submittedCommentsValidator,
  },
  returns: v.string(),
  handler: async (ctx, { actor, summary, comments }) => {
    const session = await workerSessionOf(ctx, actor);
    const target = await reviewTarget(ctx, session);
    if (!target) {
      await appendSessionItems(ctx, session, [
        {
          type: "review",
          authorId: session.agentKey,
          verdict: "comment",
          comments,
          text: summary,
        },
      ]);
      return "Recorded; no pull request exists yet, so nothing was posted to GitHub.";
    }
    await ctx.scheduler.runAfter(0, internal.prFeedback.postReview, {
      threadId: session.threadId,
      repositoryId: target.repositoryId,
      prNumber: target.prNumber,
      summary,
      comments,
    });
    return `Posting your review to PR #${target.prNumber} on GitHub (as a comment review).`;
  },
});

export const repoTarget = internalQuery({
  args: { repositoryId: v.id("repositories") },
  returns: v.union(v.null(), repoTargetValidator),
  handler: async (ctx, { repositoryId }) =>
    await loadRepoTarget(ctx, repositoryId),
});

/** Says on the thread that a review couldn't be posted. */
export const noteReviewFailed = internalMutation({
  args: { threadId: v.id("threads"), prNumber: v.number() },
  returns: v.null(),
  handler: async (ctx, { threadId, prNumber }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (thread) {
      await postEvent(ctx, thread, {
        kind: "review",
        text: `couldn't post the review on PR #${prNumber} to GitHub`,
      });
    }
    return null;
  },
});

interface ReviewComment {
  body: string;
  line: number;
  path: string;
}

const foldComments = (
  summary: string,
  comments: readonly ReviewComment[]
): string =>
  `${summary}\n\n${comments
    .map((comment) => `\`${comment.path}:${comment.line}\` — ${comment.body}`)
    .join("\n")}`.slice(0, FOLDED_BODY_MAX);

/** POST /pulls/{n}/reviews; inline positions GitHub rejects (422) fold into the body. */
export const postReviewOnGithub = async (
  token: string,
  fullName: string,
  prNumber: number,
  summary: string,
  comments: readonly ReviewComment[]
): Promise<void> => {
  const path = `/repos/${repoPath(fullName)}/pulls/${prNumber}/reviews`;
  const inline = comments.slice(0, REVIEW_COMMENTS_MAX).map((comment) => ({
    path: comment.path,
    line: comment.line,
    side: "RIGHT",
    body: comment.body,
  }));
  try {
    await githubFetch(path, token, {
      method: "POST",
      body: { event: "COMMENT", body: summary, comments: inline },
    });
  } catch (error) {
    if (
      !(error instanceof GithubApiError && error.status === 422) ||
      inline.length === 0
    ) {
      throw error;
    }
    await githubFetch(path, token, {
      method: "POST",
      body: { event: "COMMENT", body: foldComments(summary, comments) },
    });
  }
};

export const postReview = internalAction({
  args: {
    threadId: v.id("threads"),
    repositoryId: v.id("repositories"),
    prNumber: v.number(),
    summary: v.string(),
    comments: submittedCommentsValidator,
  },
  returns: v.null(),
  handler: async (
    ctx,
    { threadId, repositoryId, prNumber, summary, comments }
  ) => {
    try {
      const target: RepoTarget | null = await ctx.runQuery(
        internal.prFeedback.repoTarget,
        { repositoryId }
      );
      if (!target) {
        throw new Error("The repository is no longer connected.");
      }
      const token = await installationToken(
        requireGithubAppConfig(),
        target.installationId,
        {
          repositoryIds: [target.githubRepoId],
          permissions: { pull_requests: "write" },
        }
      );
      await postReviewOnGithub(
        token,
        target.fullName,
        prNumber,
        summary,
        comments
      );
    } catch (error) {
      console.warn(
        "prFeedback: posting the review failed",
        error instanceof GithubApiError ? error.status : "error"
      );
      await ctx.runMutation(internal.prFeedback.noteReviewFailed, {
        threadId,
        prNumber,
      });
    }
    return null;
  },
});
