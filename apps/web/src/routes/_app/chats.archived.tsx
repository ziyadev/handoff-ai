import { createFileRoute } from "@tanstack/react-router";
import { AppPage } from "#/components/app-page.tsx";
import { ArchivedChats } from "#/components/chat/archived-chats.tsx";
import { seo } from "#/lib/seo.ts";

// Archived chats: put away from the sidebar and Home, everything kept.
export const Route = createFileRoute("/_app/chats/archived")({
  head: () => ({ meta: seo({ title: "Archived chats" }) }),
  component: ArchivedChatsRoute,
});

function ArchivedChatsRoute() {
  return (
    <AppPage
      subtitle="Chats you put away. They keep their messages, results and files, and tasks they started keep running."
      title="Archived chats"
    >
      <ArchivedChats />
    </AppPage>
  );
}
