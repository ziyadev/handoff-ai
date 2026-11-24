import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { clipMarked } from "./orchestratorPrompt";
import { userIdOfKey, userKey } from "./threadModel";
import { fenceUntrusted } from "./untrusted";

// The thread's original request in the people's own words: pinned in every
// orchestrator turn (orchestratorContext.load, "Original ask") and appended
// to a worker's first prompt (threadRuns.loadTarget) so it sees what the
// person asked for, not only the orchestrator's task. Never cut silently:
// a clipped text says so.

/** The brief as pinned / handed to workers. */
export const ORIGINAL_ASK_MAX = 8000;
/** Later person messages a worker also gets, and each one's cap. */
export const LATER_MESSAGES_MAX = 5;
export const LATER_MESSAGE_MAX = 2000;
/** Messages read to find the brief (oldest first) and the later ones. */
const MESSAGES_READ = 50;
type MessageRow = Extract<Doc<"threadActivities">, { type: "message" }>;

const isPersonMessage = (row: Doc<"threadActivities">): row is MessageRow =>
  row.type === "message" &&
  userIdOfKey(row.authorId) !== null &&
  row.body.trim().length > 0;

/**
 * The person-written brief: the thread creator's first message (threads.ts
 * posts the brief as it). Null when a person didn't open the thread or wrote
 * no brief.
 */
export const personBrief = async (
  ctx: QueryCtx,
  thread: Doc<"threads">
): Promise<MessageRow | null> => {
  if (!thread.createdBy) {
    return null;
  }
  const creator = userKey(thread.createdBy);
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "message")
    )
    .order("asc")
    .take(MESSAGES_READ);
  return (
    rows.find(
      (row): row is MessageRow =>
        isPersonMessage(row) && row.authorId === creator
    ) ?? null
  );
};

/** The last LATER_MESSAGES_MAX person messages after `brief`, oldest first. */
const laterPersonMessages = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  brief: MessageRow
): Promise<MessageRow[]> => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "message").gt("at", brief.at)
    )
    .order("desc")
    .take(MESSAGES_READ);
  return rows
    .filter(
      (row): row is MessageRow => isPersonMessage(row) && row._id !== brief._id
    )
    .slice(0, LATER_MESSAGES_MAX)
    .reverse();
};

/**
 * The block appended to a worker's first prompt: the brief and the latest
 * person messages after it, fenced as data. "" when the thread has no
 * person-written brief.
 */
export const originalRequestFor = async (
  ctx: QueryCtx,
  thread: Doc<"threads">
): Promise<string> => {
  const brief = await personBrief(ctx, thread);
  if (!brief) {
    return "";
  }
  const later = await laterPersonMessages(ctx, thread, brief);
  const parts = [clipMarked(brief.body.trim(), ORIGINAL_ASK_MAX)];
  if (later.length > 0) {
    parts.push(
      "--- later messages ---",
      ...later.map((row) => clipMarked(row.body.trim(), LATER_MESSAGE_MAX))
    );
  }
  return [
    "Original request from the people on this thread (verbatim, for reference):",
    fenceUntrusted("thread-request", parts.join("\n")),
    "Your task above is your assignment. Where it leaves out or contradicts a requirement stated here, follow this request and say so in your report.",
  ].join("\n");
};
