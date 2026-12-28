import { z } from "zod";
import {
  DEPARTMENT_AGENTS_MAX,
  DEPARTMENT_CHARTER_MAX,
  DEPARTMENT_NAME_MAX,
  MANAGER_CHARTER_MAX,
  MANAGER_NAME_MAX,
} from "../businessManagerModel";
import {
  addDepartmentCore,
  cleanDepartment,
  createManagerCore,
  draftManager,
  setParentCore,
} from "../orgChart";
import { newChildProblem, parentProblem, teamIndex } from "../orgChartModel";
import { handoffError } from "./actor";
import { writeTool } from "./define";
import { resolveOrchestrator } from "./refs";
import { orchestratorRef } from "./schemas";
import type { ToolScope } from "./types";

// The org chart's writes as Handoff tools (orgChart.ts): a business manager
// adds a department under itself (its add_department tool comes here), the
// Home chat creates a manager for someone's business, and any team can be
// moved under another. Each one is a single plain-language approval
// ("Add a Website team under Riyadh Shop Manager?").

export const ADD_DEPARTMENT_TOOL = "orchestrators_add_department";

const teamActor = (scope: ToolScope) => ({
  organizationId: scope.organizationId,
  userId: scope.userId,
});

const departmentInput = z.object({
  under: orchestratorRef.describe("The manager (or department) it goes under."),
  name: z.string().min(1).max(DEPARTMENT_NAME_MAX),
  charter: z.string().max(DEPARTMENT_CHARTER_MAX),
  agents: z
    .array(
      z.object({
        name: z.string().min(1).max(DEPARTMENT_NAME_MAX),
        purpose: z.string().min(1).max(DEPARTMENT_CHARTER_MAX),
      })
    )
    .min(1)
    .max(DEPARTMENT_AGENTS_MAX),
  reason: z.string().max(200).optional(),
});

export const orchestratorsAddDepartment = writeTool({
  name: ADD_DEPARTMENT_TOOL,
  area: "orchestrators",
  title: "Add a department",
  description:
    "Add a department (a team lead with its own agents) under a business manager or another team. Always asks the person first.",
  capability: "agent:manage",
  backs: ["orgChart:addDepartment"],
  surfaces: ["orchestrator"],
  approval: "always-ask",
  input: departmentInput,
  preview: async (ctx, scope, input) => {
    const parent = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.under
    );
    const problem = newChildProblem(
      await teamIndex(ctx, scope.organizationId),
      parent._id
    );
    if (problem) {
      throw handoffError("invalid", problem);
    }
    const department = cleanDepartment(input);
    return {
      target: {
        kind: "orchestrator",
        ref: department.name,
        label: department.name,
      },
      summary: `Add a ${department.name} team under ${parent.name}`,
      before: {},
      // approvalPlain.ts reads these: one mini card per agent.
      after: {
        team: department.name,
        charter: department.charter,
        under: parent.name,
        roles: department.agents.map((agent) => ({
          name: agent.name,
          purpose: agent.purpose,
        })),
        ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      },
    };
  },
  apply: async (ctx, scope, input) => {
    const parent = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.under
    );
    const created = await addDepartmentCore(
      ctx,
      teamActor(scope),
      parent,
      input
    );
    return { added: created.slug, under: parent.slug };
  },
});

export const orchestratorsCreateManager = writeTool({
  name: "orchestrators_create_manager",
  area: "orchestrators",
  title: "Create a business manager",
  description:
    "Create one manager agent for someone's business (\"I have a phone shop\"): it adds departments later, each with the person's yes.",
  capability: "agent:manage",
  backs: ["orgChart:createManager"],
  surfaces: ["orchestrator"],
  approval: "always-ask",
  input: z.object({
    description: z
      .string()
      .min(3)
      .max(600)
      .describe("What the person said about their business, in their words."),
    name: z.string().max(MANAGER_NAME_MAX).optional(),
    charter: z.string().max(MANAGER_CHARTER_MAX).optional(),
  }),
  preview: (_ctx, _scope, input) => {
    const draft = draftManager(input.description);
    const name = input.name?.trim() || draft?.name || "Business Manager";
    return Promise.resolve({
      target: { kind: "orchestrator", ref: name, label: name },
      summary: `Create ${name} to run your business`,
      before: {},
      after: {
        manager: name,
        departmentIdeas: draft?.departmentIdeas ?? [],
      },
    });
  },
  apply: async (ctx, scope, input) => {
    const draft = draftManager(input.description);
    const created = await createManagerCore(ctx, teamActor(scope), {
      name: input.name?.trim() || draft?.name || "Business Manager",
      charter:
        input.charter?.trim() ||
        draft?.charter ||
        "Runs the owner's business so they don't have to, through departments it adds when work needs them.",
      departmentIdeas: draft?.departmentIdeas ?? [],
    });
    return { created: created.slug, name: created.name };
  },
});

export const orchestratorsSetParent = writeTool({
  name: "orchestrators_set_parent",
  area: "orchestrators",
  title: "Move a team under another",
  description:
    "Put a team under a manager or department (or back to the top level). No loops, at most three levels.",
  capability: "agent:manage",
  backs: ["orgChart:setParent"],
  input: z.object({
    orchestrator: orchestratorRef,
    under: orchestratorRef
      .nullable()
      .describe("The team it reports to; null = top level."),
  }),
  preview: async (ctx, scope, input) => {
    const child = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    const parent = input.under
      ? await resolveOrchestrator(ctx, scope.organizationId, input.under)
      : null;
    if (parent) {
      const problem = parentProblem(
        await teamIndex(ctx, scope.organizationId),
        child._id,
        parent._id
      );
      if (problem) {
        throw handoffError("invalid", problem);
      }
    }
    return {
      target: { kind: "orchestrator", ref: child.slug, label: child.name },
      summary: parent
        ? `Put ${child.name} under ${parent.name}`
        : `Make ${child.name} a top-level team`,
      before: {
        under: child.parentOrchestratorId
          ? ((await ctx.db.get("orchestrators", child.parentOrchestratorId))
              ?.name ?? null)
          : null,
      },
      after: { under: parent?.name ?? null },
      revision: child.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const child = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    const parent = input.under
      ? await resolveOrchestrator(ctx, scope.organizationId, input.under)
      : null;
    await setParentCore(ctx, teamActor(scope), child, parent?._id ?? null);
    return { moved: child.slug, under: parent?.slug ?? null };
  },
});

export const DEPARTMENT_TOOLS = [
  orchestratorsAddDepartment,
  orchestratorsCreateManager,
  orchestratorsSetParent,
];
