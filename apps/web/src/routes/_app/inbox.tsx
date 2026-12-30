import { InboxIcon } from "@hugeicons/core-free-icons";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import type { InboxPageFilter } from "#/components/inbox/inbox-view.tsx";
import { InboxView } from "#/components/inbox/inbox-view.tsx";
import { CHECK_CONNECTION_AND_RELOAD } from "#/lib/desktop.ts";
import { choiceParam, searchParams } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";

const SUBTITLE =
  "Approvals, questions agents ask you, customer messages, mentions and assignments.";

const DEFAULT_FILTER = "open";

export const Route = createFileRoute("/_app/inbox")({
  // `?filter=` picks a view; the default (open items) leaves the URL clean.
  validateSearch: searchParams({
    filter: choiceParam([
      "approvals",
      "customers",
      "requests",
      "mentions",
      "reviews",
      "failures",
      "read",
      "archived",
      "all",
    ]),
  }),
  head: () => ({ meta: seo({ title: "Inbox" }) }),
  component: InboxPage,
  errorComponent: InboxError,
});

function InboxPage() {
  const { filter = DEFAULT_FILTER } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const changeFilter = useCallback(
    (next: InboxPageFilter) =>
      navigate({
        search: next === "open" || next === "unread" ? {} : { filter: next },
        replace: true,
        resetScroll: false,
      }),
    [navigate]
  );
  // Flush two-pane (DESIGN.md 5.17): the header sits on the gutter and the
  // panes run edge to edge down to the bottom of the window, so this skips
  // AppPage's centred, padded frame. On desktop the outer frame is clipped to
  // the shell's height and the entrance animation runs inside it, so neither
  // sub-pixel header heights nor the rise-in offset add an outer scrollbar.
  return (
    <div className="nav:h-full nav:overflow-hidden max-nav:pb-24">
      <div className="animate-rise-in nav:h-full flex flex-col">
        <div className="max-nav:px-4 max-nav:pt-5 shrink-0 px-6 pt-6 pb-3">
          <h1 className="text-2xl leading-[1.2] font-semibold tracking-[-0.022em] text-balance max-sm:text-xl">
            Inbox
          </h1>
          <p className="text-fg-2 mt-1 text-base">{SUBTITLE}</p>
        </div>
        <InboxView filter={filter} onFilterChange={changeFilter} />
      </div>
    </div>
  );
}

function InboxError() {
  return (
    <AppPage subtitle={SUBTITLE} title="Inbox">
      <EmptyState
        description={`Your inbox didn't load. ${CHECK_CONNECTION_AND_RELOAD}`}
        icon={InboxIcon}
        title="Couldn't load the inbox"
        tone="error"
      />
    </AppPage>
  );
}
