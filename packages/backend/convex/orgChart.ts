import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { DEFAULT_ASK_FIRST } from "./askFirst";
import type { ManagerDraft } from "./businessManagerModel";
import {
  DEPARTMENT_AGENTS_MAX,
  DEPARTMENT_CHARTER_MAX,
  DEPARTMENT_NAME_MAX,
  departmentPreset,
  MANAGER_CHARTER_MAX,
  MANAGER_NAME_MAX,
  managerDraft,
} from "./businessManagerModel";
import { agentMarkValidator } from "./marks/stored";
import { businessManager, checkParent, teamIndex } from "./orgChartModel";
import { roleColorValidator, roleIconValidator } from "./roleLook";
import type { TeamActor } from "./teamAccess";
import { requireTeamWriter, teamReader } from "./teamAccess";
import { fallbackInstructions } from "./teamDraftModel";
import {
  activeOrchestrators,
  activeRoles,
  orchestratorIconValidator,
  requireOwned,
  teamError,
} from "./teamModel";
import { createTeam } from "./teamTemplates";

// The org chart (orgChartModel.ts): the Team page's tree of teams (manager
// → departments → specialists) with a live status per node, and the writes
// that shape it: a business manager the Home lead offered, a department under
// a team, moving a team under another. The manager's own add_department
// tool reaches addDepartmentCore through handoffTools/departments.ts.

/** Busy agent rows read for the live statuses. */
const LIVE_ROWS_MAX = 500;

const liveStatusValidator = v.union(
  v.literal("working"),
  v.literal("idle"),
  v.literal("needs-you")
);
type LiveStatus = "idle" | "needs-you" | "working";

const roleNodeValidator = v.object({
  id: v.id("agentRoles"),
  slug: v.string(),
  name: v.string(),
  purpose: v.string(),
  mark: v.optional(agentMarkValidator),
  icon: v.optional(roleIconValidator),
  color: v.optional(roleColorValidator),
  status: liveStatusValidator,
});

const teamNodeValidator = v.object({
  id: v.id("orchestrators"),
  slug: v.string(),
  name: v.string(),
  charter: v.string(),
  icon: orchestratorIconValidator,
  mark: v.optional(agentMarkValidator),
  isLead: v.boolean(),
  manager: v.boolean(),
  parentId: v.union(v.id("orchestrators"), v.null()),
  departmentIdeas: v.array(v.string()),
  status: liveStatusValidator,
  /** Threads it is working on right now. */
  working: v.number(),
  roles: v.array(roleNodeValidator),
});

/** The busiest of two statuses ("needs you" beats "working" beats idle). */
const busier = (a: LiveStatus | undefined, b: LiveStatus): LiveStatus => {
  if (a === "needs-you" || b === "needs-you") {
    return "needs-you";
  }
  return a === "working" || b === "working" ? "working" : "idle";
};

/** Live status per orchestrator and per role, from the busy agent rows. */
const liveStatuses = async (ctx: QueryCtx, organizationId: string) => {
  const rows = (
    await Promise.all(
      (["working", "needs-you"] as const).map((status) =>
        ctx.db
          .query("threadAgents")
          .withIndex("by_organizationId_and_status", (q) =>
            q.eq("organizationId", organizationId).eq("status", status)
          )
          .take(LIVE_ROWS_MAX)
      )
    )
  ).flat();
  const teams = new Map<Id<"orchestrators">, LiveStatus>();
  const roles = new Map<Id<"agentRoles">, LiveStatus>();
  const threads = new Map<Id<"orchestrators">, Set<Id<"threads">>>();
  for (const row of rows) {
    const status: LiveStatus =
      row.status === "needs-you" ? "needs-you" : "working";
    if (row.kind === "orchestrator" && row.roleId === undefined) {
      teams.set(
        row.orchestratorId,
        busier(teams.get(row.orchestratorId), status)
      );
      const set = threads.get(row.orchestratorId) ?? new Set();
      set.add(row.threadId);
      threads.set(row.orchestratorId, set);
    } else if (row.roleId) {
      roles.set(row.roleId, busier(roles.get(row.roleId), status));
    }
  }
  return { teams, roles, threads };
};

