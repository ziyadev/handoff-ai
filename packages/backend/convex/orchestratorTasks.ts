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
import {
  attachLink,
  insertActivity,
  leadKey,
  workspaceRepositories,
} from "./threadCore";
import type { ParsedLink } from "./threadLinkParse";
import {
  CLOSED_THREAD_STATUSES,
  isChatThread,
  parseThreadKey,
  threadError,
  threadKey,
} from "./threadModel";
import { haltThreadWork, setThreadStatus, takesHandoffs } from "./threadOps";
import { CHAT_PERMISSION_MODE } from "./threadPermissions";
import { createManualThread } from "./threads";
import { settleTodosOnClose } from "./threadTodos";

export const CREATE_TASK_TOOL_DESCRIPTION =
  "Start a task: a separate thread where you (as the task's lead) and your workers do real work (changing code, fixing a bug, building something, or researching / investigating something that takes more than a quick look). It runs on its own under this chat's \"What agents may do\" setting (by default it asks the person before sending, publishing, deleting or spending); the person follows it on the Tasks page and you'll post here when it's done or needs them. A task needs no folder or repository: research, questions, planning and discussion run without one (the agents work in a scratch space and the task closes with their findings). Pass folder or repository only when the person named one or the work clearly changes files in a specific project. Returns the task's ref and path: link it in your reply as [ref](path).";

const TITLE_MAX = 120;
const BRIEF_MAX = 8000;
const MAX_RELATED = 5;
const TASK_KEY = /^[A-Za-z]+-(?<number>\d+)$/u;

export const createTaskToolSchema = z.object({
  title: z
    .string()
    .min(1)
    .max(TITLE_MAX)
    .describe(
      'Short task title, like an issue title ("Fix the login redirect loop").'
    ),
  description: z
    .string()
    .min(1)
    .max(BRIEF_MAX)
    .describe(
      "The ticket body, straight to the point: what to make or find out, the key details from this chat, and what done looks like. The task can't see this chat. Only the work: no notes on where it came from, its status, who picks it up or when (use relatedTasks, status and orchestrator for those)."
    ),
  relatedTasks: z
    .array(z.string())
    .max(MAX_RELATED)
    .optional()
    .describe(
      'Keys of tasks this one comes from or relates to (["HND-2"]). They are shown as links on the task, so don\'t mention them in the description.'
    ),
  orchestrator: z
    .string()
    .optional()
    .describe(
      "A specialist orchestrator (name or handle) to hand the task to, only when the person asked for one. With status backlog it gets the task when someone moves it to To-do."
    ),
  repository: z
    .string()
    .optional()
    .describe(
      "Repository full name from your context, only when the work changes code in it. Leave out for research, questions or discussion: the task then runs without a repository."
    ),
  status: z
    .enum(["todo", "backlog"])
    .optional()
    .describe(
      'Where the task starts. "todo" (default): it starts right away. "backlog": just a ticket for later, nothing starts until someone moves it to To-do; use it when the person asks for a ticket, an issue or a backlog item.'
    ),
  folder: z
    .string()
    .optional()
    .describe(
      'Desktop app: the folder to work in, only when the person named one ("my desktop", "the invoices folder") or its path. Found and added for you; use instead of repository. Never guess one: leave it out for research, questions or discussion.'
    ),
});

export type CreateTaskInput = z.infer<typeof createTaskToolSchema>;

/**
 * The task's repository: a named one of the workspace, else the chat's own
 * (only when the chat was started on one), else none. Never the person's
 * default: a task without a named folder is folderless (research).
 */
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

/** The workspace's tasks for `keys` ("HND-2"); refuses unknown ones. */
const relatedTasks = async (
  ctx: MutationCtx,
  chat: Doc<"threads">,
  keys: string[]
): Promise<Doc<"threads">[]> => {
  const found: Doc<"threads">[] = [];
  for (const raw of keys.slice(0, MAX_RELATED)) {
    const key = raw.trim();
    const number = Number(TASK_KEY.exec(key)?.groups?.number);
    const thread = Number.isFinite(number)
      ? // biome-ignore lint/performance/noAwaitInLoops: at most MAX_RELATED, in order.
        await ctx.db
          .query("threads")
          .withIndex("by_organizationId_and_number", (q) =>
            q.eq("organizationId", chat.organizationId).eq("number", number)
          )
          .first()
      : null;
    if (!thread || isChatThread(thread)) {
      throw threadError(
        "not_found",
        `No task "${key.slice(0, 40)}" in this workspace. Use a key like HND-2, or leave it out.`
      );
    }
    if (!found.some((task) => task._id === thread._id)) {
      found.push(thread);
    }
  }
  return found;
};

