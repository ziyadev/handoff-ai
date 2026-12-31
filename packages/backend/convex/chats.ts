import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import {
  applyChatTarget,
  mentionedChatTarget,
  replyAgentKey,
  resolveChatTarget,
  storedTarget,
} from "./chatTargets";
import { scheduleChatTitle } from "./chatTitles";
import { mentionInputValidator } from "./mentionModel";
import { PINS_MAX, setThreadPinned } from "./navRecent";
import { isCatalogModel } from "./orchestratorModels";
import {
  isWorking,
  stopResultValidator,
  stopThreadTurn,
} from "./orchestratorStop";
import {
  retryGivenUpTurns,
  stopThreadTurns,
  threadGaveUp,
} from "./orchestratorWake";
import { businessManager } from "./orgChartModel";
import { findLead } from "./teamModel";
import type { ThreadActor } from "./threadAccess";
import {
  requirePermissionModeSetter,
  requireThread,
  requireThreadWriter,
  threadReader,
} from "./threadAccess";
import { requireRepository, threadAgents } from "./threadCore";
import type { ChatTarget } from "./threadModel";
import {
  chatTargetValidator,
  clipLine,
  isChatThread,
  isLeadAgent,
  permissionModeValidator,
  TITLE_MAX,
  threadError,
  threadKey,
  threadStatusValidator,
  userKey,
} from "./threadModel";
import { haltThreadWork } from "./threadOps";
import {
  CHAT_PERMISSION_MODE,
  effectivePermissionMode,
} from "./threadPermissions";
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
  /** Its person pinned it (listed first, in pin order). */
  pinned: v.boolean(),
  /** Handoff is on a turn in it right now. */
  working: v.boolean(),
});

const archivedChatValidator = v.object({
  _id: v.id("threads"),
  title: v.string(),
  updatedAt: v.number(),
  archivedAt: v.number(),
  preview: v.union(v.string(), v.null()),
});

/** Chats one archive, restore or delete call takes (a sidebar selection). */
export const BULK_MAX = 50;
/** Archived chats `archived` reads before its title filter. */
const ARCHIVED_READ_MAX = 300;
/** Archived chats `archived` returns. */
const ARCHIVED_MAX = 100;
/** Rows `removalPreview` counts per kind before it says "or more". */
const PREVIEW_COUNT_MAX = 100;

const chatTaskValidator = v.object({
  _id: v.id("threads"),
  number: v.number(),
  /** `HND-12` (route `/threads/HND-12`). */
  key: v.string(),
  title: v.string(),
  status: threadStatusValidator,
  /** When the orchestrator started it (places its card in the chat). */
  createdAt: v.number(),
  /** The folder it works in, if any. */
  repositoryId: v.optional(v.id("repositories")),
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

export const ownChat = (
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

/** The lead's agent row in a chat (its model pin lives there). */
const chatLeadAgent = async (
  ctx: QueryCtx | MutationCtx,
  chat: Doc<"threads">
): Promise<Doc<"threadAgents"> | null> =>
  (await threadAgents(ctx, chat._id)).find((agent) =>
    isLeadAgent(agent, chat)
  ) ?? null;

/** An orchestrator model id from the catalog, or `invalid`. */
const checkChatModel = (modelId: string): string => {
  const id = modelId.trim();
  if (!isCatalogModel(id)) {
    throw threadError(
      "invalid",
      `Unknown orchestrator model "${id.slice(0, 64)}". Pick one from the list.`
    );
  }
  return id;
};

/**
 * What a new chat starts with, for the composer before the first message:
 * the lead's model and the permission mode `create` gives by default.
 */
export const composerDefaults = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      modelId: v.union(v.string(), v.null()),
      permissionMode: permissionModeValidator,
      /** The business manager a new chat talks to (null = Handoff). */
      managerId: v.union(v.id("orchestrators"), v.null()),
    })
  ),
  handler: async (ctx) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return null;
    }
    const lead = await findLead(ctx, actor.organizationId);
    const manager = await businessManager(ctx, actor.organizationId);
    return {
      modelId: lead?.modelId ?? null,
      permissionMode: CHAT_PERMISSION_MODE,
      managerId: manager?._id ?? null,
    };
  },
});

