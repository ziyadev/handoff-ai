import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { useCallback, useEffect } from "react";
import { toast } from "sonner";
import type {
  AgentRolePatch,
  AgentRoleView,
  OrchestratorDetail,
  OrchestratorId,
  OrchestratorPatch,
  OrchestratorView,
  RuleId,
  RuleInput,
  RuleView,
  TeamErrorCode,
} from "#/lib/team-types.ts";
import { useActiveWorkspace, useCan } from "#/lib/workspace.ts";

// The team (orchestrators, agent roles, routing rules) from Convex
// (api.orchestrators.*, api.agentRoles.*). Reads are reactive queries any
// member can run; writes need `agent:manage` (gate controls with
// `useCanManageTeam`). Edits send the `revision` they were made on and fail
// with `conflict` when someone else saved first. See docs/team-data-model.md.

// ---- Queries ---------------------------------------------------------------------

/** Active orchestrators, lead first, each with its `roleCount`. */
export const orchestratorsQuery = convexQuery(api.orchestrators.list, {});
/** Active agent roles of every team. */
export const agentRolesQuery = convexQuery(api.agentRoles.list, {});
/** One orchestrator by URL slug, with its rules (null when missing). */
export const orchestratorBySlugQuery = (slug: string) =>
  convexQuery(api.orchestrators.getBySlug, { slug });

const EMPTY_ORCHESTRATORS: OrchestratorView[] = [];
const EMPTY_ROLES: AgentRoleView[] = [];

/** Workspaces this tab already asked to seed (once per workspace). */
const seededWorkspaces = new Set<string>();

/**
 * Seeds the default team (lead + specialists + roles) the first time a
 * workspace's orchestrator list comes back empty. Any member may do this;
 * the backend makes it a no-op once seeded.
 */
const useEnsureTeam = (isEmpty: boolean) => {
  const { workspace } = useActiveWorkspace();
  const ensureDefaults = useMutation(api.orchestrators.ensureDefaults);
  const workspaceId = workspace?.id ?? null;
  useEffect(() => {
    if (!(isEmpty && workspaceId) || seededWorkspaces.has(workspaceId)) {
      return;
    }
    seededWorkspaces.add(workspaceId);
    ensureDefaults({}).catch(() => {
      seededWorkspaces.delete(workspaceId);
    });
  }, [ensureDefaults, isEmpty, workspaceId]);
};

/** Active orchestrators (lead first). Seeds the defaults on an empty workspace. */
export const useOrchestrators = () => {
  const { data } = useQuery(orchestratorsQuery);
  useEnsureTeam(data !== undefined && data.length === 0);
  return {
    orchestrators: data ?? EMPTY_ORCHESTRATORS,
    /** True until the first result, and while an empty workspace seeds. */
    isPending: data === undefined || data.length === 0,
  };
};

/** Active agent roles of every team. */
export const useAgentRoles = () => {
  const { data, isPending } = useQuery(agentRolesQuery);
  return { roles: data ?? EMPTY_ROLES, isPending };
};

/** One orchestrator with its rules: `undefined` while loading, null if missing. */
export const useOrchestratorBySlug = (slug: string) => {
  const { data, isPending } = useQuery(orchestratorBySlugQuery(slug));
  return { orchestrator: data, isPending };
};

/** Whether the viewer may create, edit and archive orchestrators and roles. */
export const useCanManageTeam = () => useCan("agent:manage");

// ---- Errors -------------------------------------------------------------------------

const TEAM_ERROR_CODES = new Set<string>([
  "conflict",
  "invalid",
  "limit",
  "not_found",
  "rate_limited",
]);

/** `code` of a team `ConvexError`, or null for anything else. */
export const teamErrorCode = (error: unknown): TeamErrorCode | null => {
  if (!(error instanceof ConvexError)) {
    return null;
  }
  const code = (error.data as { code?: unknown } | null)?.code;
  return typeof code === "string" && TEAM_ERROR_CODES.has(code)
    ? (code as TeamErrorCode)
    : null;
};

