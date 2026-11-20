import { createFileRoute } from "@tanstack/react-router";
import { AppPage } from "#/components/app-page.tsx";
import { NewThreadButton, ThreadsView } from "#/components/threads-view.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/threads/")({
  head: () => ({ meta: seo({ title: "Threads" }) }),
  component: ThreadsPage,
});

function ThreadsPage() {
  return (
    <AppPage
      actions={<NewThreadButton />}
      subtitle="Every problem gets a thread: signals, agents and the people who need to weigh in."
      title="Threads"
    >
      <ThreadsView />
    </AppPage>
  );
}
