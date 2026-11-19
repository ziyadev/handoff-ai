import { createFileRoute } from "@tanstack/react-router";
import { SettingsIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";

export const Route = createFileRoute("/_app/settings")({
  component: SettingsPage,
});

function SettingsPage() {
  return (
    <AppPage title="Settings">
      <EmptyState
        description="Workspace, members, billing, harnesses and preferences will live here."
        icon={SettingsIcon}
        title="Settings aren't built yet"
      />
    </AppPage>
  );
}
