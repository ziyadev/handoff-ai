import { createFileRoute, redirect } from "@tanstack/react-router";
import { flagParam, searchParams } from "#/lib/search-params.ts";

// Orchestrator management moved into Settings. `?new=true` opens the create
// sheet there, so forward it.
export const Route = createFileRoute("/_app/orchestrators/")({
  validateSearch: searchParams({
    new: flagParam,
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/orchestrators", search, replace: true });
  },
});