/** The viewer's open (not archived) chats, newest activity first. */
const openChats = (ctx: QueryCtx, actor: ThreadActor) =>
  ctx.db
    .query("threads")
    .withIndex(
      "by_orgId_and_createdBy_and_kind_and_archivedAt_and_updatedAt",
      (q) =>
        q
          .eq("organizationId", actor.organizationId)
          .eq("createdBy", actor.userId)
          .eq("kind", "chat")
          .eq("archivedAt", undefined)
    )
    .order("desc")
    .take(MAX_CHATS);

/** The viewer's pins (tasks and chats share them), oldest pin first. */
const pinMarks = (ctx: QueryCtx, actor: ThreadActor) =>
  ctx.db
    .query("threadMarks")
    .withIndex("by_organizationId_and_userId_and_pinnedAt", (q) =>
      q
        .eq("organizationId", actor.organizationId)
        .eq("userId", actor.userId)
        .gt("pinnedAt", 0)
    )
    .take(PINS_MAX);

const isPinned = async (
  ctx: QueryCtx,
  actor: ThreadActor,
  chatId: Id<"threads">
): Promise<boolean> => {
  const mark = await ctx.db
    .query("threadMarks")
    .withIndex("by_organizationId_and_userId_and_threadId", (q) =>
      q
        .eq("organizationId", actor.organizationId)
        .eq("userId", actor.userId)
        .eq("threadId", chatId)
    )
    .unique();
  return mark?.pinnedAt !== undefined;
};

/**
 * The viewer's chats in the active workspace for the sidebar and Home:
 * pinned ones first in pin order (also when older than the newest
 * MAX_CHATS), then the rest by latest activity. Archived chats stay out.
 */
export const list = query({
  args: {},
  returns: v.array(chatRowValidator),
  handler: async (ctx) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const [recent, pins] = await Promise.all([
      openChats(ctx, actor),
      pinMarks(ctx, actor),
    ]);
    const byId = new Map(recent.map((chat) => [chat._id, chat]));
    const pinnedChats = (
      await Promise.all(
        pins.map(
          async ({ threadId }) =>
            byId.get(threadId) ?? (await ctx.db.get("threads", threadId))
        )
      )
    ).filter(
      (chat): chat is Doc<"threads"> =>
        ownChat(chat, actor) && chat.archivedAt === undefined
    );
    const pinnedIds = new Set(pinnedChats.map((chat) => chat._id));
    const rows = [
      ...pinnedChats,
      ...recent.filter((chat) => !pinnedIds.has(chat._id)),
    ];
    return await Promise.all(
      rows.map(async (chat) => ({
        _id: chat._id,
        title: chat.title,
        updatedAt: chat.updatedAt,
        preview: await latestPreview(ctx, chat._id),
        pinned: pinnedIds.has(chat._id),
        working: chat.orchestrator.running,
      }))
    );
  },
});

/**
 * The viewer's archived chats, last archived first; `search` keeps the
 * ones whose title has it (any case).
 */
