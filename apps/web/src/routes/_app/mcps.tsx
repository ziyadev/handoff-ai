import { createFileRoute, redirect } from "@tanstack/react-router";
import { flagParam, searchParams, textParam } from "#/lib/search-params.ts";

const searchSchema = searchParams({
  mcp: textParam,
  connect: flagParam,
});

// MCPs moved into Settings. Forward `?mcp` / `?connect` so the detail sheet
// deep links keep working.
export const Route = createFileRoute("/_app/mcps")({
  validateSearch: searchSchema,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/mcps", search, replace: true });
  },
});
