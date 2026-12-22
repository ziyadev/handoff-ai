import { createFileRoute, redirect } from "@tanstack/react-router";
import { flagParam, searchParams, textParam } from "#/lib/search-params.ts";

const searchSchema = searchParams({
  integration: textParam,
  connect: flagParam,
});

// The Integrations page was renamed MCPs (it lists MCP servers) and moved to
// /settings/mcps; keep old links and bookmarks working, including the detail
// deep link.
export const Route = createFileRoute("/_app/integrations")({
  validateSearch: searchSchema,
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/settings/mcps",
      search: { mcp: search.integration, connect: search.connect },
      replace: true,
    });
  },
});