/** A link row pointing at another task of the workspace. */
const taskReference = (task: Doc<"threads">): ParsedLink => ({
  kind: "task",
  provider: "handoff",
  ref: threadKey(task.number),
  title: task.title,
  url: taskPath(task.number),
});

/** A specialist that takes hand-offs, by name, slug or id. */
const pickSpecialist = async (
  ctx: MutationCtx,
  organizationId: string,
  name: string
): Promise<Doc<"orchestrators">> => {
  const wanted = name.trim().replace(LEADING_AT, "").toLowerCase();
  const all = await ctx.db
    .query("orchestrators")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_ORCHESTRATORS);
  const match = all.find(
    (orchestrator) =>
      orchestrator._id === name.trim() ||
      orchestrator.slug.toLowerCase() === wanted ||
      orchestrator.name.toLowerCase() === wanted
  );
  if (match && takesHandoffs(match, organizationId)) {
    return match;
  }
  throw threadError(
    "not_found",
    `No specialist orchestrator "${name.slice(0, 60)}" that takes hand-offs. Leave orchestrator out to keep it with you.`
  );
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
    /** "backlog": created parked (no agent starts); default "todo". */
    status: v.optional(v.union(v.literal("todo"), v.literal("backlog"))),
    /** Task keys ("HND-2") linked as references (threadLinks, kind task). */
    relatedTaskKeys: v.optional(v.array(v.string())),
    /** A specialist's name or handle: handed the task (now, or out of Backlog). */
    orchestrator: v.optional(v.string()),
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
    const related = await relatedTasks(ctx, chat, args.relatedTaskKeys ?? []);
    const specialist = args.orchestrator?.trim()
      ? await pickSpecialist(ctx, chat.organizationId, args.orchestrator)
      : null;
    const parked = args.status === "backlog";
    const lead = await leadKey(ctx, chat);
    const manager = await chatManager(ctx, chat);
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
        // None on purpose: never fall back to the creator's default folder.
        repositoryId: repositoryId ?? null,
        // The chat's own mode (chats.create picks it from the person's rights).
        permissionMode: chat.permissionMode ?? CHAT_PERMISSION_MODE,
        source: { kind: "manual", label: "Chat" },
        kind: "task",
        parentChatId: chat._id,
        // Backlog: a ticket only, created parked (its lead isn't woken).
        ...(parked ? { status: "backlog" as const } : {}),
        // Now: handed to the specialist at once; backlog: when it leaves.
        ...(specialist && !parked ? { orchestratorId: specialist._id } : {}),
        ...(manager
          ? {
              onCreated: (fresh: Doc<"threads">) =>
                ledByManager(ctx, fresh, manager),
            }
          : {}),
      },
      { key: lead, name: leadAgent?.name ?? "The orchestrator" }
    );
    const task = await ctx.db.get("threads", created.threadId);
    if (task && specialist && parked) {
      await ctx.db.patch("threads", task._id, {
        plannedOrchestratorId: specialist._id,
      });
    }
    if (task) {
      for (const source of related) {
        // biome-ignore lint/performance/noAwaitInLoops: links keep the given order.
        await attachLink(ctx, task, taskReference(source), {
          how: "created from the chat",
          linkedByKey: lead,
          silent: true,
        });
      }
    }
    const number = task?.number ?? 0;
    return {
      threadId: created.threadId,
      ref: threadKey(number),
      path: taskPath(number),
      link: taskLink(number),
    };
  },
});

/**
 * The business manager a chat talks to, if it does: it leads the tasks the
 * chat starts itself (it runs its departments there); any other chat's
 * task is Handoff's.
 */
const chatManager = async (
  ctx: MutationCtx,
  chat: Doc<"threads">
): Promise<Doc<"orchestrators"> | null> => {
  if (chat.chatRoleId) {
    return null;
  }
  const lead = await ctx.db.get("orchestrators", chat.leadOrchestratorId);
  return lead?.manager === true ? lead : null;
};

/**
 * Makes `manager` the task's lead (its lead row too), before anyone wakes:
 * a business manager leads the tasks its chat starts.
 */