export const archived = query({
  args: { search: v.optional(v.string()) },
  returns: v.array(archivedChatValidator),
  handler: async (ctx, { search }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const chats = await ctx.db
      .query("threads")
      .withIndex(
        "by_orgId_and_createdBy_and_kind_and_archivedAt_and_updatedAt",
        (q) =>
          q
            .eq("organizationId", actor.organizationId)
            .eq("createdBy", actor.userId)
            .eq("kind", "chat")
            .gt("archivedAt", 0)
      )
      .order("desc")
      .take(ARCHIVED_READ_MAX);
    const needle = (search ?? "").replace(WHITESPACE, " ").trim().toLowerCase();
    const found = chats
      .filter((chat) => chat.title.toLowerCase().includes(needle))
      .slice(0, ARCHIVED_MAX);
    return await Promise.all(
      found.map(async (chat) => ({
        _id: chat._id,
        title: chat.title,
        updatedAt: chat.updatedAt,
        archivedAt: chat.archivedAt ?? chat.updatedAt,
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
      /** The mode every gate enforces in this chat (threads.setPermissionMode changes it). */
      permissionMode: permissionModeValidator,
      /** The model the lead's turns in this chat run on; null before it joined. */
      modelId: v.union(v.string(), v.null()),
      /** True when the chat picked `modelId` (setModel), not the lead's setting. */
      modelPinned: v.boolean(),
      /** Handoff is on a turn in this chat, or about to start one (Stop shows). */
      working: v.boolean(),
      /** A turn gave up with the person's message unanswered (Try again shows). */
      canRetry: v.boolean(),
      /** When its person archived it; null when it isn't archived. */
      archivedAt: v.union(v.number(), v.null()),
      /** Its person pinned it to the top of the sidebar. */
      pinned: v.boolean(),
      /** Who the chat talks to by default (the switcher); null = the workspace's lead. */
      chatWith: v.union(chatTargetValidator, v.null()),
      /** Who answers right now: the default, or the one the last message @mentioned. */
      answering: v.object({
        orchestratorId: v.id("orchestrators"),
        roleId: v.union(v.id("agentRoles"), v.null()),
        /** Its agent key in this chat (the author of its replies); null before it joined. */
        agentKey: v.union(v.string(), v.null()),
      }),
      /** The agent key a message without an @mention reaches (`chatWith`'s row); null before it joined. */
      replyKey: v.union(v.string(), v.null()),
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
    const lead = await ctx.db.get("orchestrators", chat.leadOrchestratorId);
    const leadAgent = await chatLeadAgent(ctx, chat);
    return {
      _id: chat._id,
      permissionMode: effectivePermissionMode(chat, lead),
      modelId: leadAgent?.modelPinned
        ? leadAgent.modelId
        : (lead?.modelId ?? leadAgent?.modelId ?? null),
      modelPinned: leadAgent?.modelPinned === true,
      working: await isWorking(ctx, chat),
      canRetry: await threadGaveUp(ctx, chat),
      archivedAt: chat.archivedAt ?? null,
      pinned: await isPinned(ctx, actor, chat._id),
      chatWith: chat.chatWith ?? null,
      answering: {
        orchestratorId: chat.leadOrchestratorId,
        roleId: chat.chatRoleId ?? null,
        agentKey: leadAgent?.key ?? null,
      },
      replyKey: await replyAgentKey(ctx, chat),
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
          createdAt: task._creationTime,
          ...(task.repositoryId ? { repositoryId: task.repositoryId } : {}),
        })),
    };
  },
});

/**
 * Starts a chat: the first message, then the lead wakes on it. Chats start
 * in "Work, ask before big steps" unless people pick another mode, and take
 * no `HND-N` number.
 */
export const create = mutation({
  args: {
    text: v.string(),
    repositoryId: v.optional(v.id("repositories")),
    attachmentIds: v.optional(v.array(v.id("threadAttachments"))),
    /** The composer's pick; omitted = the most permissive mode the member may give. */
    permissionMode: v.optional(permissionModeValidator),
    /** The composer's model for the lead in this chat; omitted = the lead's own. */
    modelId: v.optional(v.string()),
    /**
     * Who the chat talks to (the switcher, an agent's Chat button); omitted
     * = the workspace's business manager when it has one, else the lead.
     */
    talkTo: v.optional(chatTargetValidator),
    /** What the first message @mentions (apps...). */
    mentions: v.optional(v.array(mentionInputValidator)),
  },
  returns: v.object({ chatId: v.id("threads") }),
  handler: async (
    ctx,
    {
      text,
      repositoryId,
      attachmentIds,
      permissionMode,
      modelId,
      talkTo,
      mentions,
    }
  ) => {
    const actor = await requireThreadWriter(ctx, "threadCreate");
    if (text.trim().length === 0 && (attachmentIds ?? []).length === 0) {
      throw threadError("invalid", "Write a message first.");
    }
    await requirePermissionModeSetter(ctx, permissionMode);
    // Someone with a business manager just talks to it (orgChart.ts).
    const manager = talkTo
      ? null
      : await businessManager(ctx, actor.organizationId);
    const target: ChatTarget | undefined =
      talkTo ??
      (manager
        ? { kind: "orchestrator", orchestratorId: manager._id }
        : undefined);
    const chatWith = target
      ? storedTarget(await resolveChatTarget(ctx, actor.organizationId, target))
      : null;
    const mentioned = await mentionedChatTarget(
      ctx,
      actor.organizationId,
      text
    );
    const first = mentioned ?? chatWith;
    const { threadId } = await createManualThread(ctx, actor, {
      kind: "chat",
      title: chatTitleFrom(text).slice(0, TITLE_MAX),
      brief: text,
      // A chat is about whatever the person asks, not one repository.
      repositoryId: repositoryId ?? null,
      permissionMode: permissionMode ?? CHAT_PERMISSION_MODE,
      ...(modelId === undefined ? {} : { modelId: checkChatModel(modelId) }),
      attachmentIds,
      mentions,
      source: { kind: "manual", label: "Chat" },
      onCreated: async (chat) => {
        if (chatWith) {
          await ctx.db.patch("threads", chat._id, { chatWith });
        }
        return first ? await applyChatTarget(ctx, chat, first) : chat;
      },
    });
    const created = await ctx.db.get("threads", threadId);
    if (created) {
      // The first message is the title until the fast model names the chat.
      await scheduleChatTitle(ctx, created, text);
    }
    return { chatId: threadId };
  },
});

/** A message in one of the viewer's chats; wakes the lead like a thread message. */
/** Most messages one `sendMany` call takes (message-outbox.ts sends 20). */
const SEND_MANY_MAX = 20;

const chatMessageValidator = v.object({
  text: v.string(),
  attachmentIds: v.optional(v.array(v.id("threadAttachments"))),
  /** The composer's id for it: a retried send stores it once. */
  clientId: v.optional(v.string()),
  /** What it @mentions (apps...): each `@handle` with what it names. */
  mentions: v.optional(v.array(mentionInputValidator)),
});
type ChatMessage = Infer<typeof chatMessageValidator>;

/** Posts one message to the chat, to whoever it mentions or talks to. */
const postChatMessage = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  chat: Doc<"threads">,
  { text, attachmentIds, clientId, mentions }: ChatMessage
): Promise<Doc<"threads">> => {
  // An @mentioned orchestrator or agent answers this message; otherwise
  // whoever the chat talks to by default (back from a one-off mention).
  const target: ChatTarget | null =
    (await mentionedChatTarget(ctx, actor.organizationId, text)) ??
    chat.chatWith ??
    null;
  const current = await applyChatTarget(ctx, chat, target);
  if (current.archivedAt !== undefined) {
    // Writing in an archived chat brings it back to the sidebar.
    await ctx.db.patch("threads", current._id, { archivedAt: undefined });
  }
  await postHumanMessage(
    ctx,
    actor,
    current,
    text,
    attachmentIds,
    undefined,
    clientId,
    mentions
  );
  return current;
};

