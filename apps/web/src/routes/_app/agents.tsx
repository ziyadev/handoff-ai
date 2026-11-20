import { createFileRoute } from "@tanstack/react-router";
import { BotIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/agents")({
  head: () => ({ meta: seo({ title: "Agents" }) }),
  component: AgentsPage,
});

function AgentsPage() {
  return (
    <AppPage title="Agents">
      <EmptyState
        description="Agents run your threads inside a harness. Create one to start handing off work."
        icon={BotIcon}
        title="No agents configured"
      />
    </AppPage>
  );
}
