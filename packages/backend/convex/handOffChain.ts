import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  depthOf,
  handOffTargetIds,
  MAX_HANDOFF_CHAIN,
  MAX_TEAM_DEPTH,
  MAX_THREAD_TEAMS,
  MAX_WORKING_CHILDREN,
  PATH_SEPARATOR,
  teamIndex,
} from "./orgChartModel";
import { threadAgents } from "./threadCore";
import { isLeadAgent, isSpecialistOf } from "./threadModel";

// The hand-off chain of a thread (orgChartModel.ts): who handed which team
// its work, from the thread's lead down. A team's report goes back to the
// one that handed it the work, its cost rolls up the same chain, and a
// recall stops everything below it. Guards for hand_off: no loops, at most
// MAX_HANDOFF_CHAIN orchestrators deep, at most MAX_WORKING_CHILDREN teams
// working for one orchestrator, MAX_THREAD_TEAMS team agents per thread.

type Agent = Doc<"threadAgents">;

/** Statuses of a team that still has work going (or waits on a person). */
const BUSY = new Set<Agent["status"]>(["working", "needs-you"]);

/**
 * The orchestrator agents above `agent`, nearest first, ending with the
 * thread's lead (its own row excluded). Follows `delegatedByKey`; stops at
 * a person, a worker, a missing row or a repeat.
 */
export const chainAbove = (
  agents: readonly Agent[],
  thread: Doc<"threads">,
  agent: Agent | null
): Agent[] => {
  const chain: Agent[] = [];
  if (!agent) {
    return chain;
  }
  const byKey = new Map(agents.map((row) => [row.key, row]));
  const seen = new Set<string>([agent.key]);
  let next = agent.delegatedByKey;
  while (next && !seen.has(next)) {
    const row = byKey.get(next);
    if (row?.kind !== "orchestrator") {
      break;
    }
    chain.push(row);
    seen.add(next);
    next = row.delegatedByKey;
  }
  const lead = agents.find((row) => isLeadAgent(row, thread));
  if (lead && lead.key !== agent.key && !chain.includes(lead)) {
    chain.push(lead);
  }
  return chain;
};

/** Every agent below `key` (its workers, teams, their workers...). */
export const agentsBelow = (agents: readonly Agent[], key: string): Agent[] => {
  const found: Agent[] = [];
  const queue = [key];
  const seen = new Set<string>([key]);
  while (queue.length > 0) {
    const parent = queue.shift() as string;
    for (const row of agents) {
      if (row.delegatedByKey === parent && !seen.has(row.key)) {
        seen.add(row.key);
        found.push(row);
        queue.push(row.key);
      }
    }
  }
  return found;
};

/** An orchestrator agent's spend with everything below it (rolled up). */
export const rolledUpCost = (agents: readonly Agent[], agent: Agent): number =>
  agentsBelow(agents, agent.key).reduce(
    (total, row) => total + row.costUsd,
    agent.costUsd
  );

/** "Shop Manager → Marketing → Posters" for `agent` (top first). */
export const chainPath = (
  agents: readonly Agent[],
  thread: Doc<"threads">,
  agent: Agent
): string =>
  [...chainAbove(agents, thread, agent).reverse(), agent]
    .map((row) => row.name)
    .join(PATH_SEPARATOR);

export interface HandOffGuardInput {
  /** The orchestrator agent handing off (null = the thread's lead). */
  from: Agent | null;
  target: Doc<"orchestrators">;
  thread: Doc<"threads">;
}

/**
 * Why `from` can't hand this thread's work to `target` (null = it can).
 * Plain words: the model reads them and recovers.
 */
export const handOffProblem = async (
  ctx: QueryCtx | MutationCtx,
  { from, target, thread }: HandOffGuardInput
): Promise<string | null> => {
  const agents = await threadAgents(ctx, thread._id);
  const lead = agents.find((row) => isLeadAgent(row, thread)) ?? null;
  const fromAgent = from ?? lead;
  const fromOrchestratorId = from?.orchestratorId ?? thread.leadOrchestratorId;
  if (target._id === fromOrchestratorId) {
    return "You can't hand work to yourself: do it with your own roles, or report back.";
  }
  const chain = chainAbove(agents, thread, fromAgent);
  const loop = chain.find((row) => row.orchestratorId === target._id);
  if (loop || target._id === thread.leadOrchestratorId) {
    return `${target.name} handed this work down to you already: handing it back up makes a loop. Finish your part and report instead.`;
  }
  const teams = await teamIndex(ctx, thread.organizationId);
  const allowed = handOffTargetIds(teams, fromOrchestratorId);
  if (!allowed.has(target._id)) {
    const names = [...allowed]
      .map((id) => teams.get(id)?.slug)
      .filter((slug): slug is string => slug !== undefined);
    return `${target.name} isn't one of your teams.${names.length > 0 ? ` Your teams: ${names.join(", ")}.` : " You have no teams to hand work to: use your own roles."}`;
  }
  // The thread's lead is 1; each hand-off adds one level.
  const depth = (from ? chain.length + 1 : 1) + 1;
  // Bad data (a team nested deeper than the org chart allows) stops here too.
  if (
    depth > MAX_HANDOFF_CHAIN ||
    depthOf(teams, target._id) > MAX_TEAM_DEPTH
  ) {
    return `That goes too deep: work is handed down at most ${MAX_HANDOFF_CHAIN - 1} times on one thread. Do this part with your own roles, or report back.`;
  }
  const existing = agents.find(
    (row) => row.kind === "orchestrator" && row.orchestratorId === target._id
  );
  const fromKey = fromAgent?.key;
  const working = agents.filter(
    (row) =>
      row.kind === "orchestrator" &&
      row.delegatedByKey === fromKey &&
      BUSY.has(row.status) &&
      row.orchestratorId !== target._id
  );
  if (working.length >= MAX_WORKING_CHILDREN) {
    return `${working.length} of your teams are already working on this (at most ${MAX_WORKING_CHILDREN} at once). Wait for one to report first.`;
  }
  const teamAgents = agents.filter(
    (row) => row.kind === "orchestrator" && isSpecialistOf(row, thread)
  );
  if (!existing && teamAgents.length >= MAX_THREAD_TEAMS) {
    return `This thread already has ${teamAgents.length} teams on it (at most ${MAX_THREAD_TEAMS}). Hand more work to the teams already on it.`;
  }
  return null;
};

/** Whether `orchestratorId` is a team under another team (a department). */
export const isNestedTeam = async (
  ctx: QueryCtx | MutationCtx,
  orchestratorId: Id<"orchestrators">
): Promise<boolean> => {
  const row = await ctx.db.get("orchestrators", orchestratorId);
  if (!row?.parentOrchestratorId) {
    return false;
  }
  const parent = await ctx.db.get("orchestrators", row.parentOrchestratorId);
  return parent !== null && parent.archivedAt === undefined;
};
