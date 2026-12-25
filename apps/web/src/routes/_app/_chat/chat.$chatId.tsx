import { createFileRoute } from "@tanstack/react-router";
import { seo } from "#/lib/seo.ts";

// One conversation with Handoff; the `_chat` layout renders it
// (components/chat/chat-screen.tsx).
export const Route = createFileRoute("/_app/_chat/chat/$chatId")({
  head: () => ({ meta: seo({ title: "Chat" }) }),
});
