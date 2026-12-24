import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import type { BaseHealth } from "./baseHealth";
import { baseHealthFor, needsBaseRefreshFor } from "./baseHealth";
import { SETTLE_MS } from "./ciRules";
import {
  currentFailures,
  failureHeadline,
  scheduleProfileRefresh,
} from "./githubChecks";
import { isLocalRepository } from "./githubModel";
import { mergeApprovalsFor } from "./mergeSafety";
import { wakeOwner } from "./orchestratorWake";
import { postEvent } from "./threadCore";
import type { Checks, SessionCi } from "./threadModel";
import { CLOSED_THREAD_STATUSES, summarizeChecks } from "./threadModel";

// GitHub CI routing for thread sessions (docs/threads-runtime-design.md,
// Triggers 5): `workflow_run`, `check_suite` and `pull_request` webhooks whose
// head branch is a session's work branch update that session's CI runs
// (`sessionChecks`), the thread's `pr` activity checks, and wake the
// orchestrator when the PR is merged/closed. Whether CI passed or failed is
// decided by one code path, the CI poll (threadCiPoll.ts, ciRules.ciVerdict):
// a completed run only (re)starts it. Runs alongside the normal signal path
// (signalIngest.handleGithubDelivery).

const MAX_SESSIONS_PER_BRANCH = 10;
/** Workspaces that installed the same GitHub App installation. */
const MAX_INSTALLATION_ROWS = 20;
/** First poll after a completed-run webhook. */
export const WEBHOOK_POLL_DELAY_MS = 15_000;
/** First poll after a push (CI needs a moment to register runs). */
export const FIRST_POLL_MS = 20_000;
/** How long a failing wake waits for a fresh base-branch read. */
export const FAILING_NOTIFY_DELAY_MS = 20_000;
const MAX_NAMES_SHOWN = 8;
/**
 * Session check rows read for the card summary: the poll stores up to 500
 * check runs plus 100 commit statuses for one commit.
 */
const MAX_CHECK_RUNS = 600;
/** Rows `replaceRuns` walks to drop stale ones (leftovers included). */
const MAX_CHECK_ROWS_SCANNED = 2000;
const MAX_PR_ACTIVITIES = 20;
const NAME_MAX = 200;
const MAX_LINKS = 100;

const FAILED = new Set([
  "failure",
  "timed_out",
  "startup_failure",
  "cancelled",
  "action_required",
]);

export type CiEvent =
  | {
      kind: "run";
      repo: string;
      branch: string;
      runKey: string;
      headSha: string;
      name: string;
      status: "failed" | "passed" | "running" | "skipped";
      /** GitHub App installation id (resolves the workspaces' repositories). */
      installationId?: number;
      /** GitHub repository id. */
      repoId?: number;
    }
  | {
      kind: "pr";
      repo: string;
      branch: string;
      number: number;
      action: "closed" | "merged" | "ready" | "reopened";
      installationId?: number;
      repoId?: number;
    };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) =>
  typeof value === "string" && value.length > 0 ? value : undefined;
const idText = (value: unknown) =>
  typeof value === "number" || typeof value === "string"
    ? String(value)
    : undefined;

type SessionCheckStatus = "failed" | "passed" | "running";

const SKIPPED = new Set(["skipped", "neutral"]);

const runStatus = (
  status: string | undefined,
  conclusion: string | undefined
): Extract<CiEvent, { kind: "run" }>["status"] => {
  if (status !== "completed") {
    return "running";
  }
  if (conclusion && FAILED.has(conclusion)) {
    return "failed";
  }
  return conclusion && SKIPPED.has(conclusion) ? "skipped" : "passed";
};

/** Installation and repository ids of a delivery (absent when missing). */
const deliveryIds = (
  payload: Record<string, unknown>
): { installationId?: number; repoId?: number } => {
  const installationId =
    isRecord(payload.installation) &&
    typeof payload.installation.id === "number"
      ? payload.installation.id
      : undefined;
  const repoId =
    isRecord(payload.repository) && typeof payload.repository.id === "number"
      ? payload.repository.id
      : undefined;
  return {
    ...(installationId === undefined ? {} : { installationId }),
    ...(repoId === undefined ? {} : { repoId }),
  };
};

const parseRun = (
  payload: Record<string, unknown>,
  field: "check_suite" | "workflow_run",
  repo: string
): CiEvent | null => {
  const run = payload[field];
  if (!isRecord(run)) {
    return null;
  }
  const branch = str(run.head_branch);
  const id = idText(run.id);
  const headSha = str(run.head_sha);
  if (!(branch && id && headSha)) {
    return null;
  }
  const app = isRecord(run.app) ? str(run.app.name) : undefined;
  return {
    kind: "run",
    repo,
    branch,
    runKey: `${field === "workflow_run" ? "run" : "suite"}:${id}`,
    headSha,
    name: (str(run.name) ?? app ?? field).slice(0, NAME_MAX),
    status: runStatus(str(run.status), str(run.conclusion)),
  };
};

const PR_ACTIONS: Record<string, "closed" | "ready" | "reopened"> = {
  closed: "closed",
  ready_for_review: "ready",
  reopened: "reopened",
};

