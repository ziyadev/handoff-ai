import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { cardChatLine } from "./taskCardModel";
import { loadTaskCard } from "./taskCards";
import { insertActivity, leadKey } from "./threadCore";
import { isChatThread, threadKey } from "./threadModel";

// The Home chat (docs: chat contract): a conversation with the lead
// orchestrator, stored as a thread of kind "chat". In a chat the lead talks
// like a chat assistant (longer markdown answers are fine) and starts real
// work as task threads (orchestratorTasks.ts create_task). A task started
// from a chat reports back into it when it ends or needs the person
// (reportTaskToChat): one short plain line with the task's link; the task's
// live card in the chat (taskCards.ts) shows the rest.
// The report wakes nobody, so a chat and its tasks can't ping-pong.

/** A chat reply's cap: a full answer (markdown, code), like a person's message. */
export const CHAT_MESSAGE_MAX = 8000;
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

/**
 * Posts one short orchestrator line into the chat `task` was started from
 * (no-op for a task without one, or a gone / non-chat parent): the task's
 * card line in plain words ("[HND-15](…) Shop tracker: tracker.xlsx is ready
 * to open."), never the task's reports or the lead's last message. The card
 * in the chat (taskCards.ts) carries the rest and updates in place. A task
 * the status gate still holds (a reviewer's issues open) posts nothing on
 * "done". Skips a repeat of the chat's latest line. Wakes nobody.
 */
export const reportTaskToChat = async (
  ctx: MutationCtx,
  task: Doc<"threads">,
  outcome: TaskOutcome,
  _detail?: string
): Promise<boolean> => {
  if (!task.parentChatId || isChatThread(task)) {
    return false;
  }
  const chat = await ctx.db.get("threads", task.parentChatId);
  if (!(chat && isChatThread(chat))) {
    return false;
  }
  const card = await loadTaskCard(ctx, task);
  if (outcome === "done" && card.openReview.length > 0) {
    return false;
  }
  const body =
    outcome === "blocked"
      ? `${taskLink(task.number)} ${card.title} is stuck. Open it and reply to try again.`
      : cardChatLine(card, taskLink(task.number));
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
