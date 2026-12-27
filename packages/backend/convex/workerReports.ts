import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { handoffError } from "./handoffTools/actor";
import { actorValidator } from "./handoffTools/types";
import { notifyHumanRequest, requestRecipients } from "./inboxNotify";
import { wakeOwner } from "./orchestratorWake";
import type { PresentedFile } from "./presentedFileModel";
import { rateLimiter } from "./ratelimits";
import { FINISHED_THREAD, settleAttention } from "./threadAttention";
import {
  insertActivity,
  markSessionReported,
  sessionAgent,
  setAgentStatus,
} from "./threadCore";
import type { Fact } from "./threadModel";
import {
  clipLine,
  isTerminalSession,
  openAsks,
  sameQuestion,
  settleAsks,
} from "./threadModel";
import type { ReportStatus, WorkerReport } from "./workerReportModel";
import {
  PROGRESS_TEXT_MAX,
  QUESTION_MAX,
  REPORT_FACTS_MAX,
  reportFactValidator,
  reportFindingValidator,
  reportStatusValidator,
} from "./workerReportModel";

// Worker reporting (docs/handoff-mcp-design.md section 5). The handoff MCP
// worker tools (handoffTools/worker.ts) land here, for the worker's own
// session only:
// - report_result stores the turn's report; sessions.finishTurn takes it and
//   posts the `update` card once with the worker's own summary (no summary
//   model), then wakes the orchestrator with the structured report.
// - post_progress sets the agent's live line (rate limited).
// - ask_orchestrator wakes the owning orchestrator with a question.

const MAX_PENDING = 20;
const ACTIVITY_MAX = 120;
const WAKE_TEXT_MAX = 1500;
const POSTED_LOOKUP = 20;

/** The worker's session, checked against the actor (live, same thread and org). */
const workerSession = async (
  ctx: MutationCtx,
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
  if (isTerminalSession(session.state)) {
    throw handoffError("invalid", "This session has ended.");
  }
  return session;
};

const pendingReports = async (ctx: MutationCtx, sessionId: Id<"sessions">) =>
  await ctx.db
    .query("workerReports")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .take(MAX_PENDING);

/** Drops reports of a turn that never finished (a new turn is starting). */
export const clearPendingReports = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">
): Promise<void> => {
  for (const row of await pendingReports(ctx, sessionId)) {
    // biome-ignore lint/performance/noAwaitInLoops: at most a few rows.
    await ctx.db.delete("workerReports", row._id);
  }
};

/** The session's report for the turn that just finished (consumed), if any. */
export const takeReport = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">
): Promise<WorkerReport | null> => {
  const rows = await pendingReports(ctx, sessionId);
  const latest = rows.reduce<(typeof rows)[number] | null>(
    (best, row) => (best && best.at > row.at ? best : row),
    null
  );
  await clearPendingReports(ctx, sessionId);
  if (!latest) {
    return null;
  }
  const { _id, _creationTime, ...report } = latest;
  return report;
};

// ---- Tool entry points (handoffTools/worker.ts) -----------------------------------

export const REPORT_RECORDED = "Recorded. End your turn now.";

/** report_result: replaces the turn's report (the last call wins). */
export const recordReport = internalMutation({
  args: {
    actor: actorValidator,
    status: reportStatusValidator,
    summary: v.string(),
    facts: v.array(reportFactValidator),
    findings: v.array(reportFindingValidator),
  },
  returns: v.string(),
  handler: async (ctx, { actor, ...report }) => {
    const session = await workerSession(ctx, actor);
    await clearPendingReports(ctx, session._id);
    await ctx.db.insert("workerReports", {
      organizationId: session.organizationId,
      threadId: session.threadId,
      sessionId: session._id,
      agentKey: session.agentKey,
      ...report,
      at: Date.now(),
    });
    return REPORT_RECORDED;
  },
});

