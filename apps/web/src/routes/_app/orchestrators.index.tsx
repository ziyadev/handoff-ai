import { createFileRoute, redirect } from "@tanstack/react-router";
import { flagParam, searchParams } from "#/lib/search-params.ts";
import { fromOrchestratorsSearch } from "#/lib/team-redirects.ts";

// Teams live on the Team page; `?new=true` still opens "New team" there.
export const Route = createFileRoute("/_app/orchestrators/")({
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
