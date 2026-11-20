import { createFileRoute, redirect } from "@tanstack/react-router";

// The single-orchestrator page moved to /orchestrators/handoff when
// specialist orchestrators arrived; keep old links and bookmarks working.
export const Route = createFileRoute("/_app/orchestrator")({
  beforeLoad: () => {
    throw redirect({
      to: "/orchestrators/$orchestratorId",
      params: { orchestratorId: "handoff" },
      replace: true,
    });
  },
});
