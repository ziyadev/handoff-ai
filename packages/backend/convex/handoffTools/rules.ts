import { z } from "zod";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { updateOrchestrator } from "../orchestrators";
import type { RuleInput } from "../teamModel";
import {
  activeOrchestrators,
  activeRoles,
  orchestratorRules,
} from "../teamModel";
import { handoffError } from "./actor";
import { readTool, writeTool } from "./define";
import { resolveOrchestrator, resolveRole, resolveRule } from "./refs";
import {
  expectedRevision,
  orchestratorRef,
  roleRef,
  ruleActionEnum,
  ruleMatchSchema,
  ruleSourceEnum,
} from "./schemas";
import type { ChangePreview, ToolScope } from "./types";

// Routing rules (per orchestrator, in order): which signals open a thread,
// get ignored, notify or hand off to a specialist. Every write rewrites the
// orchestrator's rule list through `reconcileRules` (orchestrators.ts) and
// bumps its revision, exactly like the Orchestrator page's save.

const ruleRef = z
  .string()
  .min(1)
  .describe('Rule id, or "<orchestrator slug>#<position>" from rules_list.');

const teamActor = (scope: ToolScope) => ({
  organizationId: scope.organizationId,
  userId: scope.userId,
});

const toInput = (rule: Doc<"orchestratorRules">): RuleInput => ({
  id: rule._id,
  source: rule.source,
  condition: rule.condition,
  action: rule.action,
  enabled: rule.enabled,
  assignRoleId: rule.assignRoleId,
  routeToOrchestratorId: rule.routeToOrchestratorId,
  match: rule.match,
});

interface Names {
  orchestrators: Map<string, string>;
  roles: Map<string, string>;
}

const namesOf = async (
  ctx: QueryCtx,
  organizationId: string
): Promise<Names> => {
  const [orchestrators, roles] = await Promise.all([
    activeOrchestrators(ctx, organizationId),
    activeRoles(ctx, organizationId),
  ]);
  return {
    orchestrators: new Map(orchestrators.map((doc) => [doc._id, doc.slug])),
    roles: new Map(roles.map((role) => [role._id, role.slug])),
  };
};

const ruleView = (rule: Omit<RuleInput, "id">, names: Names) => ({
  source: rule.source,
  condition: rule.condition,
  action: rule.action,
  enabled: rule.enabled,
  role: rule.assignRoleId ? (names.roles.get(rule.assignRoleId) ?? null) : null,
  routeTo: rule.routeToOrchestratorId
    ? (names.orchestrators.get(rule.routeToOrchestratorId) ?? null)
    : null,
  match: rule.match ?? null,
});

export const rulesList = readTool({
  name: "rules_list",
  area: "rules",
  title: "List routing rules",
  description:
    "Routing rules in order, per orchestrator: signal source, condition, action, role or specialist, enabled.",
  capability: "member",
  input: z.object({ orchestrator: orchestratorRef.optional() }),
  read: async (ctx, scope, input) => {
    const docs = input.orchestrator
      ? [
          await resolveOrchestrator(
            ctx,
            scope.organizationId,
            input.orchestrator
          ),
        ]
      : await activeOrchestrators(ctx, scope.organizationId);
    const names = await namesOf(ctx, scope.organizationId);
    return {
      orchestrators: await Promise.all(
        docs.map(async (doc) => ({
          orchestrator: doc.slug,
          revision: doc.revision,
          rules: (await orchestratorRules(ctx, doc._id)).map((rule, index) => ({
            ref: `${doc.slug}#${index + 1}`,
            id: rule._id,
            ...ruleView(rule, names),
          })),
        }))
      ),
    };
  },
});

/** Before/after rule lists of an orchestrator, for every rule write. */
const listPreview = async (
  ctx: QueryCtx,
  scope: ToolScope,
  orchestrator: Doc<"orchestrators">,
  next: readonly RuleInput[],
  summary: string
): Promise<ChangePreview> => {
  const names = await namesOf(ctx, scope.organizationId);
  const current = await orchestratorRules(ctx, orchestrator._id);
  const label = (rules: readonly Omit<RuleInput, "id">[]) =>
    rules.map((rule) => {
      const view = ruleView(rule, names);
      const target = view.role ?? view.routeTo;
      const off = view.enabled ? "" : " (off)";
      return `${view.source}: ${view.condition} -> ${view.action}${target ? ` ${target}` : ""}${off}`;
    });
  return {
    target: {
      kind: "orchestrator_rules",
      ref: orchestrator.slug,
      label: `${orchestrator.name} rules`,
    },
    summary,
    before: { rules: label(current) },
    after: { rules: label(next) },
    revision: orchestrator.revision,
  };
};

const ruleFieldsInput = {
  source: ruleSourceEnum.describe('Signal source kind, or "any".'),
  condition: z.string().min(1).max(200).describe("Plain-language condition."),
  action: ruleActionEnum,
  role: roleRef.optional().describe("open-thread: role to start."),
  routeTo: orchestratorRef.optional().describe("hand-off: the specialist."),
  enabled: z.boolean().optional(),
  match: ruleMatchSchema.optional(),
};

