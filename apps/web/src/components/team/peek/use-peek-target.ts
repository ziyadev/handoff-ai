import { useMemo } from "react";
import type { PeekTarget } from "#/lib/peek.ts";
import { useAgentRoles, useOrchestrators } from "#/lib/team.ts";

// The peek for an agent as a thread shows it: a worker peeks its agent role,
// an orchestrator its team. Unknown ids (an archived role) peek nothing.

export interface PeekableAgent {
  kind: "orchestrator" | "worker";
  /** Own id for orchestrators; the owning orchestrator's for workers. */
  orchestratorId: string;
  roleId?: string;
}

export const usePeekTarget = (
  agent: PeekableAgent | undefined
): PeekTarget | undefined => {
  const { orchestrators } = useOrchestrators();
  const { roles } = useAgentRoles();
  const kind = agent?.kind;
  const orchestratorId = agent?.orchestratorId;
  const roleId = agent?.roleId;
  return useMemo(() => {
    if (kind === "worker") {
      const role = roles.find((item) => item._id === roleId);
      return role ? { kind: "role", slug: role.slug } : undefined;
    }
    if (kind === "orchestrator") {
      const team = orchestrators.find((item) => item._id === orchestratorId);
      return team ? { kind: "team", slug: team.slug } : undefined;
    }
  }, [kind, orchestratorId, orchestrators, roleId, roles]);
};