const parsePr = (
  payload: Record<string, unknown>,
  repo: string
): CiEvent | null => {
  const pr = payload.pull_request;
  const action = PR_ACTIONS[str(payload.action) ?? ""];
  if (!(isRecord(pr) && isRecord(pr.head) && action)) {
    return null;
  }
  const branch = str(pr.head.ref);
  const number = typeof pr.number === "number" ? pr.number : undefined;
  if (!branch || number === undefined) {
    return null;
  }
  return {
    kind: "pr",
    repo,
    branch,
    number,
    action: action === "closed" && pr.merged === true ? "merged" : action,
  };
};

const parseKnownEvent = (
  eventName: string | null,
  payload: Record<string, unknown>,
  repo: string
): CiEvent | null => {
  switch (eventName) {
    case "workflow_run":
      // GitHub Actions also sends a check_suite per workflow; count runs once.
      return parseRun(payload, "workflow_run", repo);
    case "check_suite": {
      const suite = payload.check_suite;
      const app =
        isRecord(suite) && isRecord(suite.app)
          ? str(suite.app.slug)
          : undefined;
      return app === "github-actions"
        ? null
        : parseRun(payload, "check_suite", repo);
    }
    case "pull_request":
      return parsePr(payload, repo);
    default:
      return null;
  }
};

/** The CI-relevant part of a GitHub App delivery (null for anything else). */
export const parseCiEvent = (
  eventName: string | null,
  payload: unknown
): CiEvent | null => {
  if (!isRecord(payload)) {
    return null;
  }
  const repo = isRecord(payload.repository)
    ? str(payload.repository.full_name)
    : undefined;
  if (!repo) {
    return null;
  }
  const event = parseKnownEvent(eventName, payload, repo);
  return event ? { ...event, ...deliveryIds(payload) } : null;
};

// ---- Checks --------------------------------------------------------------------------

const sessionRuns = async (
  ctx: QueryCtx | MutationCtx,
  sessionId: Id<"sessions">
) =>
  await ctx.db
    .query("sessionChecks")
    .withIndex("by_sessionId_and_runKey", (q) => q.eq("sessionId", sessionId))
    .take(MAX_CHECK_RUNS);

/** `{ done, total, state }` for the session's latest commit. */
export const sessionChecksSummary = async (
  ctx: QueryCtx | MutationCtx,
  sessionId: Id<"sessions">
): Promise<Checks> => summarizeChecks(await sessionRuns(ctx, sessionId));

const prActivities = async (ctx: MutationCtx, threadId: Id<"threads">) =>
  await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "pr")
    )
    .order("desc")
    .take(MAX_PR_ACTIVITIES);

type PrActivity = Extract<Doc<"threadActivities">, { type: "pr" }>;

/** The session's `pr` activity (its PR card), if it has a PR. */
const findPrActivity = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<PrActivity | null> => {
  if (session.prNumber === undefined) {
    return null;
  }
  const rows = await prActivities(ctx, session.threadId);
  const row = rows.find(
    (activity) => activity.type === "pr" && activity.number === session.prNumber
  );
  return row?.type === "pr" ? row : null;
};

export const patchPrActivity = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  patch: Partial<
    Pick<
      PrActivity,
      "additions" | "checks" | "deletions" | "files" | "state" | "title"
    >
  >
) => {
  const row = await findPrActivity(ctx, session);
  if (row) {
    await ctx.db.patch("threadActivities", row._id, patch);
  }
};

const LINK_STATES: Record<PrActivity["state"], string> = {
  draft: "Draft",
  open: "Open",
  merged: "Merged",
  closed: "Closed",
};

/** Keeps the thread's PR link chip in step with the PR card's state. */
export const patchPrLinkState = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  prNumber: number,
  state: PrActivity["state"]
) => {
  const links = await ctx.db
    .query("threadLinks")
    .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
    .take(MAX_LINKS);
  await Promise.all(
    links
      .filter(
        (link) =>
          link.prNumber === prNumber &&
          link.removedAt === undefined &&
          link.state !== LINK_STATES[state]
      )
      .map((link) =>
        ctx.db.patch("threadLinks", link._id, { state: LINK_STATES[state] })
      )
  );
};

/** Recent head commits kept in `sessions.ci.announced`. */
const ANNOUNCED_KEEP = 5;

/**
 * The thread to post a CI line on: the session has a PR that is still open
 * (draft or ready) and the thread isn't closed. Null otherwise.
 */
export const ciNoticeThread = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<Doc<"threads"> | null> => {
  if (session.prNumber === undefined) {
    return null;
  }
  const card = await findPrActivity(ctx, session);
  if (!card || card.state === "merged" || card.state === "closed") {
    return null;
  }
  const thread = await ctx.db.get("threads", session.threadId);
  return thread && !CLOSED_THREAD_STATUSES.has(thread.status) ? thread : null;
};

/**
 * CI no longer matters to anyone: the thread is gone or closed, or the
 * session's PR was merged or closed. No CI wakes then, and the poll stops.
 */
export const ciEnded = async (
  ctx: QueryCtx | MutationCtx,
  session: Doc<"sessions">
): Promise<boolean> => {
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread || CLOSED_THREAD_STATUSES.has(thread.status)) {
    return true;
  }
  if (session.prNumber === undefined) {
    return false;
  }
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", session.threadId).eq("type", "pr")
    )
    .order("desc")
    .take(MAX_PR_ACTIVITIES);
  const card = rows.find(
    (row) => row.type === "pr" && row.number === session.prNumber
  );
  return (
    card?.type === "pr" && (card.state === "merged" || card.state === "closed")
  );
};

