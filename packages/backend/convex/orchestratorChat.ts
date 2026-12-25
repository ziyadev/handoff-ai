import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { insertActivity, leadKey } from "./threadCore";
import { clipLine, isChatThread, threadKey } from "./threadModel";

// The Home chat (docs: chat contract): a conversation with the lead
// orchestrator, stored as a thread of kind "chat". In a chat the lead talks
// like a chat assistant (longer markdown answers are fine) and starts real
// work as task threads (orchestratorTasks.ts create_task). A task started
// from a chat reports back into it when it ends or needs the person
// (reportTaskToChat): one short orchestrator message with the task's link.
// The report wakes nobody, so a chat and its tasks can't ping-pong.

/** A chat reply's cap: a full answer (markdown, code), like a person's message. */
export const CHAT_MESSAGE_MAX = 8000;
/** The task's own last words quoted in a back-report. */
export const CHAT_REPORT_DETAIL_MAX = 240;
/** Recent messages of a task read for its last orchestrator line. */
const LAST_LINE_SCAN = 20;
/** Recent report cards of a research task read for its findings. */
const FINDINGS_SCAN = 10;
/** Findings quoted in a research task's back-report. */
const MAX_CHAT_FINDINGS = 10;

/**
 * A research task: a task (or thread) without a repository or folder. It
 * ends with findings, never a branch, pull request or merge.
 */
export const isResearchThread = (thread: Doc<"threads">): boolean =>
  !(isChatThread(thread) || thread.repositoryId);

/**
 * A chat reply: not empty, at most CHAT_MESSAGE_MAX characters. Markdown
 * (lists, headings, code) is allowed. Throws an Error the model can act on.
 */
export const checkChatMessage = (text: string): string => {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    throw new Error("post_message: the message is empty.");
  }
  if (trimmed.length > CHAT_MESSAGE_MAX) {
    throw new Error(
      `post_message: the message is ${trimmed.length} characters; the limit is ${CHAT_MESSAGE_MAX}. Shorten it, or start a task with create_task for long work.`
    );
  }
  return trimmed;
};

/** The web app's path of a task (`/threads/hnd-12`). */
export const taskPath = (number: number): string =>
  `/threads/${threadKey(number).toLowerCase()}`;

/** A markdown link to a task: `[HND-12](/threads/hnd-12)`. */
export const taskLink = (number: number): string =>
  `[${threadKey(number)}](${taskPath(number)})`;

/** Why a task reports back to its chat. */
export type TaskOutcome = "blocked" | "done" | "failed" | "needs-person";

const OUTCOME_TEXT: Record<TaskOutcome, string> = {
  done: "is done",
  failed: "failed",
  "needs-person": "needs your input",
  blocked: "is stuck",
};

/** The back-report line: `[HND-12](…) "Fix login" is done: <detail>`. */
export const taskUpdateText = (
  task: { number: number; title: string },
  outcome: TaskOutcome,
  detail?: string
): string => {
  const head = `${taskLink(task.number)} "${clipLine(task.title, 80)}" ${OUTCOME_TEXT[outcome]}`;
  const said = detail ? clipLine(detail, CHAT_REPORT_DETAIL_MAX) : "";
  return said ? `${head}: ${said}` : `${head}.`;
};

/** The task lead's last message (what it said when it finished), if any. */
const lastLeadLine = async (
  ctx: MutationCtx,
  task: Doc<"threads">
): Promise<string | undefined> => {
  const lead = await leadKey(ctx, task);
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", task._id).eq("type", "message")
    )
    .order("desc")
    .take(LAST_LINE_SCAN);
  const row = rows.find(
    (activity) => activity.type === "message" && activity.authorKey === lead
  );
  return row?.type === "message" ? row.body : undefined;
};

const findingLine = (finding: {
  detail?: string;
  ref?: string;
  title: string;
}): string => {
  const ref = finding.ref ? ` (${finding.ref})` : "";
  const detail = finding.detail ? `: ${finding.detail.trim()}` : "";
  return `- **${finding.title.trim()}**${ref}${detail}`;
};

/**
 * A research task's findings for its chat: the latest worker report cards
 * (oldest first), as a markdown list under each summary. "" = none.
 */
const researchFindings = async (
  ctx: MutationCtx,
  task: Doc<"threads">
): Promise<string> => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", task._id).eq("type", "report")
    )
    .order("desc")
    .take(FINDINGS_SCAN);
  const reports = rows.filter((row) => row.type === "report").reverse();
  const blocks: string[] = [];
  let shown = 0;
  for (const report of reports) {
    if (report.type !== "report" || shown >= MAX_CHAT_FINDINGS) {
      continue;
    }
    const findings = report.findings.slice(0, MAX_CHAT_FINDINGS - shown);
    shown += findings.length;
    blocks.push([report.summary, ...findings.map(findingLine)].join("\n"));
  }
  return blocks.join("\n\n");
};

/** The back-report: the line, then (research task) its findings, capped. */
const reportBody = (head: string, findings: string): string => {
  if (!findings) {
    return head;
  }
  const room = CHAT_MESSAGE_MAX - head.length - 2;
  const text =
    findings.length > room
      ? `${findings.slice(0, room - 1).trimEnd()}…`
      : findings;
  return `${head}\n\n${text}`;
};

/**
 * Posts one short orchestrator message into the chat `task` was started
 * from (no-op for a task without one, or a gone / non-chat parent). Skips a
 * repeat of the chat's latest line. Wakes nobody.
 */
export const reportTaskToChat = async (
  ctx: MutationCtx,
  task: Doc<"threads">,
  outcome: TaskOutcome,
  detail?: string
): Promise<boolean> => {
  if (!task.parentChatId || isChatThread(task)) {
    return false;
  }
  const chat = await ctx.db.get("threads", task.parentChatId);
  if (!(chat && isChatThread(chat))) {
    return false;
  }
  const said =
    detail ??
    (outcome === "done" || outcome === "failed"
      ? await lastLeadLine(ctx, task)
      : undefined);
  const findings =
    outcome === "done" && isResearchThread(task)
      ? await researchFindings(ctx, task)
      : "";
  const body = reportBody(taskUpdateText(task, outcome, said), findings);
  const latest = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", chat._id).eq("type", "message")
    )
    .order("desc")
    .first();
  if (latest?.type === "message" && latest.body === body) {
    return false;
  }
  const author = await leadKey(ctx, chat);
  await insertActivity(ctx, chat, {
    type: "message",
    authorKey: author,
    authorId: author,
    body,
  });
  return true;
};