export const get = query({
  args: {},
  returns: v.array(teamNodeValidator),
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const [orchestrators, roles, live] = await Promise.all([
      activeOrchestrators(ctx, actor.organizationId),
      activeRoles(ctx, actor.organizationId),
      liveStatuses(ctx, actor.organizationId),
    ]);
    const ids = new Set(orchestrators.map((row) => row._id));
    return orchestrators.map((row) => ({
      id: row._id,
      slug: row.slug,
      name: row.name,
      charter: row.charter,
      icon: row.icon,
      ...(row.mark ? { mark: row.mark } : {}),
      isLead: row.isLead,
      manager: row.manager === true,
      parentId:
        row.parentOrchestratorId && ids.has(row.parentOrchestratorId)
          ? row.parentOrchestratorId
          : null,
      departmentIdeas: row.departmentIdeas ?? [],
      status: live.teams.get(row._id) ?? "idle",
      working: live.threads.get(row._id)?.size ?? 0,
      roles: roles
        .filter((role) => role.orchestratorId === row._id)
        .map((role) => ({
          id: role._id,
          slug: role.slug,
          name: role.name,
          purpose: role.purpose,
          ...(role.mark ? { mark: role.mark } : {}),
          ...(role.icon ? { icon: role.icon } : {}),
          ...(role.color ? { color: role.color } : {}),
          status: live.roles.get(role._id) ?? "idle",
        })),
    }));
  },
});

// ---- Writes (shared with handoffTools/departments.ts) -----------------------

export interface NewDepartment {
  agents: readonly { name: string; purpose: string }[];
  charter: string;
  name: string;
}

const clip = (text: string, max: number): string => text.trim().slice(0, max);

/** A department's name, charter and agents, clipped and checked. */
export const cleanDepartment = (input: NewDepartment): NewDepartment => {
  const name = clip(input.name, DEPARTMENT_NAME_MAX);
  if (!name) {
    throw teamError("invalid", "Give the department a name.");
  }
  const agents = input.agents
    .map((agent) => ({
      name: clip(agent.name, DEPARTMENT_NAME_MAX),
      purpose: clip(agent.purpose, DEPARTMENT_CHARTER_MAX),
    }))
    .filter((agent) => agent.name.length > 0)
    .slice(0, DEPARTMENT_AGENTS_MAX);
  if (agents.length === 0) {
    throw teamError("invalid", "A department needs at least one agent.");
  }
  return {
    name,
    charter:
      clip(input.charter, DEPARTMENT_CHARTER_MAX) ||
      `Takes care of ${name.toLowerCase()} for the business.`,
    agents,
  };
};

/**
 * A department under `parent`: a team lead and its agents, in one
 * transaction (depth and fan-out checked). The manager's idea with the
 * same name is used up.
 */
export const addDepartmentCore = async (
  ctx: MutationCtx,
  actor: TeamActor,
  parent: Doc<"orchestrators">,
  input: NewDepartment
): Promise<{ id: Id<"orchestrators">; slug: string }> => {
  const department = cleanDepartment(input);
  const created = await createTeam(ctx, actor, {
    name: department.name,
    icon: "rocket",
    charter: department.charter,
    scope: [],
    parentOrchestratorId: parent._id,
    agents: department.agents.map((agent) => ({
      name: agent.name,
      purpose: agent.purpose,
      instructions: fallbackInstructions(agent.name, agent.purpose),
      permission: "edit-code",
      askFirst: [...DEFAULT_ASK_FIRST],
    })),
  });
  const ideas = parent.departmentIdeas ?? [];
  const left = ideas.filter(
    (idea) => idea.toLowerCase() !== department.name.toLowerCase()
  );
  if (left.length !== ideas.length) {
    await ctx.db.patch("orchestrators", parent._id, {
      departmentIdeas: left,
      revision: parent.revision + 1,
      updatedBy: actor.userId,
      updatedAt: Date.now(),
    });
  }
  return created;
};