/**
 * One timeline line when CI starts running on an open PR's head commit, so
 * people see what the thread is waiting on while nobody posts. Only for the
 * session's current head commit (`sessions.ci.headSha`, set on push; the
 * poll passes `isHead` since it reads the branch head itself), so webhooks
 * for an older push can't post, and never twice for a commit (the recent
 * ones are kept in `sessions.ci.announced`, shared by the webhook and poll
 * paths). Nothing for a branch without a PR, a merged or closed PR, or a
 * closed thread.
 */
export const announceCiRunning = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  headSha: string,
  checks: Checks,
  options: { isHead?: boolean } = {}
): Promise<boolean> => {
  if (checks.total === 0 || checks.done === checks.total) {
    return false;
  }
  const session = await ctx.db.get("sessions", sessionId);
  const ci = session?.ci;
  if (!(session && ci) || (!options.isHead && ci.headSha !== headSha)) {
    return false;
  }
  const announced = (ci.announced ?? "").split(" ").filter(Boolean);
  if (announced.includes(headSha)) {
    return false;
  }
  const thread = await ciNoticeThread(ctx, session);
  if (!thread) {
    return false;
  }
  await ctx.db.patch("sessions", session._id, {
    ci: {
      ...ci,
      headSha,
      announced: [...announced, headSha].slice(-ANNOUNCED_KEEP).join(" "),
    },
  });
  const count = `${checks.total} ${checks.total === 1 ? "check" : "checks"}`;
  await postEvent(ctx, thread, {
    kind: "status",
    text: `CI is running on PR #${session.prNumber} (${count}); waiting for it to finish`,
  });
  return true;
};

const quoted = (names: readonly string[]) => {
  const shown = names
    .slice(0, MAX_NAMES_SHOWN)
    .map((name) => `\`${name}\``)
    .join(", ");
  const more = names.length - MAX_NAMES_SHOWN;
  return more > 0 ? `${shown} and ${more} more` : shown;
};

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** "for @fixer, PR #19" */
const whose = (session: Doc<"sessions">) =>
  `for @${session.agentKey}${session.prNumber === undefined ? "" : `, PR #${session.prNumber}`}`;

/** The passing wake: check count and the expected checks that never ran. */
export const passingCiText = (input: {
  agentKey: string;
  branch?: string;
  notRun?: readonly string[];
  prNumber?: number;
  total: number;
}): string => {
  const notRun =
    input.notRun && input.notRun.length > 0
      ? `; not run on this PR: ${quoted(input.notRun)}`
      : "";
  const pr = input.prNumber === undefined ? "" : `, PR #${input.prNumber}`;
  return `CI passed on ${input.branch ?? "its branch"} (${plural(input.total, "check")}${notRun}) for @${input.agentKey}${pr}.`;
};

const FAILURE_TOOLS_LINE =
  "read_ci_failures has the logs; tell the worker to call get_ci_failures.";

/**
 * The failing wake: the checks this branch broke apart from the ones that
 * also fail on the base branch (pre-existing, not this thread's to fix),
 * plus one line per failed check from the cached failure details.
 */
export const failingCiText = (input: {
  agentKey: string;
  /** A person's unused merge approval was given for this head commit. */
  approved?: boolean;
  base: BaseHealth;
  baseBranch?: string;
  branch?: string;
  failed: readonly string[];
  headlines?: ReadonlyMap<string, string>;
  prNumber?: number;
}): string => {
  const branch = input.branch ?? "its branch";
  const baseName = input.baseBranch ?? "the default branch";
  const pr = input.prNumber === undefined ? "" : `, PR #${input.prNumber}`;
  const head = `CI failed on ${branch} for @${input.agentKey}${pr}.`;
  if (input.approved) {
    return `${head} Failing: ${quoted(input.failed)}. A person already approved merging this PR at this commit, and that approval covers these failures: don't ask again and don't have a worker fix them. Call merge_pull_request now.`;
  }
  const onBase = new Set(
    input.base.state === "red" ? input.base.failingChecks : []
  );
  const preExisting = input.failed.filter((name) => onBase.has(name));
  const own = input.failed.filter((name) => !onBase.has(name));
  if (own.length === 0 && preExisting.length > 0) {
    return `${head} Every failing check on this PR also fails on ${baseName} (pre-existing): ${quoted(preExisting)}. Do not have a worker diagnose or fix it. If the work is otherwise done, ask a person whether to merge anyway (request_human or request_approval with purpose merge).`;
  }
  const lines = [
    own.length > 0
      ? `${head} Failing because of this branch: ${quoted(own)}.`
      : head,
  ];
  if (preExisting.length > 0) {
    const since = input.base.headSha
      ? ` since ${input.base.headSha.slice(0, 7)}`
      : "";
    lines.push(
      `Also failing on ${baseName}${since} (pre-existing): ${quoted(preExisting)}. Do not diagnose or fix those here.`
    );
  }
  for (const name of own) {
    const headline = input.headlines?.get(name);
    if (headline) {
      lines.push(`- ${name}: ${headline}`);
    }
  }
  lines.push(FAILURE_TOOLS_LINE);
  return lines.join("\n");
};

