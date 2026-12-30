import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";

// The Home chat's backend (`packages/backend/convex/chats.ts`). The only
// file of the web app that names the chats API.

/** A conversation in the list (`chats.list`), newest first. */
export type ChatSummary = FunctionReturnType<typeof api.chats.list>[number];

/** One conversation (`chats.get`); null when it's gone. */
export type ChatDetail = NonNullable<FunctionReturnType<typeof api.chats.get>>;

/** A task (a task thread) the orchestrator started from a chat. */
export type ChatTask = ChatDetail["tasks"][number];

export const chatsApi = api.chats;

export const chatListQuery = convexQuery(api.chats.list, {});

export const chatQuery = (chatId: Id<"threads"> | undefined) =>
  convexQuery(api.chats.get, chatId ? { chatId } : "skip");

/** The task's key (`HND-12`). */
export const taskKey = (task: ChatTask): string => task.key;

/** An archived conversation (`chats.archived`), last archived first. */
export type ArchivedChat = FunctionReturnType<
  typeof api.chats.archived
>[number];

export const archivedChatsQuery = (search: string) =>
  convexQuery(api.chats.archived, search.trim() ? { search } : {});

/** What deleting these chats takes with it (the delete dialog). */
export const removalPreviewQuery = (chatIds: readonly Id<"threads">[]) =>
  convexQuery(
    api.chats.removalPreview,
    chatIds.length > 0 ? { chatIds: [...chatIds] } : "skip"
  );
