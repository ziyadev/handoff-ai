import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

// MCPs moved into Settings. Forward `?mcp` / `?connect` so the detail sheet
// deep links keep working.
export const Route = createFileRoute("/_app/mcps")({
  validateSearch: z.object({
    mcp: z.string().optional(),
    connect: z.boolean().optional(),
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/mcps", search, replace: true });
  },
});
