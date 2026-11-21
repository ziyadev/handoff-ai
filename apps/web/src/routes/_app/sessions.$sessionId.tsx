import { createFileRoute, Link } from "@tanstack/react-router";
import { SquareTerminalIcon } from "lucide-react";
import { z } from "zod";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { SessionWorkspace } from "#/components/workspace/session-workspace.tsx";
import { seo } from "#/lib/seo.ts";
import { useSessionDetail } from "#/lib/sessions.ts";

const LINE_PARAM = /^\d+(?:-\d+)?$/u;

// `tab` switches push history; `file` / `line` are kept for when the
// workspace can open files. Bad values fall back to undefined so a stale
// link still opens the workspace.
const searchSchema = z.object({
  tab: z
    .enum(["chat", "changes", "files", "terminal", "preview"])
    .optional()
    .catch(undefined),
  file: z.string().min(1).optional().catch(undefined),
  // The router parses `?line=12` as a number, so coerce before validating.
  line: z.coerce.string().regex(LINE_PARAM).optional().catch(undefined),
});

// One harness session from Convex (api.sessions.get), live.
export const Route = createFileRoute("/_app/sessions/$sessionId")({
  validateSearch: searchSchema,
  head: () => ({ meta: seo({ title: "Session" }) }),
  component: SessionWorkspaceRoute,
});

const WorkspaceSkeleton = () => (
  <div aria-busy="true" className="flex h-full min-h-0 flex-col">
    <span className="sr-only">Loading session</span>
    <div className="flex h-[46px] items-center gap-2 border-b px-3">
      <Skeleton className="size-[22px] rounded-md" />
      <Skeleton className="rounded-pill h-3.5 w-32" />
      <Skeleton className="rounded-pill h-5 w-16" />
    </div>
    <div className="flex flex-col gap-3 p-4">
      <Skeleton className="h-14 w-[340px] max-w-full rounded-lg" />
      <Skeleton className="rounded-pill h-3.5 w-72 max-w-full" />
      <Skeleton className="rounded-pill h-3.5 w-56 max-w-full" />
    </div>
  </div>
);

function SessionWorkspaceRoute() {
  const { sessionId } = Route.useParams();
  const search = Route.useSearch();
  const { session, threadId } = useSessionDetail(sessionId);

  if (session === undefined) {
    return <WorkspaceSkeleton />;
  }
  if (session === null) {
    return (
      <EmptyState
        description="It may have been deleted, or the link is from another workspace."
        icon={SquareTerminalIcon}
        title="Session not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/sessions">Back to sessions</Link>
        </Button>
      </EmptyState>
    );
  }

  return (
    <SessionWorkspace search={search} session={session} threadId={threadId} />
  );
}