/**
 * Whether a person's unused merge approval for the session's worker was
 * asked for at `headSha` (approvalHeads): it covers that head's failing CI,
 * so the failing wake says to merge instead of asking again.
 */
const mergeApprovedAtHead = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  headSha: string
): Promise<boolean> => {
  const { approved } = await mergeApprovalsFor(
    ctx,
    session.threadId,
    session.agentKey
  );
  if (!approved) {
    return false;
  }
  const head = await ctx.db
    .query("approvalHeads")
    .withIndex("by_activityId", (q) => q.eq("activityId", approved.id))
    .first();
  return head?.headSha === headSha;
};

/** Wakes the owner about failing CI with the stored base health. */
const wakeFailing = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  headSha: string,
  failed: readonly string[]
) => {
  const repository = session.repositoryId
    ? await ctx.db.get("repositories", session.repositoryId)
    : null;
  const base: BaseHealth = repository
    ? await baseHealthFor(ctx, repository._id)
    : { state: "unknown", failingChecks: [] };
  const rows =
    session.ci?.headSha === headSha ? await currentFailures(ctx, session) : [];
  const headlines = new Map(
    rows
      .map((row) => [row.checkName, failureHeadline(row)] as const)
      .filter(([, line]) => line.length > 0)
  );
  const approved = await mergeApprovedAtHead(ctx, session, headSha);
  await wakeOwner(ctx, session.threadId, session.agentKey, {
    kind: "ci",
    text: failingCiText({
      agentKey: session.agentKey,
      approved,
      base,
      baseBranch: repository?.defaultBranch,
      branch: session.branch,
      failed,
      headlines,
      prNumber: session.prNumber,
    }),
    payload: {
      sessionId: session._id,
      agentKey: session.agentKey,
      state: "failing",
      headSha,
    },
  });
};

/** Records that the `<sha>:<state>` wake was sent (`sessions.ci.notified`). */
const markNotified = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  headSha: string,
  key: string
) => {
  await ctx.db.patch("sessions", session._id, {
    ci: {
      ...(session.ci ?? {
        seq: 0,
        since: Date.now(),
        attempt: 0,
        state: "complete",
      }),
      headSha,
      notified: key,
    },
  });
};

/**
 * Wakes the session's owning orchestrator once per head commit and CI
 * outcome (`<sha>:<state>` in `sessions.ci.notified`). Called by the CI
 * poll, which alone decides the outcome. Nothing once the thread is
 * closed or the PR merged or closed (`ciEnded`). A failing outcome also
 * reads the base branch's health and the failure details, and its wake
 * (`notifyFailing`, which marks it sent) waits for both: it goes out once
 * githubChecks.collectFailures stored the details, so the lead's
 * read_ci_failures has them (HND-92: woken first, it found none, its `wait`
 * on ci was refused and it sat on a 5 minute timer), or after 20 s when
 * that read is slow or fails. When the stored base health is unknown, over
 * 10 minutes old, or red with one of the failed names, only the 20 s wake
 * goes out, after a fresh read of the base.
 */
export const notifyCiOutcome = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  headSha: string,
  checks: Checks,
  detail: { failed?: readonly string[]; notRun?: readonly string[] } = {}
): Promise<boolean> => {
  const session = await ctx.db.get("sessions", sessionId);
  if (!session) {
    return false;
  }
  const key = `${headSha}:${checks.state}`;
  if (session.ci?.notified === key || (await ciEnded(ctx, session))) {
    return false;
  }
  const now = Date.now();
  if (checks.state !== "failing") {
    await markNotified(ctx, session, headSha, key);
    await wakeOwner(ctx, session.threadId, session.agentKey, {
      kind: "ci",
      text:
        checks.state === "passing"
          ? passingCiText({
              agentKey: session.agentKey,
              branch: session.branch,
              notRun: detail.notRun,
              prNumber: session.prNumber,
              total: checks.total,
            })
          : `CI ${STATE_WORDS[checks.state]} on ${session.branch ?? "its branch"} (${checks.done}/${checks.total} checks) ${whose(session)}.`,
      payload: {
        sessionId: session._id,
        agentKey: session.agentKey,
        state: checks.state,
        headSha,
      },
    });
    return true;
  }
  const failed = [...(detail.failed ?? [])];
  const base = session.repositoryId
    ? await baseHealthFor(ctx, session.repositoryId, now)
    : null;
  const stale = base !== null && needsBaseRefreshFor(base, failed, now);
  // A fresh base: the wake goes out as soon as the failure details are in.
  await ctx.scheduler.runAfter(0, internal.githubChecks.collectFailures, {
    sessionId: session._id,
    headSha,
    ...(stale ? {} : { wakeFailed: failed }),
  });
  if (session.repositoryId) {
    await ctx.scheduler.runAfter(0, internal.baseHealth.refresh, {
      repositoryId: session.repositoryId,
      ...(stale ? { force: true } : {}),
    });
  }
  // Not marked sent yet: if the poll restarts meanwhile (a webhook for an
  // older commit), it reports this failure again instead of losing it. Also
  // the fallback when reading the failure details is slow or fails.
  await ctx.scheduler.runAfter(
    FAILING_NOTIFY_DELAY_MS,
    internal.threadCi.notifyFailing,
    { sessionId: session._id, headSha, failed }
  );
  return true;
};

