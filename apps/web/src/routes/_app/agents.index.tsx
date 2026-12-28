import { createFileRoute, redirect } from "@tanstack/react-router";
import { searchParams, textParam } from "#/lib/search-params.ts";
import { fromRolesSearch } from "#/lib/team-redirects.ts";

// Agents live on the Team page; `?role` / `?owner` deep links still open the
// agent (or "New agent") there.
export const Route = createFileRoute("/_app/agents/")({
  validateSearch: searchParams({
    role: textParam,
    owner: textParam,
  }),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/teams",
      search: fromRolesSearch(search) as never,
      replace: true,
    });
  },
});
