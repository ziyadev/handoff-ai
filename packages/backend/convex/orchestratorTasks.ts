/**
 * The Home chat's create_task tool (orchestratorChat.ts): the lead,
 * talking with a person in a chat, starts real work as a task thread
 * (kind "task", `parentChatId` = the chat) on the chat person's behalf. The
 * brief is the task's first message from the lead; the task runs with full
 * autonomy (Never ask) and its lead is woken right away. The tool returns
 * the task's ref and path so the chat reply can link it; when the task ends
 * or needs the person it reports back into the chat (reportTaskToChat).
 */
import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import { taskLink, taskPath } from "./orchestratorChat";
import { resolveFolderForTask } from "./orchestratorFolders";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { wakeOrchestrator } from "./orchestratorWake";
import { insertActivity, leadKey, workspaceRepositories } from "./threadCore";
import {
  CLOSED_THREAD_STATUSES,
  isChatThread,
  parseThreadKey,
  threadError,
  threadKey,
} from "./threadModel";
import { CHAT_PERMISSION_MODE } from "./threadPermissions";
import { createManualThread } from "./threads";

export const CREATE_TASK_TOOL_DESCRIPTION =
  "Start a task: a separate thread where you (as the task's lead) and your workers do real work (changing code, fixing a bug, building or investigating something that takes more than a quick look). It runs on its own with full autonomy; the person follows it on the Tasks page and you'll post here when it's done or needs them. Returns the task's ref and path: link it in your reply as [ref](path).";

const TITLE_MAX = 120;
const BRIEF_MAX = 8000;

export const createTaskToolSchema = z.object({
  title: z
    .string()
    .min(1)
    .max(TITLE_MAX)
    .describe(
      'Short task title, like an issue title ("Fix the login redirect loop").'
    ),
  brief: z
    .string()
    .min(1)
    .max(BRIEF_MAX)
    .describe(
      "Everything the task needs: the person's request in their own words (quote it), what you already know from this chat, where to look, what done looks like. The task can't see this chat."
    ),
  repository: z
    .string()
    .optional()
    .describe(
      "Repository full name from your context. Defaults to the chat's repository, else the person's usual one."
    ),
  folder: z
    .string()
    .optional()
    .describe(
      'Desktop app: the folder to work in, as the person named it ("my desktop", "the budget folder") or its path. Found and added for you; use instead of repository.'
    ),
});

export type CreateTaskInput = z.infer<typeof createTaskToolSchema>;

/** The chat's repository pick: a named one of the workspace, else the chat's. */
const pickRepository = async (
  ctx: MutationCtx,
  chat: Doc<"threads">,
  repository: string | undefined
): Promise<Id<"repositories"> | undefined> => {
  const name = repository?.trim();
  if (!name) {
    return chat.repositoryId;
  }
  const repositories = await workspaceRepositories(ctx, chat.organizationId);
  const lower = name.toLowerCase();
  const match = repositories.find(
    (repo) =>
      repo._id === name ||
      repo.fullName.toLowerCase() === lower ||
      repo.fullName.toLowerCase().endsWith(`/${lower}`)
  );
  if (!match) {
    throw threadError(
      "not_found",
      `No repository "${name.slice(0, 80)}" in this workspace. Use a full name from your context, or leave it out.`
    );
  }
  return match._id;
};

/**
 * Creates the task thread for chat `chatId`: the chat person's thread
 * (created by and acting as them), led by the same lead, in Never ask mode,
 * linked to the chat. Wakes its lead with the brief.
 */
