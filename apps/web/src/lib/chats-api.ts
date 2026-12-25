import { convexQuery } from "@convex-dev/react-query";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FunctionReference } from "convex/server";
import { makeFunctionReference } from "convex/server";
import type { ThreadStatus } from "#/lib/thread-types.ts";

// The Home chat's backend (`packages/backend/convex/chats.ts`), by name.
//
// INTEGRATION NOTE: this is the ONLY file of the web app that knows the chats
// API. The references are built by name (`makeFunctionReference("chats:list")`,
// as lib/nav-counts.ts does) so the web app type-checks before
// `convex/_generated/api` lists `api.chats`. They already work at runtime once
// chats.ts is deployed. When it has landed, swap each one for `api.chats.*`
// and the local types below for `FunctionReturnType<typeof api.chats.*>` (and
// check the argument names: `text`, `attachmentIds`, `repositoryId`).

/** A conversation in the list (`chats.list`), newest first. */
export interface ChatSummary {
  _id: Id<"threads">;
  preview: string | null;
  title: string;
  updatedAt: number;
}

/** A task (a task thread) the orchestrator started from a chat. */
export interface ChatTask {
  _id: Id<"threads">;
  /** `HND-12`; older payloads may call it `ref` or omit it (then `number`). */
  key?: string;
  number: number;
  ref?: string;
  status: ThreadStatus;
  title: string;
}

/** One conversation (`chats.get`); null when it's gone. */
export interface ChatDetail {
  _id: Id<"threads">;
  repositoryId?: Id<"repositories">;
  tasks: ChatTask[];
  title: string;
  updatedAt: number;
}

const list: FunctionReference<
  "query",
  "public",
  Record<string, never>,
  ChatSummary[]
> = makeFunctionReference("chats:list");

const get: FunctionReference<
  "query",
  "public",
  { chatId: Id<"threads"> },
  ChatDetail | null
> = makeFunctionReference("chats:get");

const create: FunctionReference<
  "mutation",
  "public",
  {
    attachmentIds?: Id<"threadAttachments">[];
    repositoryId?: Id<"repositories">;
    text: string;
  },
  { chatId: Id<"threads"> }
> = makeFunctionReference("chats:create");

const send: FunctionReference<
  "mutation",
  "public",
  {
    attachmentIds?: Id<"threadAttachments">[];
    chatId: Id<"threads">;
    text: string;
  },
  null
> = makeFunctionReference("chats:send");

const rename: FunctionReference<
  "mutation",
  "public",
  { chatId: Id<"threads">; title: string },
  null
> = makeFunctionReference("chats:rename");

const remove: FunctionReference<
  "mutation",
  "public",
  { chatId: Id<"threads"> },
  null
> = makeFunctionReference("chats:remove");

export const chatsApi = { create, get, list, remove, rename, send } as const;

export const chatListQuery = convexQuery(chatsApi.list, {});

export const chatQuery = (chatId: Id<"threads"> | undefined) =>
  convexQuery(chatsApi.get, chatId ? { chatId } : "skip");

/** The task's key (`HND-12`), whatever the payload called it. */
export const taskKey = (task: ChatTask): string =>
  task.key ?? task.ref ?? `HND-${task.number}`;
