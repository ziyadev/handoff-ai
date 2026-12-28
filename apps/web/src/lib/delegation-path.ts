import type { AgentParticipant } from "#/lib/thread-types.ts";

// Who handed work to whom on a thread, as breadcrumbs: "Riyadh Shop Manager
// → Marketing → Posters → Poster Designer". A team's parent is whoever
// handed it the work (else the thread's lead); a worker's is the team it
// works for. Pure, so the agents panel and tests share it.

/** Trails longer than this are cut from the top (the deepest part shows). */
const MAX_TRAIL = 5;

const parentOf = (
  agent: AgentParticipant,
  byId: ReadonlyMap<string, AgentParticipant>,
  lead: AgentParticipant | undefined
): AgentParticipant | undefined => {
  const delegator = agent.delegatedById
    ? byId.get(agent.delegatedById)
    : undefined;
  if (delegator) {
    return delegator;
  }
  if (agent.kind === "worker") {
    return byId.get(agent.orchestratorId) ?? lead;
  }
  return agent === lead ? undefined : lead;
};

/** `agent` and everyone above it, top first (the thread's lead leads). */
export const delegationPath = (
  agents: readonly AgentParticipant[],
  agent: AgentParticipant
): AgentParticipant[] => {
  const byId = new Map(agents.map((item) => [item.id, item]));
  const lead =
    agents.find((item) => item.kind === "orchestrator" && item.leadsThread) ??
    agents.find((item) => item.kind === "orchestrator" && item.isLead);
  const path: AgentParticipant[] = [];
  const seen = new Set<string>();
  let current: AgentParticipant | undefined = agent;
  while (current && !seen.has(current.id)) {
    path.unshift(current);
    seen.add(current.id);
    current = parentOf(current, byId, lead);
  }
  return path.slice(-MAX_TRAIL);
};

/**
 * The thread's deepest live trails: one per agent nobody works under, at
 * least three levels deep (a manager, a team, someone under it), busiest
 * first. Empty on a flat thread.
 */
export const deepTrails = (
  agents: readonly AgentParticipant[],
  max = 3
): AgentParticipant[][] => {
  const paths = agents.map((agent) => delegationPath(agents, agent));
  const inner = new Set(
    paths.flatMap((path) => path.slice(0, -1).map((item) => item.id))
  );
  const rank = (path: AgentParticipant[]) => {
    const last = path.at(-1);
    if (last?.status === "needs-you") {
      return 0;
    }
    return last?.status === "working" ? 1 : 2;
  };
  return paths
    .filter((path) => path.length >= 3 && !inner.has(path.at(-1)?.id ?? ""))
    .sort((a, b) => rank(a) - rank(b) || b.length - a.length)
    .slice(0, max);
};
