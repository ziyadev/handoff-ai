/**
 * Desktop app: the lead orchestrator's add_folder tool. A person can say
 * "pick a folder" or paste a path in a thread; the folder becomes a
 * repository (a local folder, repositories.addLocal) and the thread's
 * repository when it has none.
 *
 * Without a path the native folder dialog opens on the person's computer.
 * That can take minutes, longer than a turn, so it runs in its own action
 * (pickFolderForThread) and wakes the orchestrator with the outcome.
 */
import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import {
  inspectLocalRepoRequest,
  pickLocalFolderRequest,
} from "./harnessWorker";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";

export const ADD_FOLDER_TOOL_DESCRIPTION =
  "Add a project folder on the person's computer as a repository (desktop app) and make it this thread's repository when it has none. With path: adds that folder right away. Without path: opens the folder dialog on their computer; tell them it's open, then wait with on person (you're woken with the folder they picked). initGit: only after the person agreed to set up git in a folder that isn't a git repository yet.";

export const addFolderToolSchema = z.object({
  path: z
    .string()
    .optional()
    .describe(
      'Absolute folder path the person gave, e.g. "C:\\\\Users\\\\me\\\\code\\\\app" or "/Users/me/code/app". Leave out to open the folder dialog.'
    ),
  initGit: z
    .boolean()
    .optional()
    .describe(
      "Set up git in the folder (git init + a first commit). Only when the person said yes to that."
    ),
});

/** The thread's workspace and the person who opened it. */
export const threadOwner = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.union(
    v.null(),
    v.object({
      organizationId: v.string(),
      userId: v.string(),
      repositoryId: v.optional(v.id("repositories")),
    })
  ),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    return {
      organizationId: thread.organizationId,
      userId: thread.createdBy ?? "orchestrator",
      ...(thread.repositoryId ? { repositoryId: thread.repositoryId } : {}),
    };
  },
});

/** Makes the folder the thread's repository when the thread has none. */
export const attachRepository = internalMutation({
  args: { threadId: v.id("threads"), repositoryId: v.id("repositories") },
  returns: v.boolean(),
  handler: async (ctx, { threadId, repositoryId }) => {
    const thread = await ctx.db.get("threads", threadId);
    const repository = await ctx.db.get("repositories", repositoryId);
    if (!(thread && repository) || thread.repositoryId) {
      return false;
    }
    await ctx.db.patch("threads", threadId, {
      repositoryId,
      repoFullName: repository.fullName,
    });
    return true;
  },
});

type AddFolderResult =
  | { fullName: string; ok: true; path: string; text: string }
  | { code: string; message: string; ok: false };

/** Checks the folder, adds it once, and links it to the thread. */
const addFolder = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  path: string,
  initGit: boolean
): Promise<AddFolderResult> => {
  const owner = await ctx.runQuery(internal.orchestratorFolders.threadOwner, {
    threadId,
  });
  if (!owner) {
    return { ok: false, code: "not_found", message: "The thread is gone." };
  }
  const inspected = await inspectLocalRepoRequest({ path, initGit });
  if (!inspected.ok) {
    return inspected;
  }
  const added = await ctx.runMutation(
    internal.repositories.insertLocalRepository,
    {
      organizationId: owner.organizationId,
      userId: owner.userId,
      path: inspected.path,
      branch: inspected.branch,
      folderName: inspected.name,
      cloneUrl: inspected.cloneUrl,
    }
  );
  const repository = await ctx.runQuery(
    internal.orchestratorFolders.repositoryName,
    { repositoryId: added.repositoryId }
  );
  const linked = await ctx.runMutation(
    internal.orchestratorFolders.attachRepository,
    { threadId, repositoryId: added.repositoryId }
  );
  const what = added.alreadyAdded ? "was already added" : "is added";
  const thread = linked ? " and is now this thread's repository" : "";
  return {
    ok: true,
    path: inspected.path,
    fullName: repository,
    text: `${repository} (${inspected.path}, branch ${inspected.branch}) ${what}${thread}.`,
  };
};

export const repositoryName = internalQuery({
  args: { repositoryId: v.id("repositories") },
  returns: v.string(),
  handler: async (ctx, { repositoryId }) =>
    (await ctx.db.get("repositories", repositoryId))?.fullName ?? "",
});

/** What the orchestrator is told after the person picked (or didn't). */
const pickOutcome = (
  picked: { ok: true; path: string } | { code: string; message: string },
  added: AddFolderResult | undefined
): string => {
  if (!("path" in picked)) {
    return picked.code === "cancelled"
      ? "The person closed the folder dialog without choosing a folder."
      : `The folder dialog couldn't open: ${picked.message} Ask the person to paste the folder's path, then call add_folder with it.`;
  }
  if (!added) {
    return `The person picked ${picked.path}.`;
  }
  if (added.ok) {
    return `The person picked a folder: ${added.text}`;
  }
  return added.code === "not_a_repo"
    ? `The person picked ${picked.path}, but it isn't a git repository yet. Ask whether to set up git there; on yes call add_folder with that path and initGit true.`
    : `The person picked ${picked.path}, but it couldn't be added: ${added.message}`;
};

/** Opens the folder dialog, adds the choice, and wakes the orchestrator. */
export const pickFolderForThread = internalAction({
  args: { threadId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { threadId }) => {
    let text: string;
    try {
      const picked = await pickLocalFolderRequest(
        "Choose a project folder for Handoff"
      );
      const added = picked.ok
        ? await addFolder(ctx, threadId, picked.path, false)
        : undefined;
      text = pickOutcome(picked, added);
    } catch (error) {
      text = `The folder dialog couldn't open: ${toolErrorMessage(error)} Ask the person to paste the folder's path, then call add_folder with it.`;
    }
    await ctx.runMutation(internal.orchestratorWake.wake, {
      threadId,
      reason: "folder_picked",
      text,
    });
    return null;
  },
});

const runAddFolder = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof addFolderToolSchema>
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("add_folder");
  const path = input.path?.trim();
  if (!path) {
    options.report("Opening the folder dialog");
    await ctx.scheduler.runAfter(
      0,
      internal.orchestratorFolders.pickFolderForThread,
      { threadId: options.threadId }
    );
    return {
      opened: true,
      next: "The folder dialog is opening on the person's computer. Tell them in one short line to pick their project folder there, then call wait with on person. You're woken with the folder they picked.",
    };
  }
  options.report("Adding the folder");
  try {
    const added = await addFolder(
      ctx,
      options.threadId,
      path,
      input.initGit === true
    );
    if (!added.ok) {
      return {
        ok: false,
        error:
          added.code === "not_a_repo"
            ? `${added.message} Ask the person whether to set up git there; on yes call add_folder again with initGit true.`
            : added.message,
      };
    }
    options.turn.actions.push(`Added the folder ${added.path}.`);
    return { ok: true, added: added.text };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** The lead's add_folder tool, in the desktop app only. */
export const buildFolderTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions
): ToolSet => {
  if (options.agentKey || !isDesktop()) {
    return {};
  }
  return {
    add_folder: aiTool({
      description: ADD_FOLDER_TOOL_DESCRIPTION,
      inputSchema: addFolderToolSchema,
      execute: async (input) => await runAddFolder(ctx, options, input),
    }),
  };
};
