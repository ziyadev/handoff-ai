import { createFileRoute } from "@tanstack/react-router";
import { AppPage } from "#/components/app-page.tsx";
import { MyThreadsView } from "#/components/threads/my-threads-view.tsx";
import { NewThreadButton } from "#/components/threads-view.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/my-threads")({
  head: () => ({ meta: seo({ title: "My threads" }) }),
  component: MyThreadsPage,
});

function MyThreadsPage() {
  return (
    <AppPage
      actions={<NewThreadButton />}
      subtitle="Threads assigned to you, you are involved in, or opened."
      title="My threads"
      wide
    >
      <MyThreadsView />
    </AppPage>
  );
}
