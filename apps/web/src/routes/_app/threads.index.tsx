import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback } from "react";
import { AppPage } from "#/components/app-page.tsx";
import type { ThreadsViewMode } from "#/components/threads/board/view-preference.ts";
import {
  THREAD_VIEWS,
  useThreadsViewPreference,
} from "#/components/threads/board/view-preference.ts";
import { MyThreadsView } from "#/components/threads/my-threads-view.tsx";
import { NewThreadButton, ThreadsView } from "#/components/threads-view.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { prefetchOnClient } from "#/lib/route-data.ts";
import { choiceParam, searchParams } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { orchestratorsQuery } from "#/lib/team.ts";
import { threadListQuery, workspaceLiveQuery } from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

export const Route = createFileRoute("/_app/threads/")({
  // `?view=board|list` picks the view (shareable); without it, the viewer's
  // last choice on this device, else the board.
  // `?tab=mine` shows the viewer's own threads instead of everyone's.
  validateSearch: searchParams({
    view: choiceParam(THREAD_VIEWS),
    tab: choiceParam(["mine"]),
  }),
  loader: ({ context }) =>
    prefetchOnClient(
      context.queryClient,
      threadListQuery,
      workspaceLiveQuery,
      membersQuery,
      orchestratorsQuery
    ),
  head: () => ({ meta: seo({ title: "Tasks" }) }),
  component: ThreadsPage,
});

const EXACT_TAB = { exact: true, includeSearch: true };
const MINE_TAB = { tab: "mine" } as const;
const ALL_TAB = {};

// Segmented control (DESIGN.md 5.3), as links so each tab has its own URL.
const tabClass = (active: boolean) =>
  cn(
    "rounded-pill text-fg-2 hover:text-foreground focus-visible:outline-ring flex h-6 items-center px-[9px] text-xs font-medium transition-colors outline-none focus-visible:outline-2",
    active && "bg-background text-foreground shadow-card"
  );

const ThreadTabs = ({ mine }: { mine: boolean }) => (
  <nav
    aria-label="Whose tasks"
    className="bg-surface-3 mb-4 flex w-fit gap-0.5 rounded-md p-0.5"
  >
    <Link
      activeOptions={EXACT_TAB}
      className={tabClass(!mine)}
      search={ALL_TAB}
      to="/threads"
    >
      All tasks
    </Link>
    <Link className={tabClass(mine)} search={MINE_TAB} to="/threads">
      Mine
    </Link>
  </nav>
);

function ThreadsPage() {
  const { tab, view: linked } = Route.useSearch();
  const mine = tab === "mine" && !IS_DESKTOP;
  const { email } = useCurrentUser();
  const [stored, setStored] = useThreadsViewPreference(email);
  const navigate = useNavigate({ from: Route.fullPath });
  const view = linked ?? stored;
  const changeView = useCallback(
    (next: ThreadsViewMode) => {
      setStored({ view: next });
      navigate({
        search: (prev) => ({ ...prev, view: next }),
        replace: true,
        resetScroll: false,
      }).catch(() => undefined);
    },
    [navigate, setStored]
  );
  return (
    <AppPage
      actions={<NewThreadButton />}
      subtitle={
        IS_DESKTOP
          ? "Work you handed off to agents on this computer."
          : "Every problem gets a task: signals, agents and the people who need to weigh in."
      }
      title="Tasks"
      wide
    >
      {/* One person uses the desktop app: every thread is theirs. */}
      {IS_DESKTOP ? null : <ThreadTabs mine={mine} />}
      {mine ? (
        <MyThreadsView />
      ) : (
        <ThreadsView onViewChange={changeView} view={view} />
      )}
    </AppPage>
  );
}
