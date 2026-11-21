import { z } from "zod";
import type { Doc } from "../_generated/dataModel";
import { getIntegrationProvider } from "../integrationProviders";
import { HANDOFF_GRANT_ID } from "../mcpGrants";
import {
  archiveOrchestrator,
  createOrchestrator,
  inboundRules,
  setOrchestratorStatus,
  updateOrchestrator,
} from "../orchestrators";
import type { OrchestratorPatch } from "../teamModel";
import {
  activeOrchestrators,
  orchestratorRules,
  teamRoles,
} from "../teamModel";
import type { PermissionMode } from "../threadModel";
import {
  orchestratorDefaultMode,
  PERMISSION_MODES,
  permissionModeRank,
} from "../threadPermissions";
import { handoffError } from "./actor";
import { readTool, writeTool } from "./define";
import { resolveOrchestrator, resolveRoles } from "./refs";
import {
  expectedRevision,
  iconEnum,
  orchestratorRef,
  orchestratorStatusEnum,
  permissionModeEnum,
  roleRef,
} from "./schemas";
import type { ApprovalPolicy, ChangePreview, ToolScope } from "./types";

// Orchestrators (the lead and specialists): charter, default permission
// mode, model, budgets, escalations, MCP grants. Raising the default mode or
// a budget, and any grant change, always needs a person (always-ask).

const isMode = (value: unknown): value is PermissionMode =>
  typeof value === "string" &&
  (PERMISSION_MODES as readonly string[]).includes(value);
const CHARTER_PREVIEW = 200;

const teamActor = (scope: ToolScope) => ({
  organizationId: scope.organizationId,
  userId: scope.userId,
});

const grantsLabel = (doc: Doc<"orchestrators">): string | string[] => {
  if (doc.mcpGrants !== undefined) {
    return doc.mcpGrants.map((grant) =>
      grant.mode === "custom"
        ? `${grant.integrationId}: ${(grant.tools ?? []).join(", ")}`
        : `${grant.integrationId}: ${grant.mode}`
    );
  }
  return doc.isLead ? "default (read on every workspace MCP)" : "none";
};

const orchestratorSummary = (doc: Doc<"orchestrators">, roleCount: number) => ({
  slug: doc.slug,
  name: doc.name,
  isLead: doc.isLead,
  status: doc.status,
  // Lead only: threads follow the lead's mode unless they override it.
  defaultPermissionMode: doc.isLead ? orchestratorDefaultMode(doc) : null,
  model: doc.modelId,
  charter: doc.charter.slice(0, CHARTER_PREVIEW),
  scope: doc.scope,
  perThreadCapUsd: doc.perThreadCapUsd,
  monthlyCapUsd: doc.monthlyCapUsd,
  acceptsHandoffs: doc.acceptsHandoffs,
  roleCount,
  revision: doc.revision,
});

export const orchestratorsList = readTool({
  name: "orchestrators_list",
  area: "orchestrators",
  title: "List orchestrators",
  description:
    "The lead and specialist orchestrators: status, default permission mode, model, budgets, whether they take hand-offs.",
  capability: "member",
  input: z.object({}),
  read: async (ctx, scope) => {
    const docs = await activeOrchestrators(ctx, scope.organizationId);
    return {
      orchestrators: await Promise.all(
        docs.map(async (doc) =>
          orchestratorSummary(doc, (await teamRoles(ctx, doc._id)).length)
        )
      ),
    };
  },
});

