import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import { isLocalRepository } from "./githubModel";
import { resolvePresentedFilesRequest } from "./harnessWorker";
import type { PresentedFile } from "./presentedFileModel";
import { FILE_SIG_PREFIX, presentedFileValidator } from "./presentedFileModel";
import { threadReader } from "./threadAccess";
import { notePresentedPaths, workspaceRepositories } from "./threadCore";
import { agentDisplayName, isChatThread, threadKey } from "./threadModel";

// Files agents and orchestrators present in their replies (desktop app,
// presentedFileModel.ts). An agent turn's files come statted with the run
// result (sessions.ts finishTurn); an orchestrator's message is resolved
// here after it is stored: the runtime stats the paths it links
// (`POST /files/resolve`) and the message gets its `attachments`. `urls`
// signs the runtime URLs the thread loads them from.

/** Paths `urls` signs per call. */
const MAX_URL_PATHS = 50;
const MAX_URL_PATH = 1024;
const TRAILING_SLASHES = /\/+$/u;
const LAST_SEGMENT = /\/[^/]*$/u;
const BASE64_PADDING = /[=]+$/u;

const base64Url = (bytes: ArrayBuffer): string => {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(BASE64_PADDING, "");
};

/** The string the files `token` signs (runtime local/files.ts). */
export const FILES_TOKEN_SUBJECT = "handoff-files";

/** base64url(HMAC-SHA256(secret, text)). */
export const hmacBase64Url = async (
  secret: string,
  text: string
): Promise<string> => {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(text));
  return base64Url(signature);
};

/**
 * `sig` for `GET /files?path=`: base64url(HMAC-SHA256(SERVICE_SECRET,
 * "handoff-file:" + path)), the runtime's `signFilePath`.
 */
export const signFilePath = async (
  secret: string,
  path: string
): Promise<string> => await hmacBase64Url(secret, `${FILE_SIG_PREFIX}${path}`);

/** The runtime URL of a presented file (`list`: a folder's entries). */
export const presentedFileUrl = (
  base: string,
  path: string,
  sig: string,
  list = false
): string => {
  const search = new URLSearchParams({ path, sig }).toString();
  return `${base.replace(TRAILING_SLASHES, "")}/files${list ? "/list" : ""}?${search}`;
};

/**
 * The `token` the web app adds to the runtime URLs it builds
 * (`GET /files?path=&token=`, `/files/list`): base64url(HMAC-SHA256(
 * SERVICE_SECRET, "handoff-files")), good for any file the runtime may show
 * (the agents' workspaces and the registered folders). Signed-in members
 * only; null off the desktop.
 */
export const token = query({
  args: {},
  returns: v.union(v.null(), v.string()),
  handler: async (ctx) => {
    const secret = env.SERVICE_SECRET;
    if (env.HANDOFF_DESKTOP !== "1" || !secret) {
      return null;
    }
    if (!(await threadReader(ctx))) {
      return null;
    }
    return await hmacBase64Url(secret, FILES_TOKEN_SUBJECT);
  },
});

/**
 * Whether the workspace presented `path` or a folder it lies in: a
 * message, update or report attachment of one of its threads.
 */
const wasPresented = async (
  ctx: QueryCtx,
  organizationId: string,
  path: string
): Promise<boolean> => {
  let candidate = path.replace(TRAILING_SLASHES, "");
  while (candidate.length > 0) {
    const known = candidate;
    // biome-ignore lint/performance/noAwaitInLoops: one lookup per folder up the path.
    const row = await ctx.db
      .query("presentedPaths")
      .withIndex("by_organizationId_and_path", (q) =>
        q.eq("organizationId", organizationId).eq("path", known)
      )
      .first();
    if (row) {
      return true;
    }
    candidate = candidate.replace(LAST_SEGMENT, "");
  }
  return false;
};

/**
 * Where the thread loads presented files from (desktop app): for each path,
 * `url` (`GET /files`: the bytes, with Range) and `listUrl`
 * (`GET /files/list`: a folder's entries, each with its own `sig`).
 * Members of the workspace only, and only paths one of its threads
 * presented (or inside a folder one did); the runtime still serves only
 * files inside the allowed roots. [] off the desktop.
 */
export const urls = query({
  args: { paths: v.array(v.string()) },
  returns: v.array(
    v.object({ path: v.string(), url: v.string(), listUrl: v.string() })
  ),
  handler: async (ctx, args) => {
    const base = env.HARNESS_WORKER_URL;
    const secret = env.SERVICE_SECRET;
    if (env.HANDOFF_DESKTOP !== "1" || !(base && secret)) {
      return [];
    }
    const reader = await threadReader(ctx);
    if (!reader) {
      return [];
    }
    const wanted = [...new Set(args.paths)]
      .filter((path) => path.length > 0 && path.length <= MAX_URL_PATH)
      .slice(0, MAX_URL_PATHS);
    const presented = await Promise.all(
      wanted.map(
        async (path) =>
          [path, await wasPresented(ctx, reader.organizationId, path)] as const
      )
    );
    return await Promise.all(
      presented
        .filter(([, ok]) => ok)
        .map(async ([path]) => {
          const sig = await signFilePath(secret, path);
          return {
            path,
            url: presentedFileUrl(base, path, sig),
            listUrl: presentedFileUrl(base, path, sig, true),
          };
        })
    );
  },
});

