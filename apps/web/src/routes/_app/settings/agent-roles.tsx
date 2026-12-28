import { createFileRoute, redirect } from "@tanstack/react-router";
import { searchParams, textParam } from "#/lib/search-params.ts";
import { fromRolesSearch } from "#/lib/team-redirects.ts";

// Agent roles moved out of Settings to the Team page (/teams). `?role=<slug>`
// opens that agent's peek there; `?role=new` opens "New agent".
export const Route = createFileRoute("/_app/settings/agent-roles")({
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
