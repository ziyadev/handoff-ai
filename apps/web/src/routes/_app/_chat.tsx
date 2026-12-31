import { createFileRoute } from "@tanstack/react-router";

// Home is one chat with Handoff: `/dashboard` (a new chat) and
// `/chat/$chatId`. The app layout draws it (components/chat/chat-stage.tsx),
// not this route, so the screen stays mounted when the first message turns a
// new chat into `/chat/<id>` mid-animation, and while the desktop Settings
// window floats over it.
export const Route = createFileRoute("/_app/_chat")({});