export const ledByManager = async (
  ctx: MutationCtx,
  task: Doc<"threads">,
  manager: Doc<"orchestrators">
): Promise<Doc<"threads">> => {
  const row = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) => q.eq("threadId", task._id))
    .first();
  if (row) {
    await ctx.db.patch("threadAgents", row._id, {
      key: manager.slug,
      orchestratorId: manager._id,
      name: manager.name,
      modelId: manager.modelId,
    });
  }
  await ctx.db.patch("threads", task._id, {
    leadOrchestratorId: manager._id,
  });
  return (await ctx.db.get("threads", task._id)) ?? task;
};

/** A folder argument that is a path rather than a name. */
const LEADING_AT = /^@/u;
const MAX_ORCHESTRATORS = 100;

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
      : `${resolved.message} If the work doesn't need files, start the task without a folder; otherwise ask the person where it is.`,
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
        brief: input.description,
        ...(repository ? { repository } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.relatedTasks?.length
          ? { relatedTaskKeys: input.relatedTasks }
          : {}),
        ...(input.orchestrator ? { orchestrator: input.orchestrator } : {}),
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
      next:
        input.status === "backlog"
          ? `Created in the backlog; nothing runs until someone moves it to To-do. Reply with one short line linking ${created.link}, nothing more.`
          : `Reply with one short line saying what the task will do, linking ${created.link}. You'll post here when it's done or needs them; don't wait on it.`,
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
 * The open task `task` (a ref like "HND-12") started from chat `chatId`.
 * Refused (naming `tool`) outside a chat, for a task of another chat, an
 * unknown ref or a closed task.
 */
const openTaskOfChat = async (
  ctx: MutationCtx,
  args: { chatId: Id<"threads">; task: string },
  tool: "message_task" | "stop_task"
): Promise<Doc<"threads">> => {
  const chat = await ctx.db.get("threads", args.chatId);
  if (!(chat && isChatThread(chat))) {
    throw threadError("invalid", `${tool} works only in a chat.`);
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
  if (CLOSED_THREAD_STATUSES.has(task.status)) {
    throw threadError(
      "invalid",
      tool === "message_task"
        ? `${threadKey(task.number)} is closed. Start a new task with create_task instead.`
        : `${threadKey(task.number)} is closed already: nothing to stop.`
    );
  }
  return task;
};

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
    const task = await openTaskOfChat(ctx, args, "message_task");
    const ref = threadKey(task.number);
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

// ---- stop_task -----------------------------------------------------------------

export const STOP_TASK_TOOL_DESCRIPTION =
  'Stop a running task you started from this chat (listed under "Tasks started from this chat") when the person says stop, cancel or never mind about it: its agents stop and it moves to Cancelled. What it already changed stays changed. Only after this call may you say the task was stopped.';

export const stopTaskToolSchema = z.object({
  task: z.string().min(1).max(40).describe('The task\'s ref, like "HND-12".'),
});

export type StopTaskInput = z.infer<typeof stopTaskToolSchema>;

/**
 * Stops task `task` started from chat `chatId` the way a person closing it
 * does: Cancelled, open plan items cancelled, its workers stopped and its
 * queued turns dropped (haltThreadWork `stop`). Refused like message_task.
 */
export const stopTaskFromChat = internalMutation({
  args: { chatId: v.id("threads"), task: v.string() },
  returns: v.object({
    ref: v.string(),
    link: v.string(),
    stoppedWorkers: v.number(),
  }),
  handler: async (ctx, args) => {
    const task = await openTaskOfChat(ctx, args, "stop_task");
    const author = await leadKey(ctx, task);
    await setThreadStatus(ctx, task, "cancelled", author);
    await settleTodosOnClose(ctx, task._id, "cancelled");
    const halted = await haltThreadWork(ctx, task._id, author, "stop", true);
    return {
      ref: threadKey(task.number),
      link: taskLink(task.number),
      stoppedWorkers: halted.stopped.length,
    };
  },
});

const runStopTask = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: StopTaskInput
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("stop_task");
  options.report(`Stopping ${input.task.trim().toUpperCase()}`);
  try {
    const stopped = await ctx.runMutation(
      internal.orchestratorTasks.stopTaskFromChat,
      { chatId: options.threadId, task: input.task }
    );
    options.turn.actions.push(`Stopped ${stopped.link}.`);
    return {
      ok: true,
      ref: stopped.ref,
      link: stopped.link,
      next: `Tell the person in one sentence that ${stopped.link} was stopped, and what it already did that stays.`,
    };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** The lead's create_task, message_task and stop_task tools, in a chat only. */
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
    stop_task: aiTool({
      description: STOP_TASK_TOOL_DESCRIPTION,
      inputSchema: stopTaskToolSchema,
      execute: async (input) => await runStopTask(ctx, options, input),
    }),
  };
};