const targetIds = async (
  ctx: QueryCtx,
  organizationId: string,
  input: { role?: string | null; routeTo?: string | null }
) => ({
  assignRoleId: input.role
    ? (await resolveRole(ctx, organizationId, input.role))._id
    : undefined,
  routeToOrchestratorId: input.routeTo
    ? (await resolveOrchestrator(ctx, organizationId, input.routeTo))._id
    : undefined,
});

const createInput = z.object({
  orchestrator: orchestratorRef,
  expectedRevision,
  ...ruleFieldsInput,
  position: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("1-based position; default last."),
});

const createChange = async (
  ctx: QueryCtx,
  scope: ToolScope,
  input: z.output<typeof createInput>
) => {
  const orchestrator = await resolveOrchestrator(
    ctx,
    scope.organizationId,
    input.orchestrator
  );
  const current = (await orchestratorRules(ctx, orchestrator._id)).map(toInput);
  const rule: RuleInput = {
    source: input.source,
    condition: input.condition,
    action: input.action,
    enabled: input.enabled ?? true,
    match: input.match,
    ...(await targetIds(ctx, scope.organizationId, input)),
  };
  const at = Math.min(input.position ?? current.length + 1, current.length + 1);
  const next = [...current.slice(0, at - 1), rule, ...current.slice(at - 1)];
  return { orchestrator, next };
};

export const rulesCreate = writeTool({
  name: "rules_create",
  area: "rules",
  title: "Add a routing rule",
  description:
    "Add a routing rule to an orchestrator: when a signal matches, open a thread (with a role), ignore, notify or hand off.",
  capability: "agent:manage",
  backs: ["orchestrators:update"],
  input: createInput,
  preview: async (ctx, scope, input) => {
    const { orchestrator, next } = await createChange(ctx, scope, input);
    return await listPreview(
      ctx,
      scope,
      orchestrator,
      next,
      `Add a rule to ${orchestrator.name}: ${input.condition} -> ${input.action}`
    );
  },
  apply: async (ctx, scope, input) => {
    const { orchestrator, next } = await createChange(ctx, scope, input);
    return await updateOrchestrator(
      ctx,
      teamActor(scope),
      orchestrator,
      input.expectedRevision ?? null,
      {},
      next
    );
  },
});

const updateInput = z.object({
  rule: ruleRef,
  expectedRevision,
  source: ruleFieldsInput.source.optional(),
  condition: ruleFieldsInput.condition.optional(),
  action: ruleActionEnum.optional(),
  role: roleRef.nullable().optional().describe("null clears it."),
  routeTo: orchestratorRef.nullable().optional(),
  enabled: z.boolean().optional(),
  match: ruleMatchSchema.nullable().optional().describe("null clears it."),
});

/** The orchestrator's rule list with one rule replaced by `edit(rule)`. */
const editRule = async (
  ctx: QueryCtx,
  scope: ToolScope,
  ref: string,
  edit: (rule: RuleInput) => Promise<RuleInput | null>
) => {
  const { orchestrator, rule } = await resolveRule(
    ctx,
    scope.organizationId,
    ref
  );
  const rules = await orchestratorRules(ctx, orchestrator._id);
  const next: RuleInput[] = [];
  for (const row of rules) {
    const input = toInput(row);
    // biome-ignore lint/performance/noAwaitInLoops: one rule is edited, the rest pass through.
    const edited = row._id === rule._id ? await edit(input) : input;
    if (edited) {
      next.push(edited);
    }
  }
  return { orchestrator, rule, next };
};

const updateEdit =
  (ctx: QueryCtx, scope: ToolScope, input: z.output<typeof updateInput>) =>
  async (rule: RuleInput): Promise<RuleInput> => {
    const targets = await targetIds(ctx, scope.organizationId, {
      role: input.role,
      routeTo: input.routeTo,
    });
    return {
      ...rule,
      source: input.source ?? rule.source,
      condition: input.condition ?? rule.condition,
      action: input.action ?? rule.action,
      enabled: input.enabled ?? rule.enabled,
      match:
        input.match === undefined ? rule.match : (input.match ?? undefined),
      assignRoleId:
        input.role === undefined ? rule.assignRoleId : targets.assignRoleId,
      routeToOrchestratorId:
        input.routeTo === undefined
          ? rule.routeToOrchestratorId
          : targets.routeToOrchestratorId,
    };
  };

export const rulesUpdate = writeTool({
  name: "rules_update",
  area: "rules",
  title: "Edit a routing rule",
  description:
    "Change a routing rule's source, condition, action, role, specialist, match or enabled state.",
  capability: "agent:manage",
  backs: ["orchestrators:update"],
  idempotent: true,
  input: updateInput,
  preview: async (ctx, scope, input) => {
    const { orchestrator, next } = await editRule(
      ctx,
      scope,
      input.rule,
      updateEdit(ctx, scope, input)
    );
    return await listPreview(
      ctx,
      scope,
      orchestrator,
      next,
      `Edit a rule of ${orchestrator.name}`
    );
  },
  apply: async (ctx, scope, input) => {
    const { orchestrator, next } = await editRule(
      ctx,
      scope,
      input.rule,
      updateEdit(ctx, scope, input)
    );
    return await updateOrchestrator(
      ctx,
      teamActor(scope),
      orchestrator,
      input.expectedRevision ?? null,
      {},
      next
    );
  },
});

