import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

// Agent roles moved into Settings. Forward `?role` / `?owner` so the role
// sheet deep links keep working.
export const Route = createFileRoute("/_app/agents/")({
  validateSearch: z.object({
    role: z.string().optional(),
    owner: z.string().optional(),
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/agent-roles", search, replace: true });
  },
});