/** post_progress: the agent's live line only (never the timeline). */
export const postProgress = internalMutation({
  args: { actor: actorValidator, text: v.string() },
  returns: v.string(),
  handler: async (ctx, { actor, text }) => {
    const session = await workerSession(ctx, actor);
    const status = await rateLimiter.limit(ctx, "workerProgress", {
      key: session._id,
    });
    if (!status.ok) {
      throw handoffError(
        "rate_limited",
        "Too frequent: post progress at most once every 10 seconds."
      );
    }
    const agent = await sessionAgent(ctx, session);
    if (agent && session.driver.kind === "agent") {
      await setAgentStatus(
        ctx,
        agent,
        "working",
        clipLine(text, PROGRESS_TEXT_MAX)
      );
    }
    return "Posted.";
  },
});

export const QUESTION_SENT =
  "Sent. End your turn with report_result status needs_input; the answer arrives as your next message.";

/**
 * The question shows in the thread and waits in the inbox of whoever answers
 * for it (inboxNotify.requestRecipients), so it isn't lost when the
 * orchestrator can't settle it. It leaves To-do when a person replies in the
 * thread or the orchestrator answers the worker (threadOps.messageWorker).
 */
const askPeople = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  question: string
): Promise<void> => {
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread || FINISHED_THREAD.has(thread.status)) {
    return;
  }
  const actorKey = session.agentKey;
  // One open ask per worker: the same question again keeps the open card.
  const [open] = await openAsks(ctx, thread._id, actorKey);
  if (open && sameQuestion(open.body, question)) {
    return;
  }
  await settleAsks(ctx, thread._id, {
    state: "superseded",
    authorKey: actorKey,
  });
  const recipients = await requestRecipients(ctx, thread, actorKey, undefined);
  const activityId = await insertActivity(ctx, thread, {
    type: "message",
    authorKey: actorKey,
    authorId: actorKey,
    body: question,
    ask: { state: "open", userIds: [...recipients] },
  });
  await notifyHumanRequest(ctx, thread, {
    activityId,
    actorKey,
    question,
    recipients,
  });
  await settleAttention(ctx, thread._id);
};

/** ask_orchestrator: wakes the orchestrator that owns this worker. */
export const askOrchestrator = internalMutation({
  args: { actor: actorValidator, question: v.string() },
  returns: v.string(),
  handler: async (ctx, { actor, question }) => {
    const session = await workerSession(ctx, actor);
    const status = await rateLimiter.limit(ctx, "workerQuestion", {
      key: session._id,
    });
    if (!status.ok) {
      throw handoffError(
        "rate_limited",
        "Too many questions this hour. Finish with report_result status blocked instead."
      );
    }
    const agent = await sessionAgent(ctx, session);
    const owner = agent?.delegatedByKey ?? "handoff";
    if (agent) {
      await setAgentStatus(ctx, agent, "needs-you", `Waiting on @${owner}`);
    }
    await askPeople(ctx, session, clipLine(question, QUESTION_MAX));
    await wakeOwner(ctx, session.threadId, session.agentKey, {
      kind: "worker-question",
      text: `@${session.agentKey} asks: ${clipLine(question, QUESTION_MAX)} (answer with message_worker)`,
      payload: { sessionId: session._id, agentKey: session.agentKey },
    });
    return QUESTION_SENT;
  },
});

// ---- Turn end (sessions.finishTurn) -----------------------------------------------

/** Report facts first, then the turn's git facts, capped (labels unique). */
export const mergeReportFacts = (
  reported: readonly { label: string; value: string }[],
  git: readonly Fact[]
): Fact[] => {
  const merged: Fact[] = [];
  const labels = new Set<string>();
  for (const fact of [...reported, ...git]) {
    const key = fact.label.trim().toLowerCase();
    if (merged.length >= REPORT_FACTS_MAX || labels.has(key)) {
      continue;
    }
    labels.add(key);
    merged.push(fact);
  }
  return merged;
};

const AGENT_STATUS: Record<ReportStatus, "done" | "needs-you"> = {
  done: "done",
  blocked: "needs-you",
  needs_input: "needs-you",
};

/** A research worker's report card verdict. */
const REPORT_VERDICT: Record<
  ReportStatus,
  "action-needed" | "blocked" | "clear"
