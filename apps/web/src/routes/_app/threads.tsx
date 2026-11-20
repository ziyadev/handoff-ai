import { createFileRoute } from "@tanstack/react-router";
import { AppPage } from "#/components/app-page.tsx";
import { ThreadsView } from "#/components/threads-view.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/threads")({
  head: () => ({ meta: seo({ title: "Threads" }) }),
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
