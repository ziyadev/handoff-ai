import { createContext, useContext } from "react";

// A timeline shown as a chat (the Home conversation with Handoff): the
// viewer's own messages are bubbles on the right, and agents' rows drop their
// role tags. Thread pages don't set it and keep their log layout.

export interface ChatStyle {
  /** The viewer's participant id: their messages render as bubbles. */
  viewerId: string;
}

export const ChatStyleContext = createContext<ChatStyle | null>(null);

export const useChatStyle = (): ChatStyle | null =>
  useContext(ChatStyleContext);
