import { createFileRoute, Link } from "@tanstack/react-router";
import { SquareTerminalIcon } from "lucide-react";
import { z } from "zod";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { SessionWorkspace } from "#/components/workspace/session-workspace.tsx";
import { sessionById } from "#/lib/mock-sessions.ts";
import { seo } from "#/lib/seo.ts";

const LINE_PARAM = /^\d+(?:-\d+)?$/u;

// `tab` switches push history; `file` / `line` are written with
// `replace: true` (see session-workspace.tsx). Bad values fall back to
// undefined so a stale link still opens the workspace.
const searchSchema = z.object({
  tab: z
    .enum(["chat", "changes", "files", "terminal", "preview"])
    .optional()
    .catch(undefined),
  file: z.string().min(1).optional().catch(undefined),
  // The router parses `?line=12` as a number, so coerce before validating.
  line: z.coerce.string().regex(LINE_PARAM).optional().catch(undefined),
});

// MOCK: sessions come from lib/mock-sessions.ts + the shared session store.
export const Route = createFileRoute("/_app/sessions/$sessionId")({
  validateSearch: searchSchema,
  head: ({ params }) => {
    const session = sessionById(params.sessionId);
    return {
      meta: seo({
        title: session
          ? `${session.agent} · ${session.thread.key}`
          : "Session not found",
      }),
    };
  },
  component: SessionWorkspaceRoute,
});

function SessionWorkspaceRoute() {
  const { sessionId } = Route.useParams();
  const search = Route.useSearch();

  if (!sessionById(sessionId)) {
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

  return <SessionWorkspace search={search} sessionId={sessionId} />;
}
