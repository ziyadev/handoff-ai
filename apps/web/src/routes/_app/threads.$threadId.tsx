import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { MessagesSquareIcon } from "lucide-react";
import { useCallback } from "react";
import { z } from "zod";
import { EmptyState } from "#/components/empty-state.tsx";
import { ThreadPage } from "#/components/thread/thread-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  resolveThreadId,
  threadFixture,
} from "#/lib/mock-thread-details/index.ts";
import { seo } from "#/lib/seo.ts";

// MOCK: each id renders its fixture from lib/mock-thread-details until
// threads have a backend. "demo" is an alias for hnd-88.
export const Route = createFileRoute("/_app/threads/$threadId")({
  // `?session=<agentId>` opens that agent's session drawer (deep-linkable).
  validateSearch: z.object({ session: z.string().optional() }),
  head: ({ params }) => ({
    meta: seo({
      title: threadFixture(params.threadId)?.detail.title ?? "Thread not found",
    }),
  }),
  component: ThreadDetailRoute,
});

function ThreadDetailRoute() {
  const { threadId: param } = Route.useParams();
  const { session } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const openSession = useCallback(
    (agentId: string) =>
      navigate({ search: { session: agentId }, resetScroll: false }),
    [navigate]
  );
  const closeSession = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );

  const threadId = resolveThreadId(param);
  if (!threadFixture(threadId)) {
    return (
      <EmptyState
        description="It may have been deleted, or the link is from another workspace."
        icon={MessagesSquareIcon}
        title="Thread not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/threads">Back to threads</Link>
        </Button>
      </EmptyState>
    );
  }

  return (
    <ThreadPage
      // Remount per thread so scroll pinning and panel state start fresh.
      key={threadId}
      onCloseSession={closeSession}
      onOpenSession={openSession}
      sessionId={session}
      threadId={threadId}
    />
  );
}
