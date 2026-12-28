import { createFileRoute, redirect } from "@tanstack/react-router";
import { flagParam, searchParams } from "#/lib/search-params.ts";
import { fromOrchestratorsSearch } from "#/lib/team-redirects.ts";

// Orchestrators moved out of Settings to the Team page (/teams), where each
// one is a team. `?new=true` opens "New team" there.
export const Route = createFileRoute("/_app/settings/orchestrators")({
  validateSearch: searchParams({
    new: flagParam,
  }),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/teams",
      search: fromOrchestratorsSearch(search) as never,
      replace: true,
    });
  },
});
