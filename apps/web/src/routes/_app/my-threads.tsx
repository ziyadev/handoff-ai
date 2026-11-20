import { createFileRoute } from "@tanstack/react-router";
import { CircleUserIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/my-threads")({
  head: () => ({ meta: seo({ title: "My threads" }) }),
  component: MyThreadsPage,
});

function MyThreadsPage() {
  return (
    <AppPage title="My threads">
      <EmptyState
        description="Threads you created, own or subscribed to will be listed here."
        icon={CircleUserIcon}
        title="No threads assigned to you"
      />
    </AppPage>
  );
}
