import { InboxIcon } from "@hugeicons/core-free-icons";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { InboxView } from "#/components/inbox/inbox-view.tsx";
import type { InboxFilter } from "#/lib/inbox.ts";
import { seo } from "#/lib/seo.ts";

const SUBTITLE =
  "Approvals, mentions, PRs to review and runs that need a decision.";

const DEFAULT_FILTER = "open";

export const Route = createFileRoute("/_app/inbox")({
  // `?filter=` picks a view; the default (open items) leaves the URL clean.
  validateSearch: z.object({
    filter: z
      .enum([
        "approvals",
        "mentions",
        "reviews",
        "failures",
        "read",
        "archived",
        "all",
      ])
      .optional()
      .catch(undefined),
  }),
  head: () => ({ meta: seo({ title: "Inbox" }) }),
  component: InboxPage,
  errorComponent: InboxError,
});

function InboxPage() {
  const { filter = DEFAULT_FILTER } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const changeFilter = useCallback(
    (next: InboxFilter) =>
      navigate({
        search: next === "open" || next === "unread" ? {} : { filter: next },
        replace: true,
        resetScroll: false,
      }),
    [navigate]
  );
  return (
    <AppPage subtitle={SUBTITLE} title="Inbox">
      <InboxView filter={filter} onFilterChange={changeFilter} />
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
