import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { OrchestratorId } from "#/lib/team-types.ts";

// An orchestrator's "Recent decisions" (api.orchestratorDecisions.recent):
// routing, delegations, hand-offs, reports, approvals, PRs and merges, merged
// newest first on the server.

export type Decision = FunctionReturnType<
  typeof api.orchestratorDecisions.recent
>[number];
export type DecisionKind = Decision["kind"];
export type DecisionOutcome = NonNullable<Decision["outcome"]>;

const DECISION_LIMIT = 20;

export const recentDecisionsQuery = (orchestratorId: OrchestratorId) =>
  convexQuery(api.orchestratorDecisions.recent, {
    orchestratorId,
    limit: DECISION_LIMIT,
  });
