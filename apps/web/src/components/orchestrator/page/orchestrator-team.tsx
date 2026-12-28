import { useMemo } from "react";
import { useAgentRoles, useOrchestrators } from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";

// A team's agents. The lead also keeps agents whose team is gone (the
// backend routes their work to it), as the Team page shows them.

/** Its agents; the lead also keeps agents whose team is gone. */
export const teamOf = (
  orchestrator: Pick<OrchestratorView, "_id" | "isLead">,
  orchestrators: readonly OrchestratorView[],
  roles: readonly AgentRoleView[]
) => {
  const known = new Set(orchestrators.map((item) => item._id));
  return roles.filter(
    (role) =>
      role.orchestratorId === orchestrator._id ||
      (orchestrator.isLead && !known.has(role.orchestratorId))
  );
};

/** The team's agents (preloaded by the team page's loader). */
export const useTeamRoles = (
  orchestrator: Pick<OrchestratorView, "_id" | "isLead">
) => {
  const { orchestrators } = useOrchestrators();
  const { roles } = useAgentRoles();
  return useMemo(
    () => teamOf(orchestrator, orchestrators, roles),
    [orchestrator, orchestrators, roles]
  );
};
