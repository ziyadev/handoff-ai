import { createFileRoute } from "@tanstack/react-router";
import { AppPage } from "#/components/app-page.tsx";
import { InboxView } from "#/components/inbox/inbox-view.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/inbox")({
  head: () => ({ meta: seo({ title: "Inbox" }) }),
  component: InboxPage,
});

function InboxPage() {
  return (
    <AppPage
      subtitle="Approvals, questions from agents, PRs to review and runs that need a decision."
      title="Inbox"
    >
      <InboxView />
    </AppPage>
  );
}
