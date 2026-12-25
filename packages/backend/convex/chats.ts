import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { scheduleChatTitle } from "./chatTitles";
import { memberPermissions } from "./handoffTools/actor";
import { hasCapability } from "./permissions";
import type { ThreadActor } from "./threadAccess";
import {
  requireThread,
  requireThreadWriter,
  threadReader,
} from "./threadAccess";
import type { PermissionMode } from "./threadModel";
import {
  clipLine,
  isChatThread,
  TITLE_MAX,
  threadError,
  threadKey,
  threadStatusValidator,
  userKey,
} from "./threadModel";
import { haltThreadWork } from "./threadOps";
import { createManualThread, postHumanMessage } from "./threads";

// Home chats (docs: the Home chat contract): a member's conversations with
// the lead orchestrator. A chat is a row in `threads` with `kind: "chat"`,
// so its messages, live state and orchestrator wakes are the thread ones
// (threads.timeline / liveFor render it); it never shows up as a task.
// Chats are private to the member who started them.

/** Chats `list` returns, newest first. */
const MAX_CHATS = 50;
/** Tasks `get` returns per chat, newest first. */
const MAX_CHAT_TASKS = 50;
/** A chat's auto title, from its first message. */
const AUTO_TITLE_MAX = 60;
const PREVIEW_MAX = 140;
const UNTITLED = "New chat";
const WHITESPACE = /\s+/gu;

const chatRowValidator = v.object({
  _id: v.id("threads"),
  title: v.string(),
  updatedAt: v.number(),
  /** The latest message, one line, clipped; null before any. */
  preview: v.union(v.string(), v.null()),
});

const chatTaskValidator = v.object({
  _id: v.id("threads"),
  number: v.number(),
  /** `HND-12` (route `/threads/HND-12`). */
  key: v.string(),
  title: v.string(),
  status: threadStatusValidator,
});

/** "Fix the login bug on staging please" -> a short title on a word boundary. */
export const chatTitleFrom = (text: string): string => {
  const line = text.replace(WHITESPACE, " ").trim();
  if (line.length === 0) {
    return UNTITLED;
  }
  if (line.length <= AUTO_TITLE_MAX) {
    return line;
  }
  const cut = line.slice(0, AUTO_TITLE_MAX);
  const lastSpace = cut.lastIndexOf(" ");
  const head = lastSpace > AUTO_TITLE_MAX / 2 ? cut.slice(0, lastSpace) : cut;
  return `${head.trimEnd()}…`;
};

const ownChat = (
  thread: Doc<"threads"> | null,
  actor: ThreadActor
): thread is Doc<"threads"> =>
  thread !== null &&
  isChatThread(thread) &&
  thread.organizationId === actor.organizationId &&
  thread.createdBy === actor.userId;

/** The actor's chat, or `not_found` (another member's chat included). */
const requireChat = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  chatId: Id<"threads">
): Promise<Doc<"threads">> => {
  const thread = await requireThread(ctx, chatId, actor.organizationId);
  if (!ownChat(thread, actor)) {
    throw threadError("not_found", "Chat not found.");
  }
  return thread;
};

const latestPreview = async (
  ctx: QueryCtx,
  chatId: Id<"threads">
): Promise<string | null> => {
  const message = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", chatId).eq("type", "message")
    )
    .order("desc")
    .first();
  if (message?.type !== "message") {
    return null;
  }
  const line = clipLine(message.body, PREVIEW_MAX);
  return line.length > 0 ? line : null;
};

/**
 * The most permissive mode the member may give: Never ask with
 * `agent:manage` (what setting it takes anywhere), else Edit freely.
 */
const chatPermissionMode = async (
  ctx: MutationCtx,
  actor: ThreadActor
): Promise<PermissionMode> => {
  const permissions = await memberPermissions(
    ctx,
    actor.organizationId,
    actor.userId
  );
  return permissions && hasCapability(permissions, "agent:manage")
    ? "bypassPermissions"
    : "acceptEdits";
};

/** The viewer's chats in the active workspace, newest activity first. */
export const list = query({
  args: {},
  returns: v.array(chatRowValidator),
  handler: async (ctx) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const chats = await ctx.db
      .query("threads")
      .withIndex(
        "by_organizationId_and_createdBy_and_kind_and_updatedAt",
        (q) =>
          q
            .eq("organizationId", actor.organizationId)
            .eq("createdBy", actor.userId)
            .eq("kind", "chat")
      )
      .order("desc")
      .take(MAX_CHATS);
    return await Promise.all(
      chats.map(async (chat) => ({
        _id: chat._id,
        title: chat.title,
        updatedAt: chat.updatedAt,
        preview: await latestPreview(ctx, chat._id),
      }))
    );
  },
});

