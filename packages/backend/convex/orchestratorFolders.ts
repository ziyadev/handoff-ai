/**
 * Desktop app: the lead orchestrator's find_folder and add_folder tools. A
 * person can name a folder ("my desktop", "the invoices folder"), paste a
 * path or say "pick a folder" in a thread; the folder becomes a repository
 * (a local folder, git or not: repositories.insertLocalRepository) and the
 * thread's repository when it has none. find_folder looks the name up on
 * the computer (the runtime's /local-repo/find); resolveFolderForTask does
 * find + add in one step for callers without a thread.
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
import { isLocalRepository } from "./githubModel";
import { isDesktop } from "./harnessFallback";
import type { LocalFolderCandidate } from "./harnessWorker";
import {
  findLocalFoldersRequest,
  inspectLocalRepoRequest,
  pickLocalFolderRequest,
} from "./harnessWorker";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { workspaceRepositories } from "./threadCore";

export const ADD_FOLDER_TOOL_DESCRIPTION =
  "Add a folder on the person's computer (desktop app) as a repository and make it this thread's repository when it has none. Any folder works, with or without git: in a plain folder workers change the files directly. With path: adds that folder right away (e.g. a path find_folder returned). Without path: opens the folder dialog on their computer; tell them it's open, then wait with on person (you're woken with the folder they picked).";

export const addFolderToolSchema = z.object({
  path: z
    .string()
    .optional()
    .describe(
      'Absolute folder path, from find_folder or the person, e.g. "C:\\\\Users\\\\me\\\\Desktop" or "/Users/me/code/app". Leave out to open the folder dialog.'
    ),
});

export const FIND_FOLDER_TOOL_DESCRIPTION =
  'Find a folder on the person\'s computer (desktop app) by its name or a well-known name ("desktop", "documents", "downloads"). Looks in their home, Desktop, Documents, Downloads, OneDrive and code folders. Returns matches best first, with paths. Then call add_folder with the best match yourself; ask the person only when several matches are equally close.';

export const findFolderToolSchema = z.object({
  query: z
    .string()
    .describe(
      'The folder as the person named it, e.g. "invoices 2026", "shop app", "my desktop", or a path.'
    ),
});

/** Matches find_folder shows (and resolveFolderForTask offers). */
const MAX_SHOWN_CANDIDATES = 3;
/** A match this far ahead of the next is picked without asking. */
const CLEAR_LEAD = 20;
/** Below this a lone match is still offered, not picked. */
const MIN_PICK_SCORE = 60;

/** Paths of the folders this workspace already added (searched first). */
export const localFolderPaths = internalQuery({
  args: { organizationId: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, { organizationId }) =>
    (await workspaceRepositories(ctx, organizationId))
      .filter((row) => isLocalRepository(row) && row.localPath !== undefined)
      .map((row) => row.localPath ?? ""),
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
  | {
      direct: boolean;
      fullName: string;
      ok: true;
      path: string;
      repositoryId: Id<"repositories">;
      text: string;
    }
  | { code: string; message: string; ok: false };

interface FolderOwner {
  organizationId: string;
  userId: string;
}

/** Checks the folder on the computer and adds it once (git or not). */
const addFolderFor = async (
  ctx: ActionCtx,
  owner: FolderOwner,
  path: string
): Promise<AddFolderResult> => {
  // Never git-inits: a plain folder is worked on in place.
  const inspected = await inspectLocalRepoRequest({ path, initGit: false });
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
      direct: inspected.direct,
    }
  );
  const fullName = await ctx.runQuery(
    internal.orchestratorFolders.repositoryName,
    { repositoryId: added.repositoryId }
  );
  const kind = inspected.direct
    ? "a plain folder: workers change its files directly"
    : `git, branch ${inspected.branch}`;
  const what = added.alreadyAdded ? "was already added" : "is added";
  return {
    ok: true,
    repositoryId: added.repositoryId,
    path: inspected.path,
    fullName,
    direct: inspected.direct,
    text: `${fullName} (${inspected.path}, ${kind}) ${what}`,
  };
};

/** Checks the folder, adds it once, and links it to the thread. */
const addFolder = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  path: string
): Promise<AddFolderResult> => {
  const owner = await ctx.runQuery(internal.orchestratorFolders.threadOwner, {
    threadId,
  });
  if (!owner) {
    return { ok: false, code: "not_found", message: "The thread is gone." };
  }
  const added = await addFolderFor(ctx, owner, path);
  if (!added.ok) {
    return added;
  }
  const linked = await ctx.runMutation(
    internal.orchestratorFolders.attachRepository,
    { threadId, repositoryId: added.repositoryId }
  );
  const thread = linked
    ? " and is now this thread's repository"
    : `; delegate with repository ${added.fullName}`;
  return { ...added, text: `${added.text}${thread}.` };
};

export const repositoryName = internalQuery({
  args: { repositoryId: v.id("repositories") },
  returns: v.string(),
  handler: async (ctx, { repositoryId }) =>
    (await ctx.db.get("repositories", repositoryId))?.fullName ?? "",
});

/** Folders matching `query` on the computer, already-added ones first on a tie. */
const findFoldersFor = async (
  ctx: ActionCtx,
  organizationId: string,
  query: string
) => {
  const extraPaths = await ctx.runQuery(
    internal.orchestratorFolders.localFolderPaths,
    { organizationId }
  );
  return await findLocalFoldersRequest({ query, extraPaths });
};

