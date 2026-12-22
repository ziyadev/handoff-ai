import { z } from "zod";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  archiveRole,
  createRole,
  rulesAssigningRole,
  updateRole,
} from "../agentRoles";
import { resolveContainerSize } from "../containerSizes";
import {
  HARNESS_DEFAULT_MODEL,
  isHarnessModel,
  runLabel,
} from "../harnessModels";
import type { AgentRolePatch } from "../teamModel";
import { activeOrchestrators, activeRoles } from "../teamModel";
import { postEvent } from "../threadCore";
import {
  clearThreadRoleOverride,
  nextRoleRun,
  resolveRoleRun,
  roleRunFor,
  setThreadRoleOverride,
} from "../threadRoleOverrides";
import { handoffError } from "./actor";
import { readTool, writeTool } from "./define";
import {
  resolveOrchestrator,
  resolveRole,
  resolveThread,
  workspaceRepos,
} from "./refs";
import {
  approvalGateEnum,
  expectedRevision,
  harnessEnum,
  orchestratorRef,
  permissionEnum,
  roleRef,
  threadRef,
} from "./schemas";
import type { ChangePreview, ToolScope } from "./types";

// Agent roles: reusable worker templates. `roles_update` edits the workspace
// role (every thread's future runs); `roles_set_thread_override` changes how
// a role runs in one thread only (threadRoleOverrides.ts), which is what
// "use Opus for fixer here" means. The orchestrator's `update_role` maps to
// the override (WP3).

/** No per-session cap unless one is asked for (budgetModel.NO_CAP_USD). */
const DEFAULT_BUDGET_USD = 0;
const INSTRUCTIONS_PREVIEW = 200;

const teamOf = async (ctx: QueryCtx, organizationId: string) =>
  new Map(
    (await activeOrchestrators(ctx, organizationId)).map((doc) => [
      doc._id,
      doc.slug,
    ])
  );

/** Repositories the role may work on: "any" unless some restrict it. */
const reposForRole = (
  repos: readonly Doc<"repositories">[],
  role: Doc<"agentRoles">
) => {
  const restricted = repos.filter((repo) => (repo.allowedRoleIds ?? []).length);
  const allowed = restricted
    .filter((repo) => repo.allowedRoleIds?.includes(role._id))
    .map((repo) => repo.fullName);
  const open = repos
    .filter((repo) => (repo.allowedRoleIds ?? []).length === 0)
    .map((repo) => repo.fullName);
  return [...open, ...allowed].sort();
};

const roleSummary = (
  role: Doc<"agentRoles">,
  team: Map<string, string>,
  repos: readonly Doc<"repositories">[]
) => ({
  slug: role.slug,
  name: role.name,
  team: team.get(role.orchestratorId) ?? null,
  purpose: role.purpose,
  harness: role.harnessId,
  model: role.modelId,
  permission: role.permission,
  approvalGates: role.approvals,
  budgetPerSessionUsd: role.budgetPerSessionUsd,
  containerSize: resolveContainerSize(role.containerSize),
  integrations: role.integrationIds,
  repos: reposForRole(repos, role),
  revision: role.revision,
});

/** The editable fields of a role, for before/after. */
const roleSnapshot = (role: {
  approvals: readonly string[];
  budgetPerSessionUsd: number;
  harnessId: string;
  instructions: string;
  integrationIds: readonly string[];
  modelId: string;
  name: string;
  permission: string;
  purpose: string;
}) => ({
  name: role.name,
  purpose: role.purpose,
  instructions: role.instructions.slice(0, INSTRUCTIONS_PREVIEW),
  harness: role.harnessId,
  model: role.modelId,
  permission: role.permission,
  approvalGates: [...role.approvals],
  integrations: [...role.integrationIds],
  budgetPerSessionUsd: role.budgetPerSessionUsd,
});

const teamActor = (scope: ToolScope) => ({
  organizationId: scope.organizationId,
  userId: scope.userId,
});

// ---- Reads ---------------------------------------------------------------------------

