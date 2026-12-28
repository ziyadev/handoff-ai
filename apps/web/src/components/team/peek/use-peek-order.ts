import { useMemo } from "react";
import type { PeekTarget } from "#/lib/peek.ts";
import { useAgentRoles, useOrchestrators } from "#/lib/team.ts";

/** Every team, each followed by its agents: the order J / K walk. */
export const usePeekOrder = (): PeekTarget[] => {
  const { orchestrators } = useOrchestrators();
  const { roles } = useAgentRoles();
  return useMemo(
    () =>
      orchestrators.flatMap((team) => [
        { kind: "team" as const, slug: team.slug },
        ...roles
          .filter((role) => role.orchestratorId === team._id)
          .map((role) => ({ kind: "role" as const, slug: role.slug })),
      ]),
    [orchestrators, roles]
  );
};
