import { createFileRoute } from "@tanstack/react-router";
import { FolderKanbanIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/projects")({
  head: () => ({ meta: seo({ title: "Projects" }) }),
  component: ProjectsPage,
});

function ProjectsPage() {
  return (
    <AppPage title="Projects">
      <EmptyState
        description="Group threads into projects with boards, lists and timelines."
        icon={FolderKanbanIcon}
        title="No projects yet"
      />
    </AppPage>
  );
}
