import { createContext, useContext } from "react";

// A timeline shown as a chat (the Home conversation with Handoff): the
// viewer's own messages are bubbles on the right, and agents' rows drop their
// role tags. Thread pages don't set it and keep their log layout.

export interface ChatStyle {
  /**
   * The chat's latest "Couldn't reply" note, when nothing came after it:
   * it carries Try again (chat-conversation.tsx).
   */
  retry?: { activityId: string; onRetry: () => void };
  /** The viewer's participant id: their messages render as bubbles. */
  viewerId: string;
}

export const ChatStyleContext = createContext<ChatStyle | null>(null);

export const useChatStyle = (): ChatStyle | null =>
  useContext(ChatStyleContext);
