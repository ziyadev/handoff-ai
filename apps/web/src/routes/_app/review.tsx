import { createFileRoute } from "@tanstack/react-router";
import { GitPullRequestIcon } from "lucide-react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/review")({
  head: () => ({ meta: seo({ title: "Review" }) }),
  component: ReviewPage,
});

function ReviewPage() {
  return (
    <AppPage title="Needs review">
      <EmptyState
        description="When an agent finishes and is waiting on a human, the thread lands in this queue."
        icon={GitPullRequestIcon}
        title="Nothing to review"
      />
    </AppPage>
  );
}