export const orchestratorsGet = readTool({
  name: "orchestrators_get",
  area: "orchestrators",
  title: "Get an orchestrator",
  description:
    "One orchestrator in full: charter, default permission mode, model, budgets (with its latest month's spend), escalations, MCP grants, its roles and routing rules.",
  capability: "member",
  input: z.object({ orchestrator: orchestratorRef }),
  read: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    const [roles, rules, spend] = await Promise.all([
      teamRoles(ctx, doc._id),
      orchestratorRules(ctx, doc._id),
      ctx.db
        .query("orchestratorSpend")
        .withIndex("by_orchestratorId_and_month", (q) =>
          q.eq("orchestratorId", doc._id)
        )
        .order("desc")
        .first(),
    ]);
    return {
      ...orchestratorSummary(doc, roles.length),
      charter: doc.charter,
      // The newest month with spend (UTC `YYYY-MM`); the cap applies per month.
      monthSpend: spend
        ? { month: spend.month, spentUsd: spend.spentUsd }
        : null,
      warnAtPercent: doc.warnAtPercent,
      escalateTo: doc.escalateTo,
      escalations: doc.escalations
        .filter((item) => item.enabled)
        .map((item) => item.title),
      recallPolicy: doc.recallPolicy ?? null,
      mcpGrants: grantsLabel(doc),
      roles: roles.map((role) => role.slug),
      rules: rules.map((rule, index) => ({
        ref: `${doc.slug}#${index + 1}`,
        id: rule._id,
        source: rule.source,
        condition: rule.condition,
        action: rule.action,
        enabled: rule.enabled,
      })),
    };
  },
});

const updateInput = z.object({
  orchestrator: orchestratorRef,
  expectedRevision,
  name: z.string().min(1).max(64).optional(),
  charter: z.string().max(8000).optional(),
  scope: z.array(z.string()).max(20).optional(),
  defaultPermissionMode: permissionModeEnum
    .optional()
    .describe(
      "Lead only: the permission mode every thread follows unless it overrides it."
    ),
  model: z.string().min(1).optional().describe("OpenRouter model id."),
  perThreadCapUsd: z.number().min(0).optional(),
  monthlyCapUsd: z
    .number()
    .min(0)
    .optional()
    .describe(
      "Enforced: at the cap its new delegations and worker turns stop until next month. 0 = no cap."
    ),
  warnAtPercent: z
    .number()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "Budget warning notice at this % of the thread / hand-off and monthly caps."
    ),
  escalateTo: z
    .enum(["lead", "on-call"])
    .optional()
    .describe(
      "Specialists: whose on-call gets its approvals and budget notices first."
    ),
  acceptsHandoffs: z.boolean().optional(),
});

const PATCH_KEYS: Record<string, keyof OrchestratorPatch> = {
  name: "name",
  charter: "charter",
  scope: "scope",
  defaultPermissionMode: "defaultPermissionMode",
  model: "modelId",
  perThreadCapUsd: "perThreadCapUsd",
  monthlyCapUsd: "monthlyCapUsd",
  warnAtPercent: "warnAtPercent",
  escalateTo: "escalateTo",
  acceptsHandoffs: "acceptsHandoffs",
};

const orchestratorPatchFor = (input: z.output<typeof updateInput>) => {
  const patch: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(PATCH_KEYS)) {
    const value = (input as Record<string, unknown>)[key];
    if (value !== undefined) {
      patch[field] = value;
    }
  }
  return patch as OrchestratorPatch;
};

const clip = (value: unknown) =>
  typeof value === "string" ? value.slice(0, CHARTER_PREVIEW) : value;

/** Raising the default mode or a budget needs a person even under Bypass permissions. */
const escalates = (preview: ChangePreview): ApprovalPolicy => {
  const { before, after } = preview;
  const modeUp =
    isMode(after.defaultPermissionMode) &&
    (!isMode(before.defaultPermissionMode) ||
      permissionModeRank(after.defaultPermissionMode) >
        permissionModeRank(before.defaultPermissionMode));
  const budgetUp = (["perThreadCapUsd", "monthlyCapUsd"] as const).some(
    (key) =>
      typeof after[key] === "number" &&
      (after[key] as number) > (before[key] as number)
  );
  return modeUp || budgetUp ? "always-ask" : "approval";
};