/** The match to use without asking: a clear winner, else none. */
const clearPick = (
  candidates: LocalFolderCandidate[]
): LocalFolderCandidate | undefined => {
  const [best, next] = candidates;
  if (!best || best.score < MIN_PICK_SCORE) {
    return;
  }
  return !next || best.score - next.score >= CLEAR_LEAD ? best : undefined;
};

export type ResolvedFolder =
  | {
      direct: boolean;
      fullName: string;
      ok: true;
      path: string;
      repositoryId: Id<"repositories">;
    }
  | {
      /** Matches to offer the person (by name) when `code` is `ambiguous`. */
      candidates: LocalFolderCandidate[];
      code: string;
      message: string;
      ok: false;
    };

type FolderMiss = Extract<ResolvedFolder, { ok: false }>;

/** The clear best match for a folder name, else why there is none. */
const folderForQuery = async (
  ctx: ActionCtx,
  organizationId: string,
  query: string
): Promise<FolderMiss | { path: string }> => {
  if (!query) {
    return {
      ok: false,
      code: "invalid",
      message: "Name the folder or give its path.",
      candidates: [],
    };
  }
  const found = await findFoldersFor(ctx, organizationId, query);
  if (!found.ok) {
    return { ...found, candidates: [] };
  }
  const pick = clearPick(found.candidates);
  if (pick) {
    return { path: pick.path };
  }
  const candidates = found.candidates.slice(0, MAX_SHOWN_CANDIDATES);
  return candidates.length > 0
    ? {
        ok: false,
        code: "ambiguous",
        message: `Several folders match "${query}".`,
        candidates,
      }
    : {
        ok: false,
        code: "not_found",
        message: `No folder named "${query}" on this computer.`,
        candidates: [],
      };
};

/**
 * The repository for a task that names a folder (desktop app): with `path`
 * that folder, else the clear best match for `query` ("my desktop", "the
 * invoices folder") on the computer. Adds it to the workspace when it's new
 * (git or not, never git-initialised). `ambiguous` / `not_found` carry the
 * candidates to offer the person. For create_task and other callers that
 * start work in a folder without a thread to attach it to.
 */
export const resolveFolderForTask = async (
  ctx: ActionCtx,
  args: FolderOwner & { path?: string; query?: string }
): Promise<ResolvedFolder> => {
  const given = args.path?.trim();
  const target = given
    ? { path: given }
    : await folderForQuery(ctx, args.organizationId, args.query?.trim() ?? "");
  if (!("path" in target)) {
    return target;
  }
  const added = await addFolderFor(ctx, args, target.path);
  if (!added.ok) {
    return { ...added, candidates: [] };
  }
  return {
    ok: true,
    repositoryId: added.repositoryId,
    fullName: added.fullName,
    path: added.path,
    direct: added.direct,
  };
};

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
  return added.ok
    ? `The person picked a folder: ${added.text}`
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
        "Choose a folder for Handoff"
      );
      const added = picked.ok
        ? await addFolder(ctx, threadId, picked.path)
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
      next: "The folder dialog is opening on the person's computer. Tell them in one short line to pick the folder there, then call wait with on person. You're woken with the folder they picked.",
    };
  }
  options.report("Adding the folder");
  try {
    const added = await addFolder(ctx, options.threadId, path);
    if (!added.ok) {
      return {
        ok: false,
        error:
          added.code === "not_found"
            ? `${added.message} Try find_folder with the folder's name.`
            : added.message,
      };
    }
    options.turn.actions.push(`Added the folder ${added.path}.`);
    return { ok: true, added: added.text, repository: added.fullName };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** find_folder's answer: the matches, and what to do with them. */
const findFolderNext = (candidates: LocalFolderCandidate[]): string => {
  if (candidates.length === 0) {
    return "No folder by that name. Try another spelling or a broader name; if it still isn't found, ask the person where it is (or call add_folder with no path to open the folder dialog).";
  }
  return clearPick(candidates)
    ? "Call add_folder with the first path now; don't ask the person."
    : "Several are close: pick the obvious one if the request settles it, else ask the person which one, naming 2-3 of them.";
};

const runFindFolder = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof findFolderToolSchema>
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("find_folder");
  options.report("Looking for the folder");
  try {
    const owner = await ctx.runQuery(internal.orchestratorFolders.threadOwner, {
      threadId: options.threadId,
    });
    if (!owner) {
      return { ok: false, error: "The thread is gone." };
    }
    const found = await findFoldersFor(ctx, owner.organizationId, input.query);
    if (!found.ok) {
      return { ok: false, error: found.message };
    }
    const matches = found.candidates
      .slice(0, MAX_SHOWN_CANDIDATES)
      .map(({ path, name, git }) => ({ path, name, git }));
    return { ok: true, matches, next: findFolderNext(found.candidates) };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** The lead's find_folder and add_folder tools, in the desktop app only. */
export const buildFolderTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions
): ToolSet => {
  if (options.agentKey || !isDesktop()) {
    return {};
  }
  return {
    find_folder: aiTool({
      description: FIND_FOLDER_TOOL_DESCRIPTION,
      inputSchema: findFolderToolSchema,
      execute: async (input) => await runFindFolder(ctx, options, input),
    }),
    add_folder: aiTool({
      description: ADD_FOLDER_TOOL_DESCRIPTION,
      inputSchema: addFolderToolSchema,
      execute: async (input) => await runAddFolder(ctx, options, input),
    }),
  };
};
