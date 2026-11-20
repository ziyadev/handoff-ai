import { createFileRoute } from "@tanstack/react-router";
import { LayersIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/views")({
  head: () => ({ meta: seo({ title: "Views" }) }),
  component: ViewsPage,
});

function ViewsPage() {
  return (
    <AppPage title="Views">
      <EmptyState
        description="Save a filter as a view to find the same threads again."
        icon={LayersIcon}
        title="No saved views"
      />
    </AppPage>
  );
}
