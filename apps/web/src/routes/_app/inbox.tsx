import { createFileRoute } from "@tanstack/react-router";
import { InboxIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { InboxView } from "#/components/inbox/inbox-view.tsx";
import { seo } from "#/lib/seo.ts";

const SUBTITLE =
  "Approvals, mentions, PRs to review and runs that need a decision.";

export const Route = createFileRoute("/_app/inbox")({
  head: () => ({ meta: seo({ title: "Inbox" }) }),
  component: InboxPage,
  errorComponent: InboxError,
});

function InboxPage() {
  return (
    <AppPage subtitle={SUBTITLE} title="Inbox">
      <InboxView />
    </AppPage>
  );
}

function InboxError() {
  return (
    <AppPage subtitle={SUBTITLE} title="Inbox">
      <EmptyState
        description="Your inbox didn't load. Check your connection and reload the page."
        icon={InboxIcon}
        title="Couldn't load the inbox"
        tone="error"
      />
    </AppPage>
  );
}