export const send = mutation({
  args: { chatId: v.id("threads"), ...chatMessageValidator.fields },
  returns: v.null(),
  handler: async (ctx, { chatId, ...message }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    await postChatMessage(ctx, actor, chat, message);
    return null;
  },
});

/**
 * Several messages typed in a row, stored in order in one transaction (the
 * composer's outbox sends what was typed while the last call was on its
 * way). Each `clientId` is stored once, so a retried call is safe.
 */
export const sendMany = mutation({
  args: { chatId: v.id("threads"), messages: v.array(chatMessageValidator) },
  returns: v.null(),
  handler: async (ctx, { chatId, messages }) => {
    if (messages.length === 0) {
      throw threadError("invalid", "Write a message first.");
    }
    if (messages.length > SEND_MANY_MAX) {
      throw threadError(
        "invalid",
        `Send at most ${SEND_MANY_MAX} messages at once.`
      );
    }
    const actor = await requireThreadWriter(ctx);
    let chat = await requireChat(ctx, actor, chatId);
    for (const message of messages) {
      // biome-ignore lint/performance/noAwaitInLoops: in the order typed.
      chat = await postChatMessage(ctx, actor, chat, message);
    }
    return null;
  },
});

/**
 * The model the lead's next turns in this chat run on: a catalog id pins it
 * for this chat, `null` follows the lead's own setting again.
 */
