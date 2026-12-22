import { createFileRoute, redirect } from "@tanstack/react-router";
import { flagParam, searchParams, textParam } from "#/lib/search-params.ts";

const searchSchema = searchParams({
  connect: flagParam,
  integration: textParam,
  mcp: textParam,
});

// Integrations became the Tools part of Connections; `?integration=` opens the
// same item there as `?mcp=`.
export const Route = createFileRoute("/_app/integrations")({
  validateSearch: searchSchema,
  beforeLoad: ({ search }) => {
    throw redirect({
      hash: "tools",
      replace: true,
      search: {
        connect: search.connect,
        mcp: search.integration ?? search.mcp,
      },
      to: "/settings/connections",
    });
  },
});