export const orchestratorsUpdate = writeTool({
  name: "orchestrators_update",
  area: "orchestrators",
  title: "Edit an orchestrator",
  description:
    "Change an orchestrator's charter, scope, default permission mode, model, budgets, escalation or hand-off setting. Raising the default permission mode or a budget always needs a person.",
  capability: "agent:manage",
  backs: ["orchestrators:update"],
  approvalFor: escalates,
  idempotent: true,
  input: updateInput,
  preview: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    const patch = orchestratorPatchFor(input);
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(PATCH_KEYS)) {
      if (patch[field] !== undefined) {
        // Legacy rows hold `autonomy`: compare against the mode it stands for.
        before[key] =
          field === "defaultPermissionMode"
            ? orchestratorDefaultMode(doc)
            : clip((doc as Record<string, unknown>)[field]);
        after[key] = clip(patch[field]);
      }
    }
    if (Object.keys(after).length === 0) {
      throw handoffError("invalid", "Pass at least one field to change.");
    }
    return {
      target: { kind: "orchestrator", ref: doc.slug, label: doc.name },
      summary: `Change ${doc.name}: ${Object.keys(after).join(", ")}`,
      before,
      after,
      revision: doc.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    return await updateOrchestrator(
      ctx,
      teamActor(scope),
      doc,
      input.expectedRevision ?? null,
      orchestratorPatchFor(input)
    );
  },
});

const grantsInput = z.object({
  orchestrator: orchestratorRef,
  expectedRevision,
  grants: z
    .array(
      z.object({
        mcp: z
          .string()
          .min(1)
          .describe(
            'Provider id, e.g. "github"; "handoff" = the Handoff workspace tools.'
          ),
        mode: z
          .enum(["read", "write", "custom", "off"])
          .describe('"off" only for "handoff" (drop an MCP to turn it off).'),
        tools: z.array(z.string()).max(200).optional().describe("custom only."),
      })
    )
    .max(20)
    .nullable()
    .describe("The full grant list; null = back to the default."),
});

export const orchestratorsSetGrants = writeTool({
  name: "orchestrators_set_grants",
  area: "orchestrators",
  title: "Set an orchestrator's MCP grants",
  description:
    "Replace which workspace MCPs an orchestrator may call and how far (read, write, custom tools). A privilege change: always asks.",
  capability: "agent:manage",
  backs: ["orchestrators:update"],
  approval: "always-ask",
  idempotent: true,
  input: grantsInput,
  preview: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    for (const grant of input.grants ?? []) {
      if (
        grant.mcp !== HANDOFF_GRANT_ID &&
        !getIntegrationProvider(grant.mcp)
      ) {
        throw handoffError("invalid", `Unknown MCP "${grant.mcp}".`);
      }
    }
    const next =
      input.grants === null
        ? grantsLabel({ ...doc, mcpGrants: undefined })
        : input.grants.map((grant) =>
            grant.mode === "custom"
              ? `${grant.mcp}: ${(grant.tools ?? []).join(", ")}`
              : `${grant.mcp}: ${grant.mode}`
          );
    return {
      target: { kind: "orchestrator", ref: doc.slug, label: doc.name },
      summary: `Set ${doc.name}'s MCP grants`,
      before: { mcpGrants: grantsLabel(doc) },
      after: { mcpGrants: next },
      revision: doc.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    return await updateOrchestrator(
      ctx,
      teamActor(scope),
      doc,
      input.expectedRevision ?? null,
      {
        mcpGrants:
          input.grants === null
            ? null
            : input.grants.map((grant) => ({
                integrationId: grant.mcp,
                connectionScope: "workspace" as const,
                mode: grant.mode,
                tools: grant.tools,
              })),
      }
    );
  },
});

