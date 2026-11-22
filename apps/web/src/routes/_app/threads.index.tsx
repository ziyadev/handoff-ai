import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import type { ThreadsViewMode } from "#/components/threads/board/view-preference.ts";
import {
  THREAD_VIEWS,
  useThreadsViewPreference,
} from "#/components/threads/board/view-preference.ts";
import { NewThreadButton, ThreadsView } from "#/components/threads-view.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/threads/")({
  // `?view=board|list` picks the view (shareable); without it, the viewer's
  // last choice on this device, else the board.
  validateSearch: z.object({
    view: z.enum(THREAD_VIEWS).optional().catch(undefined),
  }),
  head: () => ({ meta: seo({ title: "Threads" }) }),
  component: ThreadsPage,
});

function ThreadsPage() {
  const { view: linked } = Route.useSearch();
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
      subtitle="Every problem gets a thread: signals, agents and the people who need to weigh in."
      title="Threads"
      wide={view === "board"}
    >
      <ThreadsView onViewChange={changeView} view={view} />
    </AppPage>
  );
}
