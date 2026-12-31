import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { MentionInput } from "@handoff/backend/convex/mentionModel";
import { useMutation } from "convex/react";
import { useEffect } from "react";
import type { OutboxMessage } from "#/lib/message-outbox.ts";
import { browserStorage, restoreSavedOutboxes } from "#/lib/message-outbox.ts";

interface SavedChatMessage extends OutboxMessage {
  attachmentIds?: Id<"threadAttachments">[];
  mentions?: MentionInput[];
  text: string;
}

interface SavedThreadMessage extends OutboxMessage {
  body: string;
  mentions?: MentionInput[];
}

/**
 * On launch, sends the messages a closed or reloaded app still had queued
 * (message-outbox.ts). The backend skips any that got through before the
 * close, so nothing is stored twice.
 */
export const SavedOutboxSender = () => {
  const sendMany = useMutation(api.chats.sendMany);
  const sendMessages = useMutation(api.threads.sendMessages);

  useEffect(() => {
    const storage = browserStorage();
    if (!storage) {
      return;
    }
    restoreSavedOutboxes(storage, async (kind, target, messages) => {
      if (kind === "chat") {
        await sendMany({
          chatId: target as Id<"threads">,
          messages: messages as SavedChatMessage[],
        });
        return;
      }
      await sendMessages({
        messages: messages as SavedThreadMessage[],
        threadId: target as Id<"threads">,
      });
    }).catch(() => {
      // A message that still can't go out stays saved for the next launch.
    });
  }, [sendMany, sendMessages]);

  return null;
};
