import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { createFileRoute, useParams, useSearch } from "@tanstack/react-router";
import { ChatHome } from "#/components/chat/chat-screen.tsx";

// Home is one chat with Handoff: `/dashboard` (a new chat) and
// `/chat/$chatId` share this layout, so the screen stays mounted when the
// first message turns a new chat into `/chat/<id>` mid-animation.
export const Route = createFileRoute("/_app/_chat")({
  component: ChatLayout,
});

function ChatLayout() {
  const { chatId } = useParams({ strict: false });
  const search: { with?: string } = useSearch({ strict: false });
  return (
    <ChatHome
      chatId={chatId as Id<"threads"> | undefined}
      talkWith={chatId ? undefined : search.with}
    />
  );
}
