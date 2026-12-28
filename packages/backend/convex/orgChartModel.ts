import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { activeOrchestrators, teamError } from "./teamModel";

// Teams under teams (the business manager): an orchestrator may report to
// another (`parentOrchestratorId`), so one manager runs department leads and
// each lead runs its own specialists. The person talks to the manager; it
// hands work down with hand_off and reports come back up the same way.
//
// Limits, enforced on every write and again at hand-off time:
// - MAX_TEAM_DEPTH levels of teams (manager → department → sub-team).
// - MAX_CHILD_TEAMS teams directly under one team.
// - No cycles: a team is never under itself, directly or not.
// - At run time, a thread's hand-off chain is at most MAX_HANDOFF_CHAIN
//   orchestrators long (the thread's lead counts), a team never takes work
//   from one of its own descendants or from itself (cycle), one
//   orchestrator has at most MAX_WORKING_CHILDREN teams working for it at
//   once, and a thread has at most MAX_THREAD_TEAMS team agents.

/** Levels of teams: manager → department → sub-team. */
export const MAX_TEAM_DEPTH = 3;
/** Teams directly under one team. */
export const MAX_CHILD_TEAMS = 8;
/** Orchestrators in one hand-off chain (the thread's lead counts). */
export const MAX_HANDOFF_CHAIN = MAX_TEAM_DEPTH + 1;
/** Teams working for one orchestrator at once (fan-out). */
export const MAX_WORKING_CHILDREN = 6;
/** Team (orchestrator) agents on one thread. */
export const MAX_THREAD_TEAMS = 16;
/** Department ideas kept on a manager. */
export const MAX_DEPARTMENT_IDEAS = 8;

type TeamRow = Pick<
  Doc<"orchestrators">,
  "_id" | "archivedAt" | "isLead" | "parentOrchestratorId"
>;

/** Active teams of the workspace by id. */
export const teamIndex = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<Map<Id<"orchestrators">, Doc<"orchestrators">>> =>
  new Map(
    (await activeOrchestrators(ctx, organizationId)).map((row) => [
      row._id,
      row,
    ])
  );

/**
 * The chain above `id`, nearest first (its parent, grandparent...). Stops at
 * an archived or missing parent, and at a repeat (a cycle in bad data).
 */
export const ancestorIds = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  id: Id<"orchestrators">
): Id<"orchestrators">[] => {
  const chain: Id<"orchestrators">[] = [];
  const seen = new Set<Id<"orchestrators">>([id]);
  let parent = teams.get(id)?.parentOrchestratorId;
  while (parent && !seen.has(parent)) {
    const row = teams.get(parent);
    if (!row) {
      break;
    }
    chain.push(parent);
    seen.add(parent);
    parent = row.parentOrchestratorId;
  }
  return chain;
};

/** 1 for a top-level team, 2 for a department, 3 for a sub-team. */
export const depthOf = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  id: Id<"orchestrators">
): number => ancestorIds(teams, id).length + 1;

/** Active teams directly under `id`. */
export const childIds = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  id: Id<"orchestrators">
): Id<"orchestrators">[] =>
  [...teams.values()]
    .filter((row) => row.parentOrchestratorId === id)
    .map((row) => row._id);

/** Every active team below `id` (children, grandchildren...). */
export const descendantIds = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  id: Id<"orchestrators">
): Set<Id<"orchestrators">> => {
  const found = new Set<Id<"orchestrators">>();
  const queue = [id];
  while (queue.length > 0) {
    const next = queue.shift() as Id<"orchestrators">;
    for (const child of childIds(teams, next)) {
      if (!(found.has(child) || child === id)) {
        found.add(child);
        queue.push(child);
      }
    }
  }
  return found;
};

/** Levels from `id` down to its deepest team (1 = no teams under it). */
export const heightOf = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  id: Id<"orchestrators">,
  seen: Set<Id<"orchestrators">> = new Set()
): number => {
  seen.add(id);
  let deepest = 0;
  for (const child of childIds(teams, id)) {
    if (!seen.has(child)) {
      deepest = Math.max(deepest, heightOf(teams, child, seen));
    }
  }
  return deepest + 1;
};