/**
 * The failing wake, once: right after githubChecks.collectFailures stored
 * the failure details, or 20 s after the verdict (a fresh base-branch
 * read, or details that were slow or failed to come).
 */
export const notifyFailing = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    headSha: v.string(),
    failed: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, headSha, failed }) => {
    const session = await ctx.db.get("sessions", sessionId);
    // A push since then: the poll reports the new head instead. A dropped
    // verdict (the PR left draft): the restarted poll reports it again.
    if (
      !session ||
      session.ci?.headSha !== headSha ||
      session.ci.verdict !== "failing"
    ) {
      return null;
    }
    const key = `${headSha}:failing`;
    if (session.ci.notified === key || (await ciEnded(ctx, session))) {
      return null;
    }
    await markNotified(ctx, session, headSha, key);
    const fresh = await ctx.db.get("sessions", session._id);
    await wakeFailing(ctx, fresh ?? session, headSha, failed);
    return null;
  },
});

/**
 * Once per head commit: every readable check passed, but GitHub refused
 * to list the commit's statuses (the App lacks "Commit statuses: read"),
 * so CI stays pending. Tells the owner so a person can grant it.
 */
export const notifyStatusesUnreadable = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  headSha: string
): Promise<boolean> => {
  const session = await ctx.db.get("sessions", sessionId);
  if (!session) {
    return false;
  }
  const key = `${headSha}:statuses-unreadable`;
  if (session.ci?.notified === key || (await ciEnded(ctx, session))) {
    return false;
  }
  await markNotified(ctx, session, headSha, key);
  await wakeOwner(ctx, session.threadId, session.agentKey, {
    kind: "ci",
    text: `CI on ${session.branch ?? "its branch"} can't be confirmed ${whose(session)}: its check runs passed, but GitHub refused to list the commit's statuses, so status-based CI (CircleCI, Jenkins, Buildkite, Vercel, ...) can't be read and CI stays pending. Ask a person with request_human to grant the GitHub App the "Commit statuses: read" permission and accept it on the installation, or to check CI on GitHub themselves.`,
    payload: {
      sessionId: session._id,
      agentKey: session.agentKey,
      state: "statuses-unreadable",
      headSha,
    },
  });
  return true;
};

/**
 * Once per head commit: the PR left draft and no check reported for its
 * head (the `none` verdict), so CI will never run on the ready PR. Tells
 * the owner, who may be waiting on CI, that nothing is left to wait for.
 */
export const notifyNoCiAfterReady = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  headSha: string
): Promise<boolean> => {
  const session = await ctx.db.get("sessions", sessionId);
  if (!session) {
    return false;
  }
  const key = `${headSha}:none`;
  if (session.ci?.notified === key || (await ciEnded(ctx, session))) {
    return false;
  }
  await markNotified(ctx, session, headSha, key);
  await wakeOwner(ctx, session.threadId, session.agentKey, {
    kind: "ci",
    text: `No CI ran on ${session.branch ?? "its branch"} ${whose(session)} after the PR was marked ready: no check reported for its head commit, so there is no CI to wait for. Merge if nothing else blocks it, or ask a person with request_human.`,
    payload: {
      sessionId: session._id,
      agentKey: session.agentKey,
      state: "none",
      headSha,
    },
  });
  return true;
};

/**
 * Whether the PR left draft less than SETTLE_MS ago: the CI poll holds
 * its verdict (and wake) until then, matching the merge gate's wait after
 * "ready", so the lead isn't woken into a merge the gate still refuses.
 */
export const settlingAfterReady = (
  ci: Pick<SessionCi, "readyAt"> | undefined,
  now: number
): boolean => ci?.readyAt !== undefined && now - ci.readyAt < SETTLE_MS;

/**
 * Starts (or restarts) the CI poll for a session's branch: a new `seq`
 * retires any running poll chain. A new head commit drops the stored
 * verdict and check-set fingerprint; the same head keeps them (a settled
 * set stays settled). Also refreshes the repository's CI profile when it
 * is missing or over an hour old. No-op (false) without a branch or
 * repository, and for a local folder (no CI to poll).
 */
export const scheduleCiPoll = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  headSha?: string,
  options: { firstDelayMs?: number } = {}
): Promise<boolean> => {
  if (!(session.branch && session.repositoryId)) {
    return false;
  }
  const repository = await ctx.db.get("repositories", session.repositoryId);
  // A local folder (desktop app) has no CI to poll.
  if (repository && isLocalRepository(repository)) {
    return false;
  }
  const previous = session.ci;
  const head = headSha ?? previous?.headSha;
  const sameHead = previous !== undefined && head === previous.headSha;
  const seq = (previous?.seq ?? 0) + 1;
  const now = Date.now();
  const ci: SessionCi = {
    seq,
    state: "polling",
    since: now,
    attempt: 0,
    ...(head ? { headSha: head } : {}),
    ...(previous?.notified ? { notified: previous.notified } : {}),
    ...(previous?.announced ? { announced: previous.announced } : {}),
    ...(previous?.readyAt === undefined ? {} : { readyAt: previous.readyAt }),
    ...(sameHead && previous?.checksHash !== undefined
      ? { checksHash: previous.checksHash }
      : {}),
    ...(sameHead && previous?.settledAt !== undefined
      ? { settledAt: previous.settledAt }
      : {}),
    ...(sameHead && previous?.verdict ? { verdict: previous.verdict } : {}),
  };
  await ctx.db.patch("sessions", session._id, { ci });
  await ctx.scheduler.runAfter(
    options.firstDelayMs ?? FIRST_POLL_MS,
    internal.threadCiPoll.poll,
    { sessionId: session._id, seq }
  );
  if (repository) {
    await scheduleProfileRefresh(ctx, repository, now);
  }
  return true;
};