/** The backend's user-facing message, or `fallback` for anything else. */
export const messageOf = (error: unknown, fallback: string): string => {
  if (!(error instanceof ConvexError)) {
    return fallback;
  }
  if (typeof error.data === "string") {
    return error.data;
  }
  const message = (error.data as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : fallback;
};

/** Someone else saved first (stale `expectedRevision`). */
export const isConflict = (error: unknown) =>
  teamErrorCode(error) === "conflict";

/** Toasts a failed team write with the backend's message. */
export const toastTeamError = (error: unknown, fallback: string) => {
  toast.error(messageOf(error, fallback));
};

// ---- Optimistic helpers ----------------------------------------------------------------

type Store = OptimisticLocalStore;

const setOrchestratorList = (
  store: Store,
  map: (list: OrchestratorView[]) => OrchestratorView[]
) => {
  const list = store.getQuery(api.orchestrators.list, {});
  if (list) {
    store.setQuery(api.orchestrators.list, {}, map(list));
  }
};

const setOrchestratorDetails = (
  store: Store,
  id: OrchestratorId,
  map: (detail: OrchestratorDetail) => OrchestratorDetail | null
) => {
  for (const { args, value } of store.getAllQueries(
    api.orchestrators.getBySlug
  )) {
    if (value && value._id === id) {
      store.setQuery(api.orchestrators.getBySlug, args, map(value));
    }
  }
};

const setRoleList = (
  store: Store,
  map: (list: AgentRoleView[]) => AgentRoleView[]
) => {
  const list = store.getQuery(api.agentRoles.list, {});
  if (list) {
    store.setQuery(api.agentRoles.list, {}, map(list));
  }
};

/** Applies an `orchestrators.update` patch (omit = keep, null = clear). */
const applyOrchestratorPatch = <T extends OrchestratorView>(
  doc: T,
  { onCallUserId, recallPolicy, ...rest }: OrchestratorPatch
): T => {
  const next: T = { ...doc, revision: doc.revision + 1 };
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) {
      (next as Record<string, unknown>)[key] = value;
    }
  }
  if (onCallUserId !== undefined) {
    next.onCallUserId = onCallUserId ?? undefined;
  }
  if (recallPolicy !== undefined) {
    next.recallPolicy = recallPolicy ?? undefined;
  }
  return next;
};

/**
 * Rules after a save, when every input is an existing rule (toggles,
 * reorders, edits). New rules need server ids, so those wait for the server.
 */
const applyRules = (
  current: RuleView[],
  inputs: readonly RuleInput[]
): RuleView[] | null => {
  const byId = new Map(current.map((rule) => [rule._id, rule]));
  const next: RuleView[] = [];
  for (const [position, { id, ...fields }] of inputs.entries()) {
    const rule = id ? byId.get(id) : undefined;
    if (!rule) {
      return null;
    }
    next.push({ ...rule, ...fields, position });
  }
  return next;
};

const shiftRoleCount = (
  list: OrchestratorView[],
  from: OrchestratorId,
  to: OrchestratorId
) =>
  list.map((item) => {
    if (item._id === from) {
      return { ...item, roleCount: Math.max(0, item.roleCount - 1) };
    }
    if (item._id === to) {
      return { ...item, roleCount: item.roleCount + 1 };
    }
    return item;
  });

/** A rule view as an `orchestrators.update({ rules })` input. */
export const ruleInputOf = (rule: RuleView): RuleInput => ({
  id: rule._id,
  source: rule.source,
  condition: rule.condition,
  action: rule.action,
  enabled: rule.enabled,
  assignRoleId: rule.assignRoleId,
  routeToOrchestratorId: rule.routeToOrchestratorId,
  match: rule.match,
});

// ---- Orchestrator mutations ---------------------------------------------------------------

/** `({ name, icon, charter, scope, autonomy, copyRoleIds })` -> `{ id, slug }`. Await, then navigate. */
export const useCreateOrchestrator = () =>
  useMutation(api.orchestrators.create);

/**
 * `({ id, expectedRevision, patch, rules? })` -> `{ revision }`, applied
 * optimistically. Throws `conflict` when the revision is stale.
 */
export const useUpdateOrchestrator = () =>
  useMutation(api.orchestrators.update).withOptimisticUpdate(
    (store, { id, patch, rules }) => {
      setOrchestratorList(store, (list) =>
        list.map((item) =>
          item._id === id ? applyOrchestratorPatch(item, patch) : item
        )
      );
      setOrchestratorDetails(store, id, (detail) => {
        const next = applyOrchestratorPatch(detail, patch);
        const nextRules = rules ? applyRules(detail.rules, rules) : null;
        return nextRules ? { ...next, rules: nextRules } : next;
      });
    }
  );