export const setModel = mutation({
  args: { chatId: v.id("threads"), modelId: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { chatId, modelId }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    const agent = await chatLeadAgent(ctx, chat);
    if (!agent) {
      throw threadError("invalid", "Handoff hasn't joined this chat yet.");
    }
    if (modelId === null) {
      const lead = await ctx.db.get("orchestrators", chat.leadOrchestratorId);
      await ctx.db.patch("threadAgents", agent._id, {
        modelId: lead?.modelId ?? agent.modelId,
        modelPinned: undefined,
        reasoningEffort: undefined,
      });
      return null;
    }
    const id = checkChatModel(modelId);
    if (agent.modelPinned && agent.modelId === id) {
      return null;
    }
    await ctx.db.patch("threadAgents", agent._id, {
      modelId: id,
      modelPinned: true,
      // An effort picked for another model may not fit this one.
      reasoningEffort: undefined,
    });
    return null;
  },
});

/**
 * Stop: the lead's turn in this chat ends now (its reply so far is kept,
 * then a "stopped" line); a message not picked up yet is dropped. Tasks the
 * chat started keep running.
 */
export const stop = mutation({
  args: { chatId: v.id("threads") },
  returns: stopResultValidator,
  handler: async (ctx, { chatId }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    return await stopThreadTurn(ctx, chat);
  },
});

/**
 * Try again: a turn that gave up (a stalled model, a refused request)
 * runs again on the messages still waiting. False when nothing was waiting.
 */
export const retry = mutation({
  args: { chatId: v.id("threads") },
  returns: v.boolean(),
  handler: async (ctx, { chatId }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    return await retryGivenUpTurns(ctx, chat);
  },
});

/**
 * Who the chat talks to from now on (the composer's "Talking to"
 * switcher): one of the workspace's own orchestrators or agent roles,
 * `null` = the workspace's lead (Handoff). No wake: the next message goes
 * to it.
 */