export const orchestratorsSetStatus = writeTool({
  name: "orchestrators_set_status",
  area: "orchestrators",
  title: "Pause or resume an orchestrator",
  description: "Pause an orchestrator (it takes no new turns) or resume it.",
  capability: "agent:manage",
  backs: ["orchestrators:setStatus"],
  idempotent: true,
  input: z.object({
    orchestrator: orchestratorRef,
    status: orchestratorStatusEnum,
  }),
  preview: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    return {
      target: { kind: "orchestrator", ref: doc.slug, label: doc.name },
      summary: `${input.status === "paused" ? "Pause" : "Resume"} ${doc.name}`,
      before: { status: doc.status },
      after: { status: input.status },
      revision: doc.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    return await setOrchestratorStatus(
      ctx,
      teamActor(scope),
      doc,
      input.status
    );
  },
});

const createInput = z.object({
  name: z.string().min(1).max(64),
  icon: iconEnum.exclude(["logo"]).optional().describe("Default shield."),
  charter: z.string().max(8000),
  scope: z.array(z.string()).max(20).optional(),
  copyRoles: z
    .array(roleRef)
    .max(50)
    .optional()
    .describe("Roles copied onto its team."),
});

export const orchestratorsCreate = writeTool({
  name: "orchestrators_create",
  area: "orchestrators",
  title: "Create a specialist orchestrator",
  description:
    "Add a specialist orchestrator the lead can hand work to, optionally copying existing roles onto its team.",
  capability: "agent:manage",
  backs: ["orchestrators:create"],
  input: createInput,
  preview: async (ctx, scope, input) => {
    const roles = await resolveRoles(
      ctx,
      scope.organizationId,
      input.copyRoles ?? []
    );
    return {
      target: { kind: "orchestrator", ref: input.name, label: input.name },
      summary: `Create specialist ${input.name}`,
      before: {},
      after: {
        name: input.name,
        charter: clip(input.charter),
        copyRoles: roles.map((role) => role.slug),
      },
    };
  },
  apply: async (ctx, scope, input) => {
    const roles = await resolveRoles(
      ctx,
      scope.organizationId,
      input.copyRoles ?? []
    );
    return await createOrchestrator(ctx, teamActor(scope), {
      name: input.name,
      icon: input.icon ?? "shield",
      charter: input.charter,
      scope: input.scope ?? [],
      copyRoleIds: roles.map((role) => role._id),
    });
  },
});

export const orchestratorsArchive = writeTool({
  name: "orchestrators_archive",
  area: "orchestrators",
  title: "Archive a specialist orchestrator",
  description:
    "Archive a specialist: its roles move to the lead's team and rules handing off to it are deleted. The lead can't be archived.",
  capability: "agent:manage",
  backs: ["orchestrators:archive"],
  destructive: true,
  input: z.object({ orchestrator: orchestratorRef }),
  preview: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    if (doc.isLead) {
      throw handoffError("invalid", "The lead orchestrator can't be archived.");
    }
    const [roles, inbound, own] = await Promise.all([
      teamRoles(ctx, doc._id),
      inboundRules(ctx, doc._id),
      orchestratorRules(ctx, doc._id),
    ]);
    return {
      target: { kind: "orchestrator", ref: doc.slug, label: doc.name },
      summary: `Archive ${doc.name}: ${roles.length} role(s) move to the lead, ${inbound.length + own.length} rule(s) deleted`,
      before: {
        archived: false,
        roles: roles.map((role) => role.slug),
        rulesDeleted: [...inbound, ...own].map((rule) => rule.condition),
      },
      after: { archived: true, roles: [], rulesDeleted: [] },
      revision: doc.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const doc = await resolveOrchestrator(
      ctx,
      scope.organizationId,
      input.orchestrator
    );
    await archiveOrchestrator(ctx, teamActor(scope), doc);
    return { archived: doc.slug };
  },
});

export const ORCHESTRATOR_TOOLS = [
  orchestratorsList,
  orchestratorsGet,
  orchestratorsUpdate,
  orchestratorsSetGrants,
  orchestratorsSetStatus,
  orchestratorsCreate,
  orchestratorsArchive,
];