export const rolesList = readTool({
  name: "roles_list",
  area: "roles",
  title: "List agent roles",
  description:
    "Agent roles of the workspace: slug, team, harness/model, permission, approval gates and the repositories each may work on.",
  capability: "member",
  input: z.object({
    orchestrator: orchestratorRef
      .optional()
      .describe("Only this team's roles."),
  }),
  read: async (ctx, scope, input) => {
    const [roles, team, repos] = await Promise.all([
      activeRoles(ctx, scope.organizationId),
      teamOf(ctx, scope.organizationId),
      workspaceRepos(ctx, scope.organizationId),
    ]);
    const only = input.orchestrator
      ? (
          await resolveOrchestrator(
            ctx,
            scope.organizationId,
            input.orchestrator
          )
        )._id
      : undefined;
    return {
      roles: roles
        .filter((role) => only === undefined || role.orchestratorId === only)
        .map((role) => roleSummary(role, team, repos)),
    };
  },
});

export const rolesGet = readTool({
  name: "roles_get",
  area: "roles",
  title: "Get an agent role",
  description:
    "One role in full: instructions, harness/model, permission, gates, budget, integrations, repositories and its revision.",
  capability: "member",
  input: z.object({ role: roleRef }),
  read: async (ctx, scope, input) => {
    const role = await resolveRole(ctx, scope.organizationId, input.role);
    const [team, repos] = await Promise.all([
      teamOf(ctx, scope.organizationId),
      workspaceRepos(ctx, scope.organizationId),
    ]);
    return {
      ...roleSummary(role, team, repos),
      instructions: role.instructions,
    };
  },
});

// ---- Writes --------------------------------------------------------------------------

const createInput = z.object({
  name: z.string().min(1).max(64),
  orchestrator: orchestratorRef
    .optional()
    .describe("Team the role belongs to (default: the lead)."),
  purpose: z.string().max(200).describe("One line: what the role is for."),
  instructions: z.string().max(8000).optional(),
  harness: harnessEnum,
  model: z.string().min(1).describe("Model id the harness can run."),
  permission: permissionEnum.optional().describe("Default edit-code."),
  approvalGates: z.array(approvalGateEnum).optional(),
  integrations: z.array(z.string()).max(20).optional(),
  budgetPerSessionUsd: z.number().min(0).optional(),
});

const createFields = async (
  ctx: QueryCtx,
  scope: ToolScope,
  input: z.output<typeof createInput>
) => {
  const team = await resolveOrchestrator(
    ctx,
    scope.organizationId,
    input.orchestrator ?? "lead"
  );
  return {
    team,
    fields: {
      orchestratorId: team._id,
      name: input.name,
      purpose: input.purpose,
      instructions: input.instructions ?? "",
      harnessId: input.harness,
      modelId: input.model,
      integrationIds: input.integrations ?? [],
      permission: input.permission ?? "edit-code",
      approvals: input.approvalGates ?? [],
      budgetPerSessionUsd: input.budgetPerSessionUsd ?? DEFAULT_BUDGET_USD,
    },
  };
};

export const rolesCreate = writeTool({
  name: "roles_create",
  area: "roles",
  title: "Create an agent role",
  description:
    "Add a worker role to a team: name, purpose, harness and a model that harness can run, permission, gates, budget.",
  capability: "agent:manage",
  backs: ["agentRoles:create"],
  input: createInput,
  preview: async (ctx, scope, input) => {
    const { team, fields } = await createFields(ctx, scope, input);
    if (!isHarnessModel(fields.harnessId, fields.modelId)) {
      throw handoffError(
        "invalid",
        `${input.harness} can't run "${input.model}". Pick one of its models.`
      );
    }
    return {
      target: { kind: "role", ref: input.name, label: input.name },
      summary: `Create role ${input.name} on ${team.name}'s team (${runLabel(fields.harnessId, fields.modelId)})`,
      before: {},
      after: { team: team.slug, ...roleSnapshot(fields) },
    };
  },
  apply: async (ctx, scope, input) => {
    const { fields } = await createFields(ctx, scope, input);
    return await createRole(ctx, teamActor(scope), fields);
  },
});

const updateInput = z.object({
  role: roleRef,
  expectedRevision,
  name: z.string().min(1).max(64).optional(),
  orchestrator: orchestratorRef.optional().describe("Move to this team."),
  purpose: z.string().max(200).optional(),
  instructions: z.string().max(8000).optional(),
  harness: harnessEnum.optional(),
  model: z.string().min(1).optional(),
  permission: permissionEnum.optional(),
  approvalGates: z.array(approvalGateEnum).optional(),
  integrations: z.array(z.string()).max(20).optional(),
  budgetPerSessionUsd: z
    .number()
    .min(0)
    .optional()
    .describe(
      "Enforced: a session that reaches it is paused after that turn. 0 = no cap (the default). Raising it always needs a person."
    ),
});

