import { api } from "@handoff/backend/convex/_generated/api";
import { useConvex } from "convex/react";
import { useCallback } from "react";

/**
 * Starting a chat with the orchestrator from outside the Home page (the
 * desktop quick prompt, the tray's "New chat"): `api.chats.create({ text })`,
 * opened at `/chat/<id>`.
 */

/** Where a chat lives. */
export const chatPath = (chatId: string): string =>
  `/chat/${encodeURIComponent(chatId)}`;

/** Where the tray's "New chat" goes: Home, a new conversation. */
export const NEW_CHAT_PATH = "/dashboard";

/**
 * Starts a conversation with `text` and returns the in-app path that shows it
 * working. Throws when it couldn't start (the caller keeps the text).
 */
export const useStartChat = (): ((text: string) => Promise<string>) => {
  const convex = useConvex();
  return useCallback(
    async (text: string) => {
      const { chatId } = await convex.mutation(api.chats.create, { text });
      return chatPath(chatId);
    },
    [convex]
  );
};
