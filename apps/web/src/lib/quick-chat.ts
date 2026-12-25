import { api } from "@handoff/backend/convex/_generated/api";
import { useConvex } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { useCallback } from "react";
import { NO_EXTRAS, threadArgs } from "#/components/home/composer-args.ts";
import { threadParam } from "#/lib/threads.ts";

/**
 * Starting a chat with the orchestrator from outside the Home page (the
 * desktop quick prompt, the tray's "New chat"). The one place that knows the
 * chats API, so switching to it is one edit here:
 *
 * - `api.chats.create({ text })` -> `{ chatId }`, opened at `/chat/<id>`.
 * - Until that function is deployed, the text starts a task thread instead
 *   (`api.threads.create`), opened at `/threads/<key>`.
 *
 * Once `api.chats` exists in `_generated/api`, replace `createChat` with
 * `api.chats.create` and drop the thread fallback.
 */
const createChat = makeFunctionReference<
  "mutation",
  { text: string },
  { chatId: string }
>("chats:create");

/** Where a chat lives. */
export const chatPath = (chatId: string): string =>
  `/chat/${encodeURIComponent(chatId)}`;

/** Where the tray's "New chat" goes: an empty conversation, input focused. */
export const NEW_CHAT_PATH = "/dashboard?compose=1";

/** Convex's error for a function the deployment doesn't have (yet). */
const MISSING_FUNCTION = /Could not find public function/u;

const isMissingFunction = (error: unknown): boolean =>
  error instanceof Error && MISSING_FUNCTION.test(error.message);

/**
 * Starts a conversation with `text` and returns the in-app path that shows it
 * working. Throws when it couldn't start (the caller keeps the text).
 */
export const useStartChat = (): ((text: string) => Promise<string>) => {
  const convex = useConvex();
  return useCallback(
    async (text: string) => {
      try {
        const { chatId } = await convex.mutation(createChat, { text });
        return chatPath(chatId);
      } catch (error) {
        if (!isMissingFunction(error)) {
          throw error;
        }
      }
      const { key } = await convex.mutation(
        api.threads.create,
        threadArgs(text, {
          attachmentIds: [],
          extras: NO_EXTRAS,
          orchestratorId: undefined,
          permissionMode: undefined,
          repositoryId: undefined,
          status: "todo",
        })
      );
      return `/threads/${threadParam(key)}`;
    },
    [convex]
  );
};
