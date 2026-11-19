import { createFileRoute } from "@tanstack/react-router";
import { HistoryIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";

export const Route = createFileRoute("/_app/runs")({ component: RunsPage });

function RunsPage() {
  return (
    <AppPage title="Runs">
      <EmptyState
        description="Live and past agent runs across every harness, with cost and duration."
        icon={HistoryIcon}
        title="No runs yet"
      />
    </AppPage>
  );
}
