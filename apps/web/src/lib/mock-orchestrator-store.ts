import { useSyncExternalStore } from "react";
import type { AgentRole } from "#/lib/mock-agent-roles.ts";
import { agentRoles } from "#/lib/mock-agent-roles.ts";
import type { Orchestrator } from "#/lib/mock-orchestrators.ts";
import { LEAD_ID, orchestrators } from "#/lib/mock-orchestrators.ts";

// MOCK: one module-level store for orchestrators and the agent roles on their
// teams, shared by /orchestrators, the detail page and /agents, so a
// specialist created in one place shows up everywhere. Nothing persists: a
// reload starts from the mock data again. Swap for Convex queries later.

interface OrchestratorStoreState {
  orchestrators: Orchestrator[];
  roles: AgentRole[];
}

const initialState: OrchestratorStoreState = {
  orchestrators,
  roles: agentRoles,
};

let state = initialState;
const listeners = new Set<() => void>();

const setState = (next: OrchestratorStoreState) => {
  state = next;
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};

const getOrchestrators = () => state.orchestrators;
const getServerOrchestrators = () => initialState.orchestrators;
const getRoles = () => state.roles;
const getServerRoles = () => initialState.roles;

export const useOrchestrators = (): Orchestrator[] =>
  useSyncExternalStore(subscribe, getOrchestrators, getServerOrchestrators);

export const useAgentRoles = (): AgentRole[] =>
  useSyncExternalStore(subscribe, getRoles, getServerRoles);

export const useOrchestratorBySlug = (slug: string): Orchestrator | undefined =>
  useOrchestrators().find((orchestrator) => orchestrator.slug === slug);

export const useOrchestratorById = (id: string): Orchestrator | undefined =>
  useOrchestrators().find((orchestrator) => orchestrator.id === id);

const NON_SLUG = /[^a-z0-9]+/gu;
const EDGE_DASHES = /^-|-$/gu;

/** A URL-safe slug for `name` that no orchestrator uses yet. */
export const uniqueOrchestratorSlug = (name: string): string => {
  const base =
    name.trim().toLowerCase().replace(NON_SLUG, "-").replace(EDGE_DASHES, "") ||
    "orchestrator";
  const taken = new Set(state.orchestrators.map((item) => item.slug));
  let slug = base;
  let suffix = 2;
  while (taken.has(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  return slug;
};

/** Inserts or replaces an orchestrator by id. */
export const saveOrchestrator = (next: Orchestrator) => {
  const exists = state.orchestrators.some((item) => item.id === next.id);
  setState({
    ...state,
    orchestrators: exists
      ? state.orchestrators.map((item) => (item.id === next.id ? next : item))
      : [...state.orchestrators, next],
  });
};

/** Adds a specialist plus the roles copied onto its team. */
export const createOrchestrator = (
  orchestrator: Orchestrator,
  team: AgentRole[]
) => {
  const lead = state.orchestrators.find((item) => item.id === LEAD_ID);
  setState({
    orchestrators: [
      ...state.orchestrators.map((item) =>
        item === lead
          ? {
              ...item,
              delegatesTo: [...(item.delegatesTo ?? []), orchestrator.id],
            }
          : item
      ),
      orchestrator,
    ],
    roles: [...state.roles, ...team],
  });
};

/**
 * Deletes a specialist. Its roles move to the lead's team so no worker
 * template is lost, and the lead's hand-off rules to it are dropped.
 */
export const removeOrchestrator = (id: string) => {
  if (id === LEAD_ID) {
    return;
  }
  setState({
    orchestrators: state.orchestrators
      .filter((item) => item.id !== id)
      .map((item) =>
        item.isLead
          ? {
              ...item,
              delegatesTo: item.delegatesTo?.filter((other) => other !== id),
              rules: item.rules.filter((rule) => rule.routeTo !== id),
            }
          : item
      ),
    roles: state.roles.map((role) =>
      role.orchestratorId === id ? { ...role, orchestratorId: LEAD_ID } : role
    ),
  });
};

/** Inserts or replaces an agent role by id. */
export const saveRole = (next: AgentRole) => {
  const exists = state.roles.some((role) => role.id === next.id);
  setState({
    ...state,
    roles: exists
      ? state.roles.map((role) => (role.id === next.id ? next : role))
      : [...state.roles, next],
  });
};

/** Role ids not taken yet, for copies of a template role. */
export const uniqueRoleId = (base: string): string => {
  const taken = new Set(state.roles.map((role) => role.id));
  let id = base;
  let suffix = 2;
  while (taken.has(id)) {
    id = `${base}-${suffix}`;
    suffix += 1;
  }
  return id;
};