export const setOrchestrator = mutation({
  args: {
    chatId: v.id("threads"),
    target: v.union(chatTargetValidator, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { chatId, target }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    const resolved = await resolveChatTarget(ctx, actor.organizationId, target);
    const chatWith = storedTarget(resolved);
    await ctx.db.patch("threads", chat._id, {
      chatWith: chatWith ?? undefined,
    });
    await applyChatTarget(ctx, chat, chatWith);
    return null;
  },
});

/**
 * The folder this chat works in from now on (the composer's folder button
 * in a chat that has started): the lead sees it as the chat's repository
 * and tasks started after this use it unless the ask names another.
 * `null`: no folder again. Tasks already started keep theirs.
 */
export const setRepository = mutation({
  args: {
    chatId: v.id("threads"),
    repositoryId: v.union(v.id("repositories"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { chatId, repositoryId }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    if (repositoryId !== null) {
      await requireRepository(ctx, repositoryId, actor.organizationId);
    }
    if ((chat.repositoryId ?? null) === repositoryId) {
      return null;
    }
    await ctx.db.patch("threads", chat._id, {
      repositoryId: repositoryId ?? undefined,
    });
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

/** Chat ids of one bulk call: at least one, at most BULK_MAX, each once. */
const bulkIds = (chatIds: readonly Id<"threads">[]): Id<"threads">[] => {
  const ids = [...new Set(chatIds)];
  if (ids.length === 0) {
    throw threadError("invalid", "Pick a chat first.");
  }
  if (ids.length > BULK_MAX) {
    throw threadError("invalid", `Pick at most ${BULK_MAX} chats at once.`);
  }
  return ids;
};

/** The actor's chats among `chatIds`, or `not_found` for the first that isn't. */
const requireChats = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  chatIds: readonly Id<"threads">[]
): Promise<Doc<"threads">[]> =>
  await Promise.all(
    bulkIds(chatIds).map((chatId) => requireChat(ctx, actor, chatId))
  );

/** Pins the chat to the top of the sidebar, or unpins it. */
export const setPinned = mutation({
  args: { chatId: v.id("threads"), pinned: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { chatId, pinned }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    if (pinned && chat.archivedAt !== undefined) {
      throw threadError("invalid", "Restore the chat before pinning it.");
    }
    await setThreadPinned(ctx, actor, chat._id, pinned);
    return null;
  },
});

/**
 * Archives the viewer's chats: they leave the sidebar and Home and keep
 * everything (messages, results, files, tasks and routines it started,
 * which keep running). A reply Handoff is writing stops first, so nothing
 * changes in a chat out of sight. Already archived ones stay as they are.
 */
export const archive = mutation({
  args: { chatIds: v.array(v.id("threads")) },
  returns: v.object({ archived: v.number(), stopped: v.number() }),
  handler: async (ctx, { chatIds }) => {
    const actor = await requireThreadWriter(ctx);
    const chats = await requireChats(ctx, actor, chatIds);
    const archivedAt = Date.now();
    let count = 0;
    let stopped = 0;
    for (const chat of chats) {
      if (chat.archivedAt !== undefined) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: few chats, each its own writes.
      if (await isWorking(ctx, chat)) {
        await stopThreadTurn(ctx, chat);
        stopped += 1;
      }
      await ctx.db.patch("threads", chat._id, { archivedAt });
      count += 1;
    }
    return { archived: count, stopped };
  },
});

/** Brings archived chats back to the sidebar (Undo, the Archived page). */
export const restore = mutation({
  args: { chatIds: v.array(v.id("threads")) },
  returns: v.object({ restored: v.number() }),
  handler: async (ctx, { chatIds }) => {
    const actor = await requireThreadWriter(ctx);
    const chats = await requireChats(ctx, actor, chatIds);
    const putAway = chats.filter((chat) => chat.archivedAt !== undefined);
    await Promise.all(
      putAway.map((chat) =>
        ctx.db.patch("threads", chat._id, { archivedAt: undefined })
      )
    );
    return { restored: putAway.length };
  },
});

/**
 * Deletes one chat: Handoff's turn and its workers stop, a scheduled start
 * is cancelled, the chat goes now and everything under it after it
 * (threadCleanup.deleteThreadBatch): messages, runs and their transcripts,
 * live state, results and apps made in it, attached files. Tasks and
 * routines it started stay, unlinked.
 */
const removeChat = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  chat: Doc<"threads">
): Promise<void> => {
  if (await isWorking(ctx, chat)) {
    await stopThreadTurns(ctx, chat);
  }
  await haltThreadWork(ctx, chat._id, userKey(actor.userId), "stop", true);
  if (chat.scheduledStartJobId) {
    await ctx.scheduler.cancel(chat.scheduledStartJobId);
  }
  await ctx.db.delete("threads", chat._id);
  await ctx.scheduler.runAfter(0, internal.threadCleanup.deleteThreadBatch, {
    threadId: chat._id,
    ownerUserId: actor.userId,
  });
};

/** Deletes one of the viewer's chats for good (removeChat). */
export const remove = mutation({
  args: { chatId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { chatId }) => {
    const actor = await requireThreadWriter(ctx);
    const chat = await requireChat(ctx, actor, chatId);
    await removeChat(ctx, actor, chat);
    return null;
  },
});

/** Deletes several of the viewer's chats for good (a sidebar selection). */
export const removeMany = mutation({
  args: { chatIds: v.array(v.id("threads")) },
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx, { chatIds }) => {
    const actor = await requireThreadWriter(ctx);
    const chats = await requireChats(ctx, actor, chatIds);
    for (const chat of chats) {
      // biome-ignore lint/performance/noAwaitInLoops: each stops its own work first.
      await removeChat(ctx, actor, chat);
    }
    return { deleted: chats.length };
  },
});

const countOf = async (rows: Promise<unknown[]>): Promise<number> =>
  (await rows).length;

/**
 * What deleting these chats takes with it, for the confirm dialog: how
 * many are working now, their messages, results and apps, attached files,
 * and the tasks they started (which stay). Each count stops at
 * PREVIEW_COUNT_MAX per chat. Chats that aren't the viewer's are skipped.
 */
export const removalPreview = query({
  args: { chatIds: v.array(v.id("threads")) },
  returns: v.object({
    chats: v.number(),
    working: v.number(),
    messages: v.number(),
    results: v.number(),
    apps: v.number(),
    files: v.number(),
    tasks: v.number(),
  }),
  handler: async (ctx, { chatIds }) => {
    const empty = {
      chats: 0,
      working: 0,
      messages: 0,
      results: 0,
      apps: 0,
      files: 0,
      tasks: 0,
    };
    const actor = await threadReader(ctx);
    if (!actor) {
      return empty;
    }
    const chats = (
      await Promise.all(
        [...new Set(chatIds)]
          .slice(0, BULK_MAX)
          .map((chatId) => ctx.db.get("threads", chatId))
      )
    ).filter((chat): chat is Doc<"threads"> => ownChat(chat, actor));
    const perChat = await Promise.all(
      chats.map(async (chat) => {
        const [messages, artifacts, files, tasks] = await Promise.all([
          countOf(
            ctx.db
              .query("threadActivities")
              .withIndex("by_threadId_and_type_and_at", (q) =>
                q.eq("threadId", chat._id).eq("type", "message")
              )
              .take(PREVIEW_COUNT_MAX)
          ),
          ctx.db
            .query("artifacts")
            .withIndex("by_threadId_and_updatedAt", (q) =>
              q.eq("threadId", chat._id)
            )
            .take(PREVIEW_COUNT_MAX),
          countOf(
            ctx.db
              .query("threadAttachments")
              .withIndex("by_threadId_and_at", (q) =>
                q.eq("threadId", chat._id)
              )
              .take(PREVIEW_COUNT_MAX)
          ),
          countOf(
            ctx.db
              .query("threads")
              .withIndex("by_parentChatId", (q) =>
                q.eq("parentChatId", chat._id)
              )
              .take(PREVIEW_COUNT_MAX)
          ),
        ]);
        const apps = artifacts.filter(
          (artifact) => artifact.kind === "app" || artifact.kind === "form"
        ).length;
        return {
          working: chat.orchestrator.running ? 1 : 0,
          messages,
          results: artifacts.length - apps,
          apps,
          files,
          tasks,
        };
      })
    );
    return perChat.reduce<typeof empty>(
      (sum, one) => ({
        chats: sum.chats + 1,
        working: sum.working + one.working,
        messages: sum.messages + one.messages,
        results: sum.results + one.results,
        apps: sum.apps + one.apps,
        files: sum.files + one.files,
        tasks: sum.tasks + one.tasks,
      }),
      empty
    );
  },
});
