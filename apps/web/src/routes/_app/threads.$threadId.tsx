import { MessageMultiple01Icon } from "@hugeicons/core-free-icons";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { ThreadView } from "#/components/thread/thread-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useActivityAnchor } from "#/hooks/use-activity-anchor.ts";
import { choiceParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { prefetchThread } from "#/lib/thread-prefetch.ts";
import { keyFromParam } from "#/lib/threads.ts";

const THREAD_VIEWS = ["flow"] as const;

const searchSchema = searchParams({
  session: textParam,
  run: textParam,
  // `?view=flow`: the Flow tab (who handed what to whom) instead of the chat.
  view: choiceParam(THREAD_VIEWS),
});

// `$threadId` is the lowercased thread key (`hnd-12`); the thread itself is a
// live Convex subscription (api.threads.get by key).
export const Route = createFileRoute("/_app/threads/$threadId")({
  // `?session=<agentKey>` opens that agent's latest run in the session
  // drawer (deep-linkable); `&run=<sessionId>` picks an earlier run, and
  // `?session=<sessionId>` opens that run directly.
  validateSearch: searchSchema,
  loader: ({ context, params, preload }) => {
    const key = keyFromParam(params.threadId);
    if (key) {
      prefetchThread(context.queryClient, key, { hover: preload });
    }
  },
  head: ({ params }) => ({
    meta: seo({
      title: keyFromParam(params.threadId) ?? "Task not found",
    }),
  }),
  component: ThreadDetailRoute,
});

const NotFound = () => (
  <EmptyState
    description="It may have been deleted, or the link is from another workspace."
    icon={MessageMultiple01Icon}
    title="Task not found"
  >
    <Button asChild size="sm" variant="secondary">
      <Link to="/threads">Back to threads</Link>
    </Button>
  </EmptyState>
);

function ThreadDetailRoute() {
  useActivityAnchor(); // inbox: `#activity-<id>` deep links
  const { threadId: param } = Route.useParams();
  const { session, run, view } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const openSession = useCallback(
    (agentId: string, runId?: string) =>
      navigate({
        search: (prev) => ({ view: prev.view, session: agentId, run: runId }),
        resetScroll: false,
      }),
    [navigate]
  );
  const closeSession = useCallback(
    () =>
      navigate({
        search: (prev) => ({ view: prev.view }),
        resetScroll: false,
      }),
    [navigate]
  );
  const changeView = useCallback(
    (next: "chat" | "flow") =>
      navigate({
        search: (prev) => ({
          ...prev,
          view: next === "flow" ? "flow" : undefined,
        }),
        resetScroll: false,
      }),
    [navigate]
  );

  const key = keyFromParam(param);
  if (!key) {
    return <NotFound />;
  }

  return (
    <ThreadView
      // Remount per thread so scroll pinning and panel state start fresh.
      key={key}
      missing={<NotFound />}
      onChangeView={changeView}
      onCloseSession={closeSession}
      onOpenSession={openSession}
      runId={run}
      sessionId={session}
      threadKey={key}
      view={view === "flow" ? "flow" : "chat"}
    />
  );
}