export const createTaskFromChat = internalMutation({
  args: {
    chatId: v.id("threads"),
    title: v.string(),
    brief: v.string(),
    repository: v.optional(v.string()),
  },
  returns: v.object({
    threadId: v.id("threads"),
    ref: v.string(),
    path: v.string(),
    link: v.string(),
  }),
  handler: async (ctx, args) => {
    const chat = await ctx.db.get("threads", args.chatId);
    if (!(chat && isChatThread(chat))) {
      throw threadError(
        "invalid",
        "create_task works only in a chat. Use delegate (or threads_create) here."
      );
    }
    const userId = chat.actingUserId ?? chat.createdBy;
    if (!userId) {
      throw threadError(
        "invalid",
        "This chat has no person to start a task for."
      );
    }
    const repositoryId = await pickRepository(ctx, chat, args.repository);
    const lead = await leadKey(ctx, chat);
    const leadAgent = await ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) =>
        q.eq("threadId", chat._id).eq("key", lead)
      )
      .first();
    const created = await createManualThread(
      ctx,
      { organizationId: chat.organizationId, userId },
      {
        title: args.title.trim().slice(0, TITLE_MAX),
        brief: args.brief,
        ...(repositoryId ? { repositoryId } : {}),
        // The chat's own mode (chats.create picks it from the person's rights).
        permissionMode: chat.permissionMode ?? CHAT_PERMISSION_MODE,
        source: { kind: "manual", label: "Chat" },
        kind: "task",
        parentChatId: chat._id,
      },
      { key: lead, name: leadAgent?.name ?? "The orchestrator" }
    );
    const task = await ctx.db.get("threads", created.threadId);
    const number = task?.number ?? 0;
    return {
      threadId: created.threadId,
      ref: threadKey(number),
      path: taskPath(number),
      link: taskLink(number),
    };
  },
});

/** A folder argument that is a path rather than a name. */
const FOLDER_PATH = /^(?:[A-Za-z]:[\\/]|[\\/]|~)/u;

/**
 * create_task's `folder` (desktop app): the repository id of that folder,
 * found and added when new, else what to tell the model.
 */
const repositoryForFolder = async (
  ctx: ActionCtx,
  chatId: Id<"threads">,
  folder: string
): Promise<{ repository: string } | { error: string }> => {
  if (!isDesktop()) {
    return { error: "folder works only in the desktop app; use repository." };
  }
  const owner = await ctx.runQuery(internal.orchestratorFolders.threadOwner, {
    threadId: chatId,
  });
  if (!owner) {
    return { error: "This chat is gone." };
  }
  const resolved = await resolveFolderForTask(ctx, {
    organizationId: owner.organizationId,
    userId: owner.userId,
    ...(FOLDER_PATH.test(folder) ? { path: folder } : { query: folder }),
  });
  if (resolved.ok) {
    return { repository: resolved.repositoryId };
  }
  const offers = resolved.candidates.map((match) => match.path).join(", ");
  return {
    error: offers
      ? `${resolved.message} Matches: ${offers}. Ask the person which one, then call create_task with its path as folder.`
      : `${resolved.message} Ask the person where it is, or start the task without a folder.`,
  };
};

