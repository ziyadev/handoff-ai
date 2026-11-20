import { createFileRoute } from "@tanstack/react-router";
import { TerminalSquareIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/harnesses")({
  head: () => ({ meta: seo({ title: "Harnesses" }) }),
  component: HarnessesPage,
});

function HarnessesPage() {
  return (
    <AppPage title="Harnesses">
      <EmptyState
        description="Connect Claude Code, Codex, Cursor or any MCP agent to run threads."
        icon={TerminalSquareIcon}
        title="No harnesses connected"
      />
    </AppPage>
  );
}