/** One of the viewer's chats with the tasks started from it; null if not theirs. */
export const get = query({
  args: { chatId: v.id("threads") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("threads"),
      title: v.string(),
      updatedAt: v.number(),
      repositoryId: v.optional(v.id("repositories")),
      tasks: v.array(chatTaskValidator),
    })
  ),
  handler: async (ctx, { chatId }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return null;
    }
    const chat = await ctx.db.get("threads", chatId);
    if (!ownChat(chat, actor)) {
      return null;
    }
    const tasks = await ctx.db
      .query("threads")
      .withIndex("by_parentChatId", (q) => q.eq("parentChatId", chat._id))
      .order("desc")
      .take(MAX_CHAT_TASKS);
    return {
      _id: chat._id,
      title: chat.title,
      updatedAt: chat.updatedAt,
      ...(chat.repositoryId ? { repositoryId: chat.repositoryId } : {}),
      tasks: tasks
        .filter((task) => task.organizationId === actor.organizationId)
        .map((task) => ({
          _id: task._id,
          number: task.number,
          key: threadKey(task.number),
          title: task.title,
          status: task.status,
        })),
    };
  },
});

/**
 * Starts a chat: the first message, then the lead wakes on it. Chats run in
 * the most permissive mode the member may give (no approval prompts with
 * Never ask) and take no `HND-N` number.
 */
export const create = mutation({
  args: {
    text: v.string(),
    repositoryId: v.optional(v.id("repositories")),
    attachmentIds: v.optional(v.array(v.id("threadAttachments"))),
  },
  returns: v.object({ chatId: v.id("threads") }),
  handler: async (ctx, { text, repositoryId, attachmentIds }) => {
    const actor = await requireThreadWriter(ctx, "threadCreate");
    if (text.trim().length === 0 && (attachmentIds ?? []).length === 0) {
      throw threadError("invalid", "Write a message first.");
    }
    const { threadId } = await createManualThread(ctx, actor, {
      kind: "chat",
      title: chatTitleFrom(text).slice(0, TITLE_MAX),
      brief: text,
      // A chat is about whatever the person asks, not one repository.
      repositoryId: repositoryId ?? null,
      permissionMode: await chatPermissionMode(ctx, actor),
      attachmentIds,
      source: { kind: "manual", label: "Chat" },
    });
    const chat = await ctx.db.get("threads", threadId);
    if (chat) {
      // The first message is the title until the fast model names the chat.
      await scheduleChatTitle(ctx, chat, text);
    }
    return { chatId: threadId };
  },
});

/** A message in one of the viewer's chats; wakes the lead like a thread message. */
export const send = mutation({
  args: {
    chatId: v.id("threads"),
    text: v.string(),
    attachmentIds: v.optional(v.array(v.id("threadAttachments"))),
  },
  returns: v.null(),
  handler: async (ctx, { chatId, text, attachmentIds }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    await postHumanMessage(ctx, actor, chat, text, attachmentIds);
    return null;
  },
});

export const rename = mutation({
  args: { chatId: v.id("threads"), title: v.string() },
  returns: v.null(),
  handler: async (ctx, { chatId, title }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    const next = title.replace(WHITESPACE, " ").trim();
    if (next.length === 0) {
      throw threadError("invalid", "Give the chat a title.");
    }
    if (next.length > TITLE_MAX) {
      throw threadError("invalid", `Title is too long (max ${TITLE_MAX}).`);
    }
    await ctx.db.patch("threads", chat._id, {
      title: next,
      titleSource: "user",
    });
    return null;
  },
});

/**
 * Deletes one of the viewer's chats: its work stops, the chat goes now and
 * its messages after it (threadCleanup.deleteThreadBatch). Tasks it started
 * stay, unlinked.
 */
export const remove = mutation({
  args: { chatId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { chatId }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    await haltThreadWork(ctx, chat._id, userKey(actor.userId), "stop", true);
    await ctx.db.delete("threads", chat._id);
    await ctx.scheduler.runAfter(0, internal.threadCleanup.deleteThreadBatch, {
      threadId: chat._id,
    });
    return null;
  },
});
