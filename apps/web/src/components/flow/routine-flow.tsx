import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { PlanFlowCard } from "#/components/flow/plan-flow.tsx";

// The planned flow on a routine's page (what starts it → its team → helpers)
// and on a team's page (the team → its helpers and the teams it hands to),
// both read from their real definitions.

export const RoutineFlowCard = ({
  routineId,
}: {
  routineId: Id<"routines">;
}) => {
  const { data } = useQuery(convexQuery(api.flowMap.forRoutine, { routineId }));
  return (
    <PlanFlowCard
      description="Who gets the work each time it runs, and what they can use."
      graph={data}
      title="How it works"
    />
  );
};

export const TeamFlowCard = ({
  orchestratorId,
}: {
  orchestratorId: Id<"orchestrators">;
}) => {
  const { data } = useQuery(
    convexQuery(api.flowMap.forTeam, { orchestratorId })
  );
  return (
    <PlanFlowCard
      description="How a task moves through this team, and what each helper can use."
      graph={data}
      title="How it works"
    />
  );
};
