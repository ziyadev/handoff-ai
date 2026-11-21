import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

// The Integrations page was renamed MCPs (it lists MCP servers) and moved to
// /mcps; keep old links and bookmarks working, including the detail deep link.
export const Route = createFileRoute("/_app/integrations")({
  validateSearch: z.object({
    integration: z.string().optional(),
    connect: z.boolean().optional(),
  }),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/mcps",
      search: { mcp: search.integration, connect: search.connect },
      replace: true,
    });
  },
});
