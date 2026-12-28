import { ComputerTerminal01Icon } from "@hugeicons/core-free-icons";
import { createFileRoute, Link } from "@tanstack/react-router";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { SessionWorkspace } from "#/components/workspace/session-workspace.tsx";
import { choiceParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { useSessionDetail } from "#/lib/sessions.ts";

const LINE_PARAM = /^\d+(?:-\d+)?$/u;

/** `?line=12` or `?line=12-20`. */
const lineParam = (value: unknown) => {
  const line = textParam(value);
  return line && LINE_PARAM.test(line) ? line : undefined;
};

// `tab` switches push history; `file` / `line` are kept for when the
// workspace can open files. Bad values fall back to undefined so a stale
// link still opens the workspace.
const searchSchema = searchParams({
  tab: choiceParam(["chat", "changes", "files", "terminal", "preview"]),
  file: textParam,
  line: lineParam,
});

// One harness session from Convex (api.sessions.get), live.
export const Route = createFileRoute("/_app/sessions/$sessionId")({
  validateSearch: searchSchema,
  head: () => ({ meta: seo({ title: "Activity" }) }),
  component: SessionWorkspaceRoute,
});

const WorkspaceSkeleton = () => (
  <div aria-busy="true" className="flex h-full min-h-0 flex-col">
    <span className="sr-only">Loading session</span>
    <div className="flex h-(--topbar-h) items-center gap-2 border-b px-3">
      <Skeleton className="size-[24px] rounded-md" />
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
  const { session, threadId } = useSessionDetail(sessionId);

  if (session === undefined) {
    return <WorkspaceSkeleton />;
  }
  if (session === null) {
    return (
      <EmptyState
        description="It may have been deleted, or the link is from another workspace."
        icon={ComputerTerminal01Icon}
        title="Session not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/sessions">Back to sessions</Link>
        </Button>
      </EmptyState>
    );
  }

  return <SessionWorkspace session={session} threadId={threadId} />;
}
