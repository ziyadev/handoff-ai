import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

// Orchestrator management moved into Settings. `?new=true` opens the create
// sheet there, so forward it.
export const Route = createFileRoute("/_app/orchestrators/")({
  validateSearch: z.object({
    new: z.boolean().optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/orchestrators", search, replace: true });
  },
});