const runCreateTask = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: CreateTaskInput
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("create_task");
  options.report("Starting a task");
  try {
    const folder = input.folder?.trim();
    const picked = folder
      ? await repositoryForFolder(ctx, options.threadId, folder)
      : undefined;
    if (picked && "error" in picked) {
      return { ok: false, error: picked.error };
    }
    const repository = picked?.repository ?? input.repository;
    const created = await ctx.runMutation(
      internal.orchestratorTasks.createTaskFromChat,
      {
        chatId: options.threadId,
        title: input.title,
        brief: input.brief,
        ...(repository ? { repository } : {}),
      }
    );
    options.turn.actions.push(
      `Started ${created.link}: ${input.title.trim()}.`
    );
    return {
      ok: true,
      ref: created.ref,
      path: created.path,
      link: created.link,
      next: `Tell the person in one or two sentences what the task will do and link it as ${created.link}. You'll post here when it's done or needs them; don't wait on it.`,
    };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

// ---- message_task --------------------------------------------------------------

export const MESSAGE_TASK_TOOL_DESCRIPTION =
  'Send a message to a running task you started from this chat (listed under "Tasks started from this chat"): a change, an addition or an answer from the person. It is posted in the task and wakes its lead. Only after this call may you say the task was told something.';

const MESSAGE_MAX = 4000;

export const messageTaskToolSchema = z.object({
  task: z.string().min(1).max(40).describe('The task\'s ref, like "HND-12".'),
  message: z
    .string()
    .min(1)
    .max(MESSAGE_MAX)
    .describe(
      "What the task should know or change, complete on its own (quote the person when it's their words). The task can't see this chat."
    ),
});

export type MessageTaskInput = z.infer<typeof messageTaskToolSchema>;

/** The wake kind of a message relayed from a chat into one of its tasks. */
export const CHAT_MESSAGE_WAKE = "chat-message";

/**
 * Posts `message` in task `task` (a ref like "HND-12") started from chat
 * `chatId`, as the task's lead, and wakes that lead. Refused for a task of
 * another chat, an unknown ref or a closed task.
 */
export const messageTaskFromChat = internalMutation({
  args: {
    chatId: v.id("threads"),
    task: v.string(),
    message: v.string(),
  },
  returns: v.object({ ref: v.string(), link: v.string() }),
  handler: async (ctx, args) => {
    const chat = await ctx.db.get("threads", args.chatId);
    if (!(chat && isChatThread(chat))) {
      throw threadError("invalid", "message_task works only in a chat.");
    }
    const number = parseThreadKey(args.task);
    const task =
      number === null
        ? null
        : await ctx.db
            .query("threads")
            .withIndex("by_organizationId_and_number", (q) =>
              q.eq("organizationId", chat.organizationId).eq("number", number)
            )
            .unique();
    if (!task || task.parentChatId !== chat._id) {
      throw threadError(
        "not_found",
        `No task "${args.task.slice(0, 40)}" was started from this chat. Use a ref listed under "Tasks started from this chat".`
      );
    }
    const ref = threadKey(task.number);
    if (CLOSED_THREAD_STATUSES.has(task.status)) {
      throw threadError(
        "invalid",
        `${ref} is closed. Start a new task with create_task instead.`
      );
    }
    const body = args.message.trim().slice(0, MESSAGE_MAX);
    if (!body) {
      throw threadError("invalid", "The message is empty.");
    }
    const author = await leadKey(ctx, task);
    await insertActivity(ctx, task, {
      type: "message",
      authorKey: author,
      authorId: author,
      body,
    });
    await wakeOrchestrator(ctx, task._id, {
      kind: CHAT_MESSAGE_WAKE,
      text: `From the Home chat this task was started from (relayed by you, the chat's lead): ${body}`,
    });
    return { ref, link: taskLink(task.number) };
  },
});

const runMessageTask = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: MessageTaskInput
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("message_task");
  options.report(`Messaging ${input.task.trim().toUpperCase()}`);
  try {
    const sent = await ctx.runMutation(
      internal.orchestratorTasks.messageTaskFromChat,
      {
        chatId: options.threadId,
        task: input.task,
        message: input.message,
      }
    );
    options.turn.actions.push(`Messaged ${sent.link}.`);
    return {
      ok: true,
      ref: sent.ref,
      link: sent.link,
      next: `Tell the person in one sentence that ${sent.link} got the message.`,
    };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** The lead's create_task and message_task tools, in a chat only. */
export const buildTaskTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  chat: boolean
): ToolSet => {
  if (options.agentKey || !chat) {
    return {};
  }
  return {
    create_task: aiTool({
      description: CREATE_TASK_TOOL_DESCRIPTION,
      inputSchema: createTaskToolSchema,
      execute: async (input) => await runCreateTask(ctx, options, input),
    }),
    message_task: aiTool({
      description: MESSAGE_TASK_TOOL_DESCRIPTION,
      inputSchema: messageTaskToolSchema,
      execute: async (input) => await runMessageTask(ctx, options, input),
    }),
  };
};