/** The message to resolve and the workspace's registered folders. */
export const messageToResolve = internalQuery({
  args: { activityId: v.id("threadActivities") },
  returns: v.union(
    v.null(),
    v.object({
      text: v.string(),
      roots: v.array(v.string()),
      threadId: v.id("threads"),
    })
  ),
  handler: async (ctx, { activityId }) => {
    const row = await ctx.db.get("threadActivities", activityId);
    if (row?.type !== "message") {
      return null;
    }
    const repositories = await workspaceRepositories(ctx, row.organizationId);
    const roots = repositories
      .filter(isLocalRepository)
      .map((repository: Doc<"repositories">) => repository.localPath)
      .filter((path): path is string => typeof path === "string");
    return { text: row.body, roots, threadId: row.threadId };
  },
});

export const setMessageAttachments = internalMutation({
  args: {
    activityId: v.id("threadActivities"),
    attachments: v.array(presentedFileValidator),
  },
  returns: v.null(),
  handler: async (ctx, { activityId, attachments }) => {
    const row = await ctx.db.get("threadActivities", activityId);
    if (row?.type === "message" && attachments.length > 0) {
      await ctx.db.patch("threadActivities", activityId, { attachments });
      await notePresentedPaths(
        ctx,
        { _id: row.threadId, organizationId: row.organizationId },
        attachments,
        activityId
      );
    }
    return null;
  },
});

/** Stats the files a stored message links (best effort: never retried). */
export const resolveMessage = internalAction({
  args: { activityId: v.id("threadActivities") },
  returns: v.null(),
  handler: async (ctx, { activityId }) => {
    const message = await ctx.runQuery(
      internal.presentedFiles.messageToResolve,
      { activityId }
    );
    if (!message) {
      return null;
    }
    try {
      const attachments = await resolvePresentedFilesRequest(message);
      if (attachments.length > 0) {
        await ctx.runMutation(internal.presentedFiles.setMessageAttachments, {
          activityId,
          attachments,
        });
      }
    } catch (error) {
      console.warn(
        `presented files: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    return null;
  },
});

// ---- Results (Tasks > Results) ------------------------------------------------------

/** Results listed at most (newest first). */
export const RESULTS_MAX = 100;
const NAME_OF_PATH = /[^/]+$/u;

export const resultValidator = v.object({
  file: presentedFileValidator,
  /** When it was first presented. */
  at: v.number(),
  thread: v.object({
    _id: v.id("threads"),
    key: v.string(),
    title: v.string(),
  }),
  /** Who presented it; null on rows older than the Results tab. */
  agent: v.union(
    v.null(),
    v.object({
      key: v.string(),
      name: v.string(),
      /** The agent's team (its orchestrator). */
      teamId: v.optional(v.id("orchestrators")),
    })
  ),
});

type Activity = Doc<"threadActivities">;

const attachmentsOf = (row: Activity | null): PresentedFile[] => {
  if (
    row &&
    (row.type === "message" || row.type === "update" || row.type === "report")
  ) {
    return row.attachments ?? [];
  }
  return [];
};

/** A file known only by its path (rows older than `activityId`). */
const bareFile = (path: string): PresentedFile => ({
  path,
  name: NAME_OF_PATH.exec(path)?.[0] ?? path,
  kind: "other",
  size: 0,
  mime: "application/octet-stream",
});

/** Memoizes one read per key across the rows of a call. */
const memo = <K, T>(load: (key: K) => Promise<T>) => {
  const cache = new Map<K, Promise<T>>();
  return (key: K): Promise<T> => {
    let hit = cache.get(key);
    if (!hit) {
      hit = load(key);
      cache.set(key, hit);
    }
    return hit;
  };
};

/**
 * Everything agents presented in the workspace's tasks, newest first: the
 * file, the task, who made it and when (the Results tab). Chats are left
 * out (they are one person's); at most RESULTS_MAX.
 */
export const results = query({
  args: {},
  returns: v.array(resultValidator),
  handler: async (ctx) => {
    const reader = await threadReader(ctx);
    if (!reader) {
      return [];
    }
    const rows = await ctx.db
      .query("presentedPaths")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", reader.organizationId)
      )
      .order("desc")
      .take(RESULTS_MAX);
    const threadOf = memo((id: Id<"threads">) => ctx.db.get("threads", id));
    const activityOf = memo((id: Id<"threadActivities">) =>
      ctx.db.get("threadActivities", id)
    );
    const agentOf = memo(async (ref: string) => {
      const [threadId, key] = ref.split("|") as [Id<"threads">, string];
      return await ctx.db
        .query("threadAgents")
        .withIndex("by_threadId_and_key", (q) =>
          q.eq("threadId", threadId).eq("key", key)
        )
        .unique();
    });
    const views = await Promise.all(
      rows.map(async (row) => {
        const thread = await threadOf(row.threadId);
        if (!thread || isChatThread(thread)) {
          return null;
        }
        const activity = row.activityId
          ? await activityOf(row.activityId)
          : null;
        const file =
          attachmentsOf(activity).find(
            (item) => item.path === row.path || item.source === row.path
          ) ?? bareFile(row.path);
        const authorKey = activity?.authorKey;
        const agent = authorKey
          ? await agentOf(`${thread._id}|${authorKey}`)
          : null;
        return {
          file,
          at: activity?.at ?? row._creationTime,
          thread: {
            _id: thread._id,
            key: threadKey(thread.number),
            title: thread.title,
          },
          agent: agent
            ? {
                key: agent.key,
                name: agentDisplayName(agent.name, agent.key),
                teamId: agent.orchestratorId,
              }
            : null,
        };
      })
    );
    return views.filter((view) => view !== null);
  },
});
