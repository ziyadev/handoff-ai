import { createFileRoute } from "@tanstack/react-router";
import { AppPage } from "#/components/app-page.tsx";
import { ThreadsView } from "#/components/threads-view.tsx";

export const Route = createFileRoute("/_app/threads")({
  component: ThreadsPage,
});

function ThreadsPage() {
  return (
    <AppPage
      subtitle="Work handed off to AI agents across harnesses."
      title="Threads"
    >
      <ThreadsView />
    </AppPage>
  );
}