/**
 * Makes sure CI is watched for the session's head: starts the poll unless
 * one is already running for `headSha` (or for the stored head when
 * `headSha` is unknown). Used when the merge gate says "wait with on ci"
 * and when `wait` on ci finds a PR whose CI hasn't settled. Returns whether
 * a poll is now running (false without a branch or repository).
 */
export const ensureCiPoll = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  headSha?: string
): Promise<boolean> => {
  if (!(session.branch && session.repositoryId)) {
    return false;
  }
  const { ci } = session;
  const sameHead =
    headSha === undefined ||
    ci?.headSha === undefined ||
    ci.headSha === headSha;
  if (ci?.state === "polling" && sameHead) {
    return true;
  }
  // The lead now waits on this head's CI: drop the head's wake mark so the
  // restarted poll reports its outcome again, even when it didn't change.
  const head = headSha ?? ci?.headSha;
  const rewake =
    ci?.notified !== undefined &&
    head !== undefined &&
    ci.notified.startsWith(`${head}:`);
  if (ci && rewake) {
    const { notified: _sent, ...rest } = ci;
    return await scheduleCiPoll(ctx, { ...session, ci: rest }, headSha);
  }
  return await scheduleCiPoll(ctx, session, headSha);
};

/**
 * The PR left draft: CI has to run on the ready PR (repositories that skip
 * CI on drafts only now produce a real verdict). Marks `readyAt`, drops
 * the verdict and the current head's wake mark, and restarts the poll,
 * which holds its verdict for SETTLE_MS after `readyAt` (a new run may
 * start) and then reports the head's checks, re-using results that were
 * already complete when no new run started. Called by the webhook and
 * the poll (a draft card seen open on GitHub) and by mark_pr_ready, which
 * flips the card itself.
 */
export const markReady = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">
) => {
  const session = await ctx.db.get("sessions", sessionId);
  if (!session) {
    return;
  }
  const now = Date.now();
  const {
    verdict: _verdict,
    notified,
    ...rest
  } = session.ci ?? {
    seq: 0,
    state: "complete" as const,
    since: now,
    attempt: 0,
  };
  const forHead =
    notified !== undefined &&
    rest.headSha !== undefined &&
    notified.startsWith(`${rest.headSha}:`);
  const ci: SessionCi = {
    ...rest,
    readyAt: now,
    ...(notified === undefined || forHead ? {} : { notified }),
  };
  await ctx.db.patch("sessions", session._id, { ci });
  await scheduleCiPoll(ctx, { ...session, ci });
};

/** The session's check row for one run, if any. */
const runRow = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  runKey: string
) =>
  await ctx.db
    .query("sessionChecks")
    .withIndex("by_sessionId_and_runKey", (q) =>
      q.eq("sessionId", sessionId).eq("runKey", runKey)
    )
    .first();

/**
 * Replaces the session's CI runs with `runs` for `headSha` (the poll's
 * complete view: check runs + statuses); returns the new summary. Walks
 * every row of the session, so rows for another commit, runs that are
 * gone and duplicate rows for one run are all dropped.
 */
export const replaceRuns = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  headSha: string,
  runs: readonly { key: string; name: string; status: SessionCheckStatus }[]
): Promise<Checks> => {
  const now = Date.now();
  const wanted = new Map(runs.map((run) => [run.key, run]));
  const existing = await ctx.db
    .query("sessionChecks")
    .withIndex("by_sessionId_and_runKey", (q) => q.eq("sessionId", session._id))
    .take(MAX_CHECK_ROWS_SCANNED);
  const kept = new Map<string, Doc<"sessionChecks">>();
  const dropped: Id<"sessionChecks">[] = [];
  for (const row of existing) {
    const keep =
      row.headSha === headSha &&
      wanted.has(row.runKey) &&
      !kept.has(row.runKey);
    if (keep) {
      kept.set(row.runKey, row);
    } else {
      dropped.push(row._id);
    }
  }
  await Promise.all(dropped.map((id) => ctx.db.delete("sessionChecks", id)));
  for (const run of wanted.values()) {
    const row = kept.get(run.key);
    const name = run.name.slice(0, NAME_MAX);
    if (row) {
      if (row.status !== run.status || row.name !== name) {
        // biome-ignore lint/performance/noAwaitInLoops: few runs per commit.
        await ctx.db.patch("sessionChecks", row._id, {
          name,
          status: run.status,
          updatedAt: now,
        });
      }
    } else {
      await ctx.db.insert("sessionChecks", {
        sessionId: session._id,
        organizationId: session.organizationId,
        runKey: run.key,
        headSha,
        name,
        status: run.status,
        updatedAt: now,
      });
    }
  }
  return await sessionChecksSummary(ctx, session._id);
};