/** `({ id, status })` -> `{ revision }`: pause or resume, optimistic. */
export const useSetOrchestratorStatus = () =>
  useMutation(api.orchestrators.setStatus).withOptimisticUpdate(
    (store, { id, status }) => {
      const apply = <T extends OrchestratorView>(doc: T): T => ({
        ...doc,
        status,
        revision: doc.revision + 1,
      });
      setOrchestratorList(store, (list) =>
        list.map((item) => (item._id === id ? apply(item) : item))
      );
      setOrchestratorDetails(store, id, apply);
    }
  );

/**
 * `({ id })`: archives a specialist. Optimistically drops it from the list
 * and moves its roles to the lead (as the server does).
 */
export const useArchiveOrchestrator = () =>
  useMutation(api.orchestrators.archive).withOptimisticUpdate(
    (store, { id }) => {
      const list = store.getQuery(api.orchestrators.list, {});
      const lead = list?.find((item) => item.isLead);
      const archived = list?.find((item) => item._id === id);
      if (!(lead && archived) || archived.isLead) {
        return;
      }
      setOrchestratorList(store, (items) =>
        items
          .filter((item) => item._id !== id)
          .map((item) =>
            item._id === lead._id
              ? { ...item, roleCount: item.roleCount + archived.roleCount }
              : item
          )
      );
      setRoleList(store, (roles) =>
        roles.map((role) =>
          role.orchestratorId === id
            ? { ...role, orchestratorId: lead._id }
            : role
        )
      );
      setOrchestratorDetails(store, id, () => null);
    }
  );

/** `({})`: seeds the default team once. `useOrchestrators` calls it for you. */
export const useEnsureDefaults = () =>
  useMutation(api.orchestrators.ensureDefaults);

/**
 * Turns one routing rule on or off (saves the orchestrator's rule list with
 * that change, optimistically). Throws like `useUpdateOrchestrator`.
 */
export const useSetRuleEnabled = () => {
  const update = useUpdateOrchestrator();
  return useCallback(
    (orchestrator: OrchestratorDetail, ruleId: RuleId, enabled: boolean) =>
      update({
        id: orchestrator._id,
        expectedRevision: orchestrator.revision,
        patch: {},
        rules: orchestrator.rules.map((rule) =>
          rule._id === ruleId
            ? { ...ruleInputOf(rule), enabled }
            : ruleInputOf(rule)
        ),
      }),
    [update]
  );
};

// ---- Agent role mutations -------------------------------------------------------------------

/** `(fields)` -> `{ id, slug }`. Await, then navigate to the new role. */
export const useCreateAgentRole = () => useMutation(api.agentRoles.create);

/**
 * `({ id, expectedRevision, patch })` -> `{ revision }`, applied
 * optimistically. Throws `conflict` when the revision is stale.
 */
export const useUpdateAgentRole = () =>
  useMutation(api.agentRoles.update).withOptimisticUpdate(
    (store, { id, patch }) => {
      const before = store
        .getQuery(api.agentRoles.list, {})
        ?.find((role) => role._id === id);
      if (!before) {
        return;
      }
      const fields = Object.fromEntries(
        Object.entries(patch).filter(([, value]) => value !== undefined)
      ) as AgentRolePatch;
      setRoleList(store, (roles) =>
        roles.map((role) =>
          role._id === id
            ? { ...role, ...fields, revision: role.revision + 1 }
            : role
        )
      );
      const moved =
        fields.orchestratorId !== undefined &&
        fields.orchestratorId !== before.orchestratorId;
      if (moved && fields.orchestratorId) {
        const to = fields.orchestratorId;
        setOrchestratorList(store, (list) =>
          shiftRoleCount(list, before.orchestratorId, to)
        );
      }
    }
  );

/** `({ id })`: archives a role, dropping it from the list optimistically. */
export const useArchiveAgentRole = () =>
  useMutation(api.agentRoles.archive).withOptimisticUpdate((store, { id }) => {
    const role = store
      .getQuery(api.agentRoles.list, {})
      ?.find((item) => item._id === id);
    if (!role) {
      return;
    }
    setRoleList(store, (roles) => roles.filter((item) => item._id !== id));
    setOrchestratorList(store, (list) =>
      list.map((item) =>
        item._id === role.orchestratorId
          ? { ...item, roleCount: Math.max(0, item.roleCount - 1) }
          : item
      )
    );
  });