/** Raising a role's per-session budget needs a person even under Never ask mode. */
const budgetRaised = (preview: ChangePreview): boolean => {
  const { before, after } = preview;
  return (
    typeof after.budgetPerSessionUsd === "number" &&
    typeof before.budgetPerSessionUsd === "number" &&
    after.budgetPerSessionUsd > before.budgetPerSessionUsd
  );
};

/**
 * The role patch an update input means. A new harness without a model keeps
 * the role's model when the harness can run it, else the harness default.
 */
const rolePatchFor = async (
  ctx: QueryCtx,
  scope: ToolScope,
  role: Doc<"agentRoles">,
  input: z.output<typeof updateInput>
): Promise<AgentRolePatch> => {
  const patch: AgentRolePatch = {};
  if (input.orchestrator !== undefined) {
    patch.orchestratorId = (
      await resolveOrchestrator(ctx, scope.organizationId, input.orchestrator)
    )._id;
  }
  if (input.harness !== undefined || input.model !== undefined) {
    const run = resolveRoleRun(role, {
      harnessId: input.harness,
      modelId: input.model,
    });
    if (run.harnessId !== role.harnessId) {
      patch.harnessId = run.harnessId as AgentRolePatch["harnessId"];
    }
    if (run.modelId !== role.modelId) {
      patch.modelId = run.modelId;
    }
  }
  const simple = {
    name: input.name,
    purpose: input.purpose,
    instructions: input.instructions,
    permission: input.permission,
    approvals: input.approvalGates,
    integrationIds: input.integrations,
    budgetPerSessionUsd: input.budgetPerSessionUsd,
  };
  for (const [key, value] of Object.entries(simple)) {
    if (value !== undefined) {
      (patch as Record<string, unknown>)[key] = value;
    }
  }
  return patch;
};

const SNAPSHOT_KEYS: Record<string, string> = {
  harnessId: "harness",
  modelId: "model",
  approvals: "approvalGates",
  integrationIds: "integrations",
  orchestratorId: "team",
};

const diffRole = (role: Doc<"agentRoles">, patch: AgentRolePatch) => {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    const label = SNAPSHOT_KEYS[key] ?? key;
    const old = (role as Record<string, unknown>)[key];
    const clip = (item: unknown) =>
      typeof item === "string" ? item.slice(0, INSTRUCTIONS_PREVIEW) : item;
    before[label] = clip(old);
    after[label] = clip(value);
  }
  return { before, after };
};