const enabledInput = z.object({ rule: ruleRef, enabled: z.boolean() });

export const rulesSetEnabled = writeTool({
  name: "rules_set_enabled",
  area: "rules",
  title: "Turn a routing rule on or off",
  description: "Enable or disable one routing rule (it keeps its place).",
  capability: "agent:manage",
  backs: ["orchestrators:update"],
  idempotent: true,
  input: enabledInput,
  preview: async (ctx, scope, input) => {
    const { orchestrator, rule } = await resolveRule(
      ctx,
      scope.organizationId,
      input.rule
    );
    return {
      target: { kind: "rule", ref: rule._id, label: rule.condition },
      summary: `${input.enabled ? "Enable" : "Disable"} the rule "${rule.condition}" of ${orchestrator.name}`,
      before: { enabled: rule.enabled },
      after: { enabled: input.enabled },
      revision: orchestrator.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const { orchestrator, next } = await editRule(
      ctx,
      scope,
      input.rule,
      (rule) => Promise.resolve({ ...rule, enabled: input.enabled })
    );
    return await updateOrchestrator(
      ctx,
      teamActor(scope),
      orchestrator,
      null,
      {},
      next
    );
  },
});

const reorderInput = z.object({
  orchestrator: orchestratorRef,
  expectedRevision,
  rules: z
    .array(ruleRef)
    .max(50)
    .describe("Every rule of the orchestrator, in the new order."),
});

const reorderChange = async (
  ctx: QueryCtx,
  scope: ToolScope,
  input: z.output<typeof reorderInput>
) => {
  const orchestrator = await resolveOrchestrator(
    ctx,
    scope.organizationId,
    input.orchestrator
  );
  const current = await orchestratorRules(ctx, orchestrator._id);
  const resolved = await Promise.all(
    input.rules.map((ref) => resolveRule(ctx, scope.organizationId, ref))
  );
  const ids = resolved.map(({ rule }) => rule._id);
  const sameSet =
    new Set(ids).size === current.length &&
    ids.length === current.length &&
    current.every((rule) => ids.includes(rule._id));
  if (!sameSet) {
    throw handoffError(
      "invalid",
      `List every rule of ${orchestrator.slug} exactly once (${current.length} rules).`
    );
  }
  const byId = new Map(current.map((rule) => [rule._id, rule]));
  const next = ids.flatMap((id) => {
    const rule = byId.get(id);
    return rule ? [toInput(rule)] : [];
  });
  return { orchestrator, next };
};

export const rulesReorder = writeTool({
  name: "rules_reorder",
  area: "rules",
  title: "Reorder routing rules",
  description:
    "Put an orchestrator's routing rules in a new order (the first matching rule wins). Pass every rule once.",
  capability: "agent:manage",
  backs: ["orchestrators:update"],
  idempotent: true,
  input: reorderInput,
  preview: async (ctx, scope, input) => {
    const { orchestrator, next } = await reorderChange(ctx, scope, input);
    return await listPreview(
      ctx,
      scope,
      orchestrator,
      next,
      `Reorder ${orchestrator.name}'s rules`
    );
  },
  apply: async (ctx, scope, input) => {
    const { orchestrator, next } = await reorderChange(ctx, scope, input);
    return await updateOrchestrator(
      ctx,
      teamActor(scope),
      orchestrator,
      input.expectedRevision ?? null,
      {},
      next
    );
  },
});

export const rulesDelete = writeTool({
  name: "rules_delete",
  area: "rules",
  title: "Delete a routing rule",
  description: "Delete one routing rule of an orchestrator.",
  capability: "agent:manage",
  backs: ["orchestrators:update"],
  destructive: true,
  input: z.object({ rule: ruleRef, expectedRevision }),
  preview: async (ctx, scope, input) => {
    const { orchestrator, next } = await editRule(ctx, scope, input.rule, () =>
      Promise.resolve(null)
    );
    return await listPreview(
      ctx,
      scope,
      orchestrator,
      next,
      `Delete a rule of ${orchestrator.name}`
    );
  },
  apply: async (ctx, scope, input) => {
    const { orchestrator, next } = await editRule(ctx, scope, input.rule, () =>
      Promise.resolve(null)
    );
    return await updateOrchestrator(
      ctx,
      teamActor(scope),
      orchestrator,
      input.expectedRevision ?? null,
      {},
      next
    );
  },
});

export const RULE_TOOLS = [
  rulesList,
  rulesCreate,
  rulesUpdate,
  rulesSetEnabled,
  rulesReorder,
  rulesDelete,
];
