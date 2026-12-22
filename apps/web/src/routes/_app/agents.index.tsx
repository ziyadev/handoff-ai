import { createFileRoute, redirect } from "@tanstack/react-router";
import { searchParams, textParam } from "#/lib/search-params.ts";

// Agent roles moved into Settings. Forward `?role` / `?owner` so the role
// sheet deep links keep working.
export const Route = createFileRoute("/_app/agents/")({
  validateSearch: searchParams({
    role: textParam,
    owner: textParam,
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/agent-roles", search, replace: true });
  },
});