export const rolesUpdate = writeTool({
  name: "roles_update",
  area: "roles",
  title: "Edit a workspace agent role",
  description:
    "Change a role for every future run in every thread (harness/model, instructions, gates, budget...). For one thread only, use roles_set_thread_override.",
  capability: "agent:manage",
  backs: ["agentRoles:update"],
  approvalFor: (preview) => (budgetRaised(preview) ? "always-ask" : "approval"),
  input: updateInput,
  idempotent: true,
  preview: async (ctx, scope, input) => {
    const role = await resolveRole(ctx, scope.organizationId, input.role);
    const patch = await rolePatchFor(ctx, scope, role, input);
    const { before, after } = diffRole(role, patch);
    const fields = Object.keys(after);
    return {
      target: { kind: "role", ref: role.slug, label: role.name },
      summary: fields.length
        ? `Change the ${role.slug} role (all threads): ${fields.join(", ")}`
        : `No change to the ${role.slug} role`,
      before,
      after,
      revision: role.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const role = await resolveRole(ctx, scope.organizationId, input.role);
    const patch = await rolePatchFor(ctx, scope, role, input);
    return await updateRole(
      ctx,
      teamActor(scope),
      role,
      input.expectedRevision ?? null,
      patch
    );
  },
});

export const rolesArchive = writeTool({
  name: "roles_archive",
  area: "roles",
  title: "Archive an agent role",
  description:
    "Archive a role: no new work goes to it, and routing rules that start it lose their role. Running sessions keep going.",
  capability: "agent:manage",
  backs: ["agentRoles:archive"],
  destructive: true,
  input: z.object({ role: roleRef }),
  preview: async (ctx, scope, input) => {
    const role = await resolveRole(ctx, scope.organizationId, input.role);
    const rules = await rulesAssigningRole(ctx, role._id);
    const conditions = rules.map((rule) => rule.condition);
    return {
      target: { kind: "role", ref: role.slug, label: role.name },
      summary: rules.length
        ? `Archive the ${role.slug} role; ${rules.length} rule(s) stop starting it`
        : `Archive the ${role.slug} role`,
      before: { archived: false, rulesStartingIt: conditions },
      after: { archived: true, rulesStartingIt: [] },
      revision: role.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const role = await resolveRole(ctx, scope.organizationId, input.role);
    await archiveRole(ctx, teamActor(scope), role);
    return { archived: role.slug };
  },
});

const overrideInput = z.object({
  thread: threadRef,
  role: roleRef,
  harness: harnessEnum.optional(),
  model: z.string().min(1).optional(),
  clear: z
    .boolean()
    .optional()
    .describe("Drop the override: the role's own harness/model again."),
});

const overrideChange = async (
  ctx: QueryCtx,
  scope: ToolScope,
  input: z.output<typeof overrideInput>
) => {
  const thread = await resolveThread(ctx, scope.organizationId, input.thread);
  const role = await resolveRole(ctx, scope.organizationId, input.role);
  const current = await roleRunFor(ctx, thread._id, role);
  if (!(input.clear || input.harness || input.model)) {
    throw handoffError(
      "invalid",
      "Pass a harness and/or model, or clear: true."
    );
  }
  const next = input.clear
    ? { harnessId: role.harnessId, modelId: role.modelId }
    : nextRoleRun(role, current, {
        harnessId: input.harness,
        modelId: input.model,
      });
  return { thread, role, current, next };
};

export const rolesSetThreadOverride = writeTool({
  name: "roles_set_thread_override",
  area: "roles",
  title: "Run a role on another harness/model in one thread",
  description:
    "Make a role's next runs in one thread use another harness and/or model. The workspace role is unchanged; clear: true undoes it.",
  capability: "thread:handoff",
  input: overrideInput,
  idempotent: true,
  preview: async (ctx, scope, input): Promise<ChangePreview> => {
    const { thread, role, current, next } = await overrideChange(
      ctx,
      scope,
      input
    );
    const key = `HND-${thread.number}`;
    return {
      target: {
        kind: "thread_role",
        ref: `${key}/${role.slug}`,
        label: `${role.slug} in ${key}`,
      },
      summary: `Run ${role.slug} on ${runLabel(next.harnessId, next.modelId)} in ${key} only`,
      before: { harness: current.harnessId, model: current.modelId },
      after: { harness: next.harnessId, model: next.modelId },
    };
  },
  apply: async (ctx, scope, input) => {
    const thread = await resolveThread(ctx, scope.organizationId, input.thread);
    const role = await resolveRole(ctx, scope.organizationId, input.role);
    if (input.clear) {
      const cleared = await clearThreadRoleOverride(ctx, thread._id, role._id);
      if (cleared) {
        await postEvent(ctx, thread, {
          actorId: scope.authorKey,
          kind: "status",
          text: `set ${role.slug} back to its role's ${runLabel(role.harnessId, role.modelId)} in this thread`,
        });
      }
      return {
        harness: role.harnessId,
        model: role.modelId,
        overridden: false,
      };
    }
    const run = await setThreadRoleOverride(ctx, {
      thread,
      role,
      harnessId: input.harness,
      modelId: input.model ?? undefined,
      setByKey: scope.authorKey,
    });
    if (run.changed) {
      await postEvent(ctx, thread, {
        actorId: scope.authorKey,
        kind: "status",
        text: `set ${role.slug} to ${runLabel(run.harnessId, run.modelId)} in this thread`,
      });
    }
    return {
      harness: run.harnessId,
      model: run.modelId,
      overridden: run.overridden,
      defaultModel: run.modelId === HARNESS_DEFAULT_MODEL,
    };
  },
});

export const ROLE_TOOLS = [
  rolesList,
  rolesGet,
  rolesCreate,
  rolesUpdate,
  rolesArchive,
  rolesSetThreadOverride,
];