> = {
  done: "clear",
  blocked: "blocked",
  needs_input: "action-needed",
};

const STATUS_LABEL: Record<ReportStatus, string> = {
  done: "done",
  blocked: "blocked",
  needs_input: "needs input",
};

/** The orchestrator's wake text: `@fixer finished (done): … · facts · findings`. */
export const reportWakeText = (
  agentKey: string,
  report: Pick<WorkerReport, "findings" | "status" | "summary">,
  facts: readonly Fact[]
): string => {
  const parts = [
    `@${agentKey} finished (${STATUS_LABEL[report.status]}): ${report.summary}`,
  ];
  if (facts.length > 0) {
    parts.push(facts.map((fact) => `${fact.label}: ${fact.value}`).join(", "));
  }
  if (report.findings.length > 0) {
    parts.push(
      `findings: ${report.findings
        .map(
          (finding) =>
            `${finding.title} (${finding.severity}${finding.ref ? `, ${finding.ref}` : ""})${finding.detail ? `: ${finding.detail}` : ""}`
        )
        .join("; ")}`
    );
  }
  return clipLine(parts.join(" · "), WAKE_TEXT_MAX);
};

export interface ReportedTurn {
  at: number;
  /** Files the turn's final reply presents (presentedFileModel.ts). */
  attachments?: PresentedFile[];
  facts: Fact[];
  report: WorkerReport;
  wake: { branch?: string; filesChanged?: number; pushed: boolean };
}

/**
 * Posts an agent turn's `update` card from its report: the summary verbatim
 * (no summary model, so it's posted once and never changes), sets the agent
 * status from the report and wakes the owner with the structured report.
 * Idempotent per (session, `at`) like threadSummaries.postUpdate.
 */
export const postReportedUpdate = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  turn: ReportedTurn
): Promise<void> => {
  const { report } = turn;
  // A research worker (no repository) delivers findings, not commits: its
  // report card shows them in the thread (and the chat's back-report).
  const asFindings =
    !(session.repositoryId || session.branch) && report.findings.length > 0;
  const type = asFindings ? "report" : "update";
  const posted = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", type).eq("at", turn.at)
    )
    .take(POSTED_LOOKUP);
  if (
    posted.some(
      (row) =>
        (row.type === "update" && row.sessionId === session._id) ||
        (row.type === "report" && row.authorKey === session.agentKey)
    )
  ) {
    return;
  }
  const agent = await sessionAgent(ctx, session);
  if (asFindings) {
    await insertActivity(
      ctx,
      thread,
      {
        type: "report",
        authorKey: session.agentKey,
        authorId: session.agentKey,
        toId: agent?.delegatedByKey ?? session.agentKey,
        verdict: REPORT_VERDICT[report.status],
        summary: report.summary,
        findings: report.findings.map((finding, index) => ({
          id: `f${index + 1}`,
          ...finding,
        })),
        cost: session.costUsd,
        ...(turn.attachments ? { attachments: turn.attachments } : {}),
      },
      { at: turn.at }
    );
  } else {
    await insertActivity(
      ctx,
      thread,
      {
        type: "update",
        authorKey: session.agentKey,
        authorId: session.agentKey,
        summary: report.summary,
        ...(turn.facts.length > 0 ? { facts: turn.facts } : {}),
        ...(turn.attachments ? { attachments: turn.attachments } : {}),
        sessionId: session._id,
      },
      { at: turn.at }
    );
  }
  await markSessionReported(ctx, session, turn.at);
  if (agent) {
    await setAgentStatus(
      ctx,
      agent,
      AGENT_STATUS[report.status],
      clipLine(report.summary, ACTIVITY_MAX)
    );
  }
  await wakeOwner(ctx, thread._id, session.agentKey, {
    kind: "worker-finished",
    text: reportWakeText(session.agentKey, report, turn.facts),
    payload: {
      sessionId: session._id,
      agentKey: session.agentKey,
      status: report.status,
      summary: report.summary,
      branch: turn.wake.branch ?? null,
      pushed: turn.wake.pushed,
      filesChanged: turn.wake.filesChanged ?? null,
    },
  });
};