/** A business manager: one top-level agent with no departments yet. */
export const createManagerCore = async (
  ctx: MutationCtx,
  actor: TeamActor,
  draft: ManagerDraft
): Promise<{ id: Id<"orchestrators">; name: string; slug: string }> => {
  const name = clip(draft.name, MANAGER_NAME_MAX);
  if (!name) {
    throw teamError("invalid", "Give the manager a name.");
  }
  const created = await createTeam(ctx, actor, {
    name,
    icon: "shield",
    charter: clip(draft.charter, MANAGER_CHARTER_MAX),
    scope: [],
    manager: true,
    departmentIdeas: draft.departmentIdeas,
    agents: [],
  });
  return { ...created, name };
};

/** Puts team `child` under `parentId` (null = top level). */
export const setParentCore = async (
  ctx: MutationCtx,
  actor: TeamActor,
  child: Doc<"orchestrators">,
  parentId: Id<"orchestrators"> | null
): Promise<void> => {
  if (parentId) {
    checkParent(
      await teamIndex(ctx, actor.organizationId),
      child._id,
      parentId
    );
  }
  await ctx.db.patch("orchestrators", child._id, {
    parentOrchestratorId: parentId ?? undefined,
    revision: child.revision + 1,
    updatedBy: actor.userId,
    updatedAt: Date.now(),
  });
};

/**
 * "Create <name>" on the Home lead's offer (a show_ui create_manager
 * button): the lead named the manager and the business. One manager per
 * workspace: a second click (or an old offer) returns the one there is.
 */
export const createManager = mutation({
  args: {
    name: v.string(),
    /** What the business is ("your phone shop in Riyadh"). */
    about: v.optional(v.string()),
    /** Departments the lead expects it to need first. */
    departments: v.optional(v.array(v.string())),
  },
  returns: v.object({
    id: v.id("orchestrators"),
    slug: v.string(),
    name: v.string(),
    existing: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const actor = await requireTeamWriter(ctx);
    const current = await businessManager(ctx, actor.organizationId);
    if (current) {
      return {
        id: current._id,
        slug: current.slug,
        name: current.name,
        existing: true,
      };
    }
    const created = await createManagerCore(ctx, actor, managerDraft(args));
    return { ...created, existing: false };
  },
});

export const addDepartment = mutation({
  args: {
    parentId: v.id("orchestrators"),
    /** A preset department ("Website"), or a name for a new one. */
    name: v.string(),
    charter: v.optional(v.string()),
    agents: v.optional(
      v.array(v.object({ name: v.string(), purpose: v.string() }))
    ),
  },
  returns: v.object({ id: v.id("orchestrators"), slug: v.string() }),
  handler: async (ctx, args) => {
    const actor = await requireTeamWriter(ctx);
    const parent = await requireOwned(
      ctx,
      "orchestrators",
      args.parentId,
      actor.organizationId
    );
    const preset = departmentPreset(args.name);
    return await addDepartmentCore(ctx, actor, parent, {
      name: preset?.name ?? args.name,
      charter: args.charter ?? preset?.charter ?? "",
      agents: args.agents ??
        preset?.agents ?? [
          {
            name: `${args.name.trim()} Specialist`,
            purpose: `Does the ${args.name.trim().toLowerCase()} work.`,
          },
          {
            name: `${args.name.trim()} Checker`,
            purpose: "Checks the work before it goes out.",
          },
        ],
    });
  },
});

export const setParent = mutation({
  args: {
    id: v.id("orchestrators"),
    parentId: v.union(v.id("orchestrators"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { id, parentId }) => {
    const actor = await requireTeamWriter(ctx);
    const child = await requireOwned(
      ctx,
      "orchestrators",
      id,
      actor.organizationId
    );
    if (parentId) {
      await requireOwned(ctx, "orchestrators", parentId, actor.organizationId);
    }
    await setParentCore(ctx, actor, child, parentId);
    return null;
  },
});
