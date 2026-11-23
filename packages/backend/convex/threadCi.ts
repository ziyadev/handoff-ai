import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { wakeOwner } from "./orchestratorWake";
import { postEvent } from "./threadCore";
import type { Checks } from "./threadModel";
import { CLOSED_THREAD_STATUSES, summarizeChecks } from "./threadModel";

// GitHub CI routing for thread sessions (docs/threads-runtime-design.md,
// Triggers 5): `workflow_run`, `check_suite` and `pull_request` webhooks whose
// head branch is a session's work branch update that session's CI runs
// (`sessionChecks`), the thread's `pr` activity checks, and wake the
// orchestrator when CI completes or the PR is merged/closed. Runs alongside
// the normal signal path (signalIngest.handleGithubDelivery).

const MAX_SESSIONS_PER_BRANCH = 10;
const MAX_CHECK_RUNS = 50;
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
      status: "failed" | "passed" | "running";
    }
  | {
      kind: "pr";
      repo: string;
      branch: string;
      number: number;
      action: "closed" | "merged" | "ready" | "reopened";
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

const runStatus = (
  status: string | undefined,
  conclusion: string | undefined
): "failed" | "passed" | "running" => {
  if (status !== "completed") {
    return "running";
  }
  return conclusion && FAILED.has(conclusion) ? "failed" : "passed";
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

/**
 * Wakes the session's owning orchestrator once per head commit and CI
 * outcome (`<sha>:<state>` in `sessions.ci.notified`), whichever of the
 * webhook and the poll sees it first.
 */
export const notifyCiOutcome = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  headSha: string,
  checks: Checks
): Promise<boolean> => {
  const session = await ctx.db.get("sessions", sessionId);
  if (!session) {
    return false;
  }
  const key = `${headSha}:${checks.state}`;
  if (session.ci?.notified === key) {
    return false;
  }
  const now = Date.now();
  await ctx.db.patch("sessions", session._id, {
    ci: {
      ...(session.ci ?? { seq: 0, since: now, attempt: 0 }),
      state: "complete",
      headSha,
      notified: key,
    },
  });
  await wakeOwner(ctx, session.threadId, session.agentKey, {
    kind: "ci",
    text: `CI ${STATE_WORDS[checks.state]} on ${session.branch ?? "its branch"} (${checks.done}/${checks.total} checks) for @${session.agentKey}${session.prNumber === undefined ? "" : `, PR #${session.prNumber}`}.`,
    payload: {
      sessionId: session._id,
      agentKey: session.agentKey,
      state: checks.state,
      headSha,
    },
  });
  return true;
};

/**
 * Replaces the session's CI runs with `runs` for `headSha` (the poll's
 * complete view: check runs + statuses); returns the new summary.
 */
export const replaceRuns = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  headSha: string,
  runs: readonly { key: string; name: string; status: SessionCheckStatus }[]
): Promise<Checks> => {
  const existing = await sessionRuns(ctx, session._id);
  const now = Date.now();
  const wanted = new Map(runs.map((run) => [run.key, run]));
  await Promise.all(
    existing
      .filter((row) => row.headSha !== headSha || !wanted.has(row.runKey))
      .map((row) => ctx.db.delete("sessionChecks", row._id))
  );
  for (const run of wanted.values()) {
    const row = existing.find(
      (item) => item.runKey === run.key && item.headSha === headSha
    );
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
  event: Extract<CiEvent, { kind: "run" }>
): Promise<{ before: Checks; after: Checks }> => {
  const runs = await sessionRuns(ctx, session._id);
  const before = summarizeChecks(
    runs.filter((run) => run.headSha === event.headSha)
  );
  const now = Date.now();
  await Promise.all(
    runs
      .filter((run) => run.headSha !== event.headSha)
      .map((run) => ctx.db.delete("sessionChecks", run._id))
  );
  const existing = runs.find((run) => run.runKey === event.runKey);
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
  return { before, after: await sessionChecksSummary(ctx, session._id) };
};

const STATE_WORDS: Record<Checks["state"], string> = {
  passing: "passed",
  failing: "failed",
  running: "is running",
};

const applyRun = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  event: Extract<CiEvent, { kind: "run" }>
) => {
  const { before, after } = await recordRun(ctx, session, event);
  await patchPrActivity(ctx, session, { checks: after });
  await announceCiRunning(ctx, session._id, event.headSha, after);
  const completedNow =
    after.total > 0 &&
    after.done === after.total &&
    (before.done !== before.total ||
      before.total !== after.total ||
      before.state !== after.state);
  if (!completedNow) {
    return;
  }
  await notifyCiOutcome(ctx, session._id, event.headSha, after);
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
 */
const applyPrAction = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  number: number,
  action: Extract<CiEvent, { kind: "pr" }>["action"]
) => {
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread) {
    return;
  }
  const state = STATE_BY_ACTION[action];
  const card = await findPrActivity(ctx, session);
  if (card?.state === state) {
    return;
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
};

const applyPr = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  event: Extract<CiEvent, { kind: "pr" }>
) => {
  if (session.prNumber !== event.number) {
    return;
  }
  await applyPrAction(ctx, session, event.number, event.action);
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
};

/**
 * Sessions working on `branch` in `repo` (case-insensitive repo match). A
 * worker that ran again keeps its branch, so only its latest run counts.
 */
const sessionsFor = async (ctx: MutationCtx, repo: string, branch: string) => {
  const all = await ctx.db
    .query("sessions")
    .withIndex("by_branch", (q) => q.eq("branch", branch))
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
  const wanted = repo.toLowerCase();
  const repos = await Promise.all(
    rows.map((row) =>
      row.repositoryId ? ctx.db.get("repositories", row.repositoryId) : null
    )
  );
  return rows.filter(
    (_row, index) => repos[index]?.fullName.toLowerCase() === wanted
  );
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
      v.literal("running")
    ),
  }),
  v.object({
    kind: v.literal("pr"),
    repo: v.string(),
    branch: v.string(),
    number: v.number(),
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
    const sessions = await sessionsFor(ctx, event.repo, event.branch);
    for (const session of sessions) {
      // biome-ignore lint/performance/noAwaitInLoops: few sessions per branch; each may wake its thread.
      await (event.kind === "run"
        ? applyRun(ctx, session, event)
        : applyPr(ctx, session, event));
    }
    return sessions.length;
  },
});