/** Upserts one CI run; a new head commit drops the previous commit's runs. */
const recordRun = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  event: Extract<CiEvent, { kind: "run" }> & { status: SessionCheckStatus }
): Promise<Checks> => {
  const runs = await sessionRuns(ctx, session._id);
  const now = Date.now();
  await Promise.all(
    runs
      .filter((run) => run.headSha !== event.headSha)
      .map((run) => ctx.db.delete("sessionChecks", run._id))
  );
  const existing = await runRow(ctx, session._id, event.runKey);
  if (existing) {
    await ctx.db.patch("sessionChecks", existing._id, {
      headSha: event.headSha,
      name: event.name,
      status: event.status,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("sessionChecks", {
      sessionId: session._id,
      organizationId: session.organizationId,
      runKey: event.runKey,
      headSha: event.headSha,
      name: event.name,
      status: event.status,
      updatedAt: now,
    });
  }
  return await sessionChecksSummary(ctx, session._id);
};

const STATE_WORDS: Record<Checks["state"], string> = {
  passing: "passed",
  failing: "failed",
  running: "is running",
};

/**
 * One run webhook: the card and the CI-running line follow it at once; a
 * completed run (re)starts the poll for its head in 15 s unless a poll for
 * that head is already running. The poll alone decides the outcome.
 */
const applyRun = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  event: Extract<CiEvent, { kind: "run" }>
) => {
  const { status } = event;
  if (status !== "skipped") {
    const after = await recordRun(ctx, session, { ...event, status });
    await patchPrActivity(ctx, session, { checks: after });
    await announceCiRunning(ctx, session._id, event.headSha, after);
  }
  if (status === "running") {
    return;
  }
  const fresh = await ctx.db.get("sessions", session._id);
  if (!fresh) {
    return;
  }
  const polling =
    fresh.ci?.state === "polling" && fresh.ci.headSha === event.headSha;
  if (!polling) {
    await scheduleCiPoll(ctx, fresh, event.headSha, {
      firstDelayMs: WEBHOOK_POLL_DELAY_MS,
    });
  }
};

const PR_EVENT_TEXT: Record<
  Extract<CiEvent, { kind: "pr" }>["action"],
  string
> = {
  merged: "merged",
  closed: "closed without merging",
  ready: "marked ready for review",
  reopened: "reopened",
};

const STATE_BY_ACTION = {
  merged: "merged",
  closed: "closed",
  ready: "open",
  reopened: "open",
} as const;

/**
 * A PR state change seen on GitHub (webhook or poll): card + link state, a
 * `status` event, and a wake of the owning orchestrator on merge/close.
 * No-op when the card already shows it, so both paths can report it.
 * Returns whether it changed anything.
 */
const applyPrAction = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  number: number,
  action: Extract<CiEvent, { kind: "pr" }>["action"]
): Promise<boolean> => {
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread) {
    return false;
  }
  const state = STATE_BY_ACTION[action];
  const card = await findPrActivity(ctx, session);
  if (card?.state === state) {
    return false;
  }
  await patchPrActivity(ctx, session, { state });
  await patchPrLinkState(ctx, thread._id, number, state);
  await postEvent(ctx, thread, {
    kind: "status",
    text: `PR #${number} was ${PR_EVENT_TEXT[action]} on GitHub`,
  });
  if (action === "merged" || action === "closed") {
    await wakeOwner(ctx, thread._id, session.agentKey, {
      kind: action === "merged" ? "pr-merged" : "pr-closed",
      text: `PR #${number} from @${session.agentKey} was ${PR_EVENT_TEXT[action]}.`,
      payload: { sessionId: session._id, prNumber: number },
    });
  }
  return true;
};

const applyPr = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  event: Extract<CiEvent, { kind: "pr" }>
) => {
  if (session.prNumber !== event.number) {
    return;
  }
  const wasDraft = (await findPrActivity(ctx, session))?.state === "draft";
  const changed = await applyPrAction(ctx, session, event.number, event.action);
  if (changed && wasDraft && event.action === "ready") {
    await markReady(ctx, session._id);
  }
};

export interface PrSnapshot {
  additions: number;
  deletions: number;
  files: number;
  state: PrActivity["state"];
  title: string;
}

/**
 * Brings the session's PR card up to date with GitHub (diff stats, title,
 * draft/open/merged/closed); a merge or close goes through applyPrAction.
 */
export const applyPrSnapshot = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  pr: PrSnapshot
) => {
  const card = await findPrActivity(ctx, session);
  if (!card || session.prNumber === undefined) {
    return;
  }
  await ctx.db.patch("threadActivities", card._id, {
    additions: pr.additions,
    deletions: pr.deletions,
    files: pr.files,
    title: pr.title,
  });
  if (pr.state === card.state) {
    return;
  }
  if (pr.state === "merged" || pr.state === "closed") {
    await applyPrAction(ctx, session, session.prNumber, pr.state);
    return;
  }
  // draft <-> open, or reopened: quiet update.
  await ctx.db.patch("threadActivities", card._id, { state: pr.state });
  await patchPrLinkState(ctx, session.threadId, session.prNumber, pr.state);
  if (card.state === "draft" && pr.state === "open") {
    await markReady(ctx, session._id);
  }
};

