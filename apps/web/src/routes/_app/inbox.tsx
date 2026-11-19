import { createFileRoute } from "@tanstack/react-router";
import { InboxIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";

export const Route = createFileRoute("/_app/inbox")({ component: InboxPage });

function InboxPage() {
  return (
    <AppPage title="Inbox">
      <EmptyState
        description="Mentions, agent questions, run failures and review requests will show up here."
        icon={InboxIcon}
        title="You're all caught up"
      />
    </AppPage>
  );
}
