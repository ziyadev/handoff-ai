import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { OrchestratorId } from "#/lib/team-types.ts";

// The threads a specialist orchestrator joined
// (api.orchestratorThreads.threadIds), for its page's Board and List. The lead
// is on every thread, so its page shows the whole workspace and never asks.

export const orchestratorThreadIdsQuery = (orchestratorId: OrchestratorId) =>
  convexQuery(api.orchestratorThreads.threadIds, { orchestratorId });

/** The specialist's thread ids as a set; undefined while loading. */
export const useOrchestratorThreadIds = (
  orchestratorId: OrchestratorId,
  enabled: boolean
): ReadonlySet<string> | undefined => {
  const { data } = useQuery({
    ...orchestratorThreadIdsQuery(orchestratorId),
    enabled,
  });
  return useMemo(() => (data ? new Set<string>(data) : undefined), [data]);
};