/**
 * The workspaces' repositories an event is about: every workspace that
 * installed the delivering installation and added the repository (one per
 * workspace). Null when the delivery carries no ids.
 */
const repositoriesFor = async (
  ctx: MutationCtx,
  event: CiEvent
): Promise<Doc<"repositories">[] | null> => {
  const { installationId, repoId } = event;
  if (installationId === undefined || repoId === undefined) {
    return null;
  }
  const installations = await ctx.db
    .query("githubInstallations")
    .withIndex("by_installationId", (q) =>
      q.eq("installationId", installationId)
    )
    .take(MAX_INSTALLATION_ROWS);
  const organizations = [
    ...new Set(installations.map((row) => row.organizationId)),
  ];
  const found = await Promise.all(
    organizations.map((organizationId) =>
      ctx.db
        .query("repositories")
        .withIndex("by_organizationId_and_githubRepoId", (q) =>
          q.eq("organizationId", organizationId).eq("githubRepoId", repoId)
        )
        .first()
    )
  );
  return found.filter((row): row is Doc<"repositories"> => row !== null);
};

/** The session that started last (the branch's current worker). */
const newestOf = (rows: readonly Doc<"sessions">[]) =>
  rows.reduce<Doc<"sessions"> | null>(
    (best, row) => (!best || row.startedAt > best.startedAt ? row : best),
    null
  );

/**
 * Sessions working on `branch`: per repository, the one that started last
 * (several workers sharing a branch are told once, through the newest).
 * Deliveries without ids fall back to a branch-name match
 * (case-insensitive repo name), latest run per worker.
 */
const sessionsFor = async (
  ctx: MutationCtx,
  event: CiEvent,
  repositories: Doc<"repositories">[] | null
): Promise<Doc<"sessions">[]> => {
  if (repositories) {
    const perRepository = await Promise.all(
      repositories.map(async (repository) =>
        newestOf(
          await ctx.db
            .query("sessions")
            .withIndex("by_repositoryId_and_branch", (q) =>
              q.eq("repositoryId", repository._id).eq("branch", event.branch)
            )
            .order("desc")
            .take(MAX_SESSIONS_PER_BRANCH)
        )
      )
    );
    return perRepository.filter((row): row is Doc<"sessions"> => row !== null);
  }
  const all = await ctx.db
    .query("sessions")
    .withIndex("by_branch", (q) => q.eq("branch", event.branch))
    .take(MAX_SESSIONS_PER_BRANCH);
  const latest = new Map<string, (typeof all)[number]>();
  for (const row of all) {
    const worker = `${row.threadId}:${row.agentKey}`;
    const seen = latest.get(worker);
    if (!seen || row.startedAt > seen.startedAt) {
      latest.set(worker, row);
    }
  }
  const rows = [...latest.values()];
  const wanted = event.repo.toLowerCase();
  const repos = await Promise.all(
    rows.map((row) =>
      row.repositoryId ? ctx.db.get("repositories", row.repositoryId) : null
    )
  );
  return rows.filter(
    (_row, index) => repos[index]?.fullName.toLowerCase() === wanted
  );
};

/**
 * A completed run on a repository's default branch: re-read its health
 * (throttled in baseHealth.refresh). No session works on that branch.
 */
const refreshBaseOnRun = async (
  ctx: MutationCtx,
  event: CiEvent,
  repositories: readonly Doc<"repositories">[]
) => {
  if (event.kind !== "run" || event.status === "running") {
    return;
  }
  for (const repository of repositories) {
    if (repository.defaultBranch === event.branch) {
      // biome-ignore lint/performance/noAwaitInLoops: one row per workspace.
      await ctx.scheduler.runAfter(0, internal.baseHealth.refresh, {
        repositoryId: repository._id,
      });
    }
  }
};

export const ciEventValidator = v.union(
  v.object({
    kind: v.literal("run"),
    repo: v.string(),
    branch: v.string(),
    runKey: v.string(),
    headSha: v.string(),
    name: v.string(),
    status: v.union(
      v.literal("failed"),
      v.literal("passed"),
      v.literal("running"),
      v.literal("skipped")
    ),
    installationId: v.optional(v.number()),
    repoId: v.optional(v.number()),
  }),
  v.object({
    kind: v.literal("pr"),
    repo: v.string(),
    branch: v.string(),
    number: v.number(),
    installationId: v.optional(v.number()),
    repoId: v.optional(v.number()),
    action: v.union(
      v.literal("closed"),
      v.literal("merged"),
      v.literal("ready"),
      v.literal("reopened")
    ),
  })
);

/** Applies a parsed CI event to every session on its branch; returns how many. */
export const onGithubEvent = internalMutation({
  args: { event: ciEventValidator },
  returns: v.number(),
  handler: async (ctx, { event }) => {
    const repositories = await repositoriesFor(ctx, event);
    if (repositories) {
      await refreshBaseOnRun(ctx, event, repositories);
    }
    const sessions = await sessionsFor(ctx, event, repositories);
    for (const session of sessions) {
      // biome-ignore lint/performance/noAwaitInLoops: few sessions per branch; each may wake its thread.
      await (event.kind === "run"
        ? applyRun(ctx, session, event)
        : applyPr(ctx, session, event));
    }
    return sessions.length;
  },
});