/**
 * Why `childId` can't go under `parentId` (null = it can): the lead is
 * never under anyone, a team is never under itself or one of its own
 * teams, the tree stays MAX_TEAM_DEPTH deep and a team has at most
 * MAX_CHILD_TEAMS teams under it.
 */
export const parentProblem = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  childId: Id<"orchestrators">,
  parentId: Id<"orchestrators">
): string | null => {
  const child = teams.get(childId);
  const parent = teams.get(parentId);
  if (!(child && parent)) {
    return "That team isn't in this workspace.";
  }
  if (child.isLead) {
    return "Handoff (the lead) can't be put under another team.";
  }
  if (childId === parentId) {
    return "A team can't report to itself.";
  }
  if (descendantIds(teams, childId).has(parentId)) {
    return "That would make a loop: the new manager already reports to this team.";
  }
  const depth = depthOf(teams, parentId) + heightOf(teams, childId);
  if (depth > MAX_TEAM_DEPTH) {
    return `Teams go at most ${MAX_TEAM_DEPTH} levels deep (manager, department, sub-team).`;
  }
  const siblings = childIds(teams, parentId).filter((id) => id !== childId);
  if (siblings.length >= MAX_CHILD_TEAMS) {
    return `A team can have at most ${MAX_CHILD_TEAMS} teams under it.`;
  }
  return null;
};

/** Throws the readable `parentProblem`. */
export const checkParent = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  childId: Id<"orchestrators">,
  parentId: Id<"orchestrators">
): void => {
  const problem = parentProblem(teams, childId, parentId);
  if (problem) {
    throw teamError("invalid", problem);
  }
};

/** Whether a new team may be created under `parentId` (else why not). */
export const newChildProblem = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  parentId: Id<"orchestrators">
): string | null => {
  const parent = teams.get(parentId);
  if (!parent) {
    return "That team isn't in this workspace.";
  }
  if (depthOf(teams, parentId) >= MAX_TEAM_DEPTH) {
    return `Teams go at most ${MAX_TEAM_DEPTH} levels deep (manager, department, sub-team).`;
  }
  if (childIds(teams, parentId).length >= MAX_CHILD_TEAMS) {
    return `A team can have at most ${MAX_CHILD_TEAMS} teams under it.`;
  }
  return null;
};

/**
 * The teams an orchestrator hands work to: its own teams; the workspace
 * lead also reaches every top-level team (nobody else's departments).
 */
export const handOffTargetIds = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>,
  selfId: Id<"orchestrators">
): Set<Id<"orchestrators">> => {
  const own = new Set(childIds(teams, selfId));
  const self = teams.get(selfId);
  if (self?.isLead) {
    for (const row of teams.values()) {
      if (!(row.isLead || row.parentOrchestratorId) && row._id !== selfId) {
        own.add(row._id);
      }
    }
  }
  return own;
};

/**
 * Teams that sit under another team: the lead's roster leaves them out
 * (it reaches them through their manager), and their roles aren't the
 * lead's to delegate to.
 */
export const nestedTeamIds = (
  teams: ReadonlyMap<Id<"orchestrators">, TeamRow>
): Set<Id<"orchestrators">> =>
  new Set(
    [...teams.values()]
      .filter(
        (row) =>
          row.parentOrchestratorId !== undefined &&
          teams.has(row.parentOrchestratorId)
      )
      .map((row) => row._id)
  );

/** Plain path names, top first: "Shop Manager → Marketing → Posters". */
export const PATH_SEPARATOR = " → ";

/**
 * The workspace's business manager (the top one when there are several):
 * new Home chats talk to it (chats.create).
 */
export const businessManager = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<Doc<"orchestrators"> | null> =>
  (await activeOrchestrators(ctx, organizationId)).find(
    (row) => row.manager === true && row.parentOrchestratorId === undefined
  ) ?? null;
