import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type {
  HandoffGrant,
  McpGrant,
  McpGrantMode,
} from "@handoff/backend/convex/mcpGrants";
import {
  HANDOFF_GRANT_ID,
  handoffGrantFor,
} from "@handoff/backend/convex/mcpGrants";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { integrationDefinitions } from "#/lib/integration-catalog.ts";
import type {
  IntegrationConnection,
  IntegrationDefinition,
} from "#/lib/integration-types.ts";
import { integrationConnectionsQuery } from "#/lib/integrations.ts";

// Orchestrator MCP grants as the config page edits them
// (packages/backend/convex/mcpGrants.ts): which workspace MCP connections an
// orchestrator may call, and how far. A draft without grants means the
// default (the lead reads every connection; specialists get none); the first
// change writes the full list.

export type { McpGrant, McpGrantMode } from "@handoff/backend/convex/mcpGrants";

export type McpAccess = McpGrantMode | "off";

export const ACCESS_OPTIONS: readonly { label: string; value: McpAccess }[] = [
  { value: "off", label: "Off" },
  { value: "read", label: "Read only" },
  { value: "write", label: "Read & write" },
  { value: "custom", label: "Custom" },
];

export interface WorkspaceMcp {
  connection: IntegrationConnection;
  definition: IntegrationDefinition;
}

const definitionsById = new Map(
  integrationDefinitions.map((definition) => [definition.id, definition])
);

/** The workspace-shared MCP connections orchestrators can be granted. */
export const useWorkspaceMcps = (): {
  isError: boolean;
  isPending: boolean;
  mcps: WorkspaceMcp[];
} => {
  const { data, isPending, isError } = useQuery(integrationConnectionsQuery);
  const mcps = useMemo(
    () =>
      (data ?? []).flatMap((connection) => {
        const definition = definitionsById.get(connection.integrationId);
        return connection.scope === "workspace" && definition
          ? [{ connection, definition }]
          : [];
      }),
    [data]
  );
  return { mcps, isPending, isError };
};

/** The grants in effect: stored ones, else the default for the lead/specialists. */
export const effectiveGrants = (
  grants: readonly McpGrant[] | undefined,
  isLead: boolean,
  mcps: readonly WorkspaceMcp[]
): McpGrant[] => {
  if (grants) {
    return [...grants];
  }
  if (!isLead) {
    return [];
  }
  return mcps
    .filter((mcp) => mcp.connection.health === "healthy")
    .map((mcp) => ({
      integrationId: mcp.connection.integrationId,
      connectionScope: "workspace" as const,
      mode: "read" as const,
    }));
};

export const accessOf = (
  grants: readonly McpGrant[],
  integrationId: string
): McpAccess =>
  grants.find((grant) => grant.integrationId === integrationId)?.mode ?? "off";

/** Sets one connection's access, keeping the others (and their order). */
export const withAccess = (
  grants: readonly McpGrant[],
  integrationId: string,
  access: McpAccess,
  tools?: readonly string[]
): McpGrant[] => {
  if (access === "off") {
    return grants.filter((grant) => grant.integrationId !== integrationId);
  }
  const next: McpGrant = {
    integrationId,
    connectionScope: "workspace",
    mode: access,
    ...(access === "custom" ? { tools: [...(tools ?? [])] } : {}),
  };
  const index = grants.findIndex(
    (grant) => grant.integrationId === integrationId
  );
  if (index === -1) {
    return [...grants, next];
  }
  return grants.map((grant, i) => (i === index ? next : grant));
};

export interface McpUsage {
  integrationId: string;
  orchestrators: { mode: McpGrantMode; name: string; slug: string }[];
  roles: { name: string; slug: string }[];
}

const usageQuery = convexQuery(api.orchestratorMcp.usage, {});

/** Who uses each MCP: orchestrators (grants) and roles, by integration id. */
export const useMcpUsage = (): ReadonlyMap<string, McpUsage> => {
  const { data } = useQuery(usageQuery);
  return useMemo(
    () => new Map((data ?? []).map((row) => [row.integrationId, row])),
    [data]
  );
};

const MODE_WORDS: Record<McpGrantMode, string> = {
  read: "read",
  write: "read & write",
  custom: "custom",
  off: "off",
};

// ---- Handoff workspace grant ----------------------------------------------------------
// The built-in "handoff" entry on the same list: which Handoff workspace
// tools (roles, repo access, orchestrators, rules...) the orchestrator may
// call through handoff_call. Absent = the default (lead: read & write with
// approval; specialists: read only). Off is stored explicitly.

export type { HandoffGrant } from "@handoff/backend/convex/mcpGrants";

/** The Handoff workspace grant in effect for a draft. */
export const handoffGrantOf = (
  grants: readonly McpGrant[] | undefined,
  isLead: boolean
): HandoffGrant => handoffGrantFor({ isLead, mcpGrants: grants });

/** Sets the Handoff workspace grant (first in the list), keeping the MCP grants. */
export const withHandoffAccess = (
  grants: readonly McpGrant[],
  access: McpGrantMode,
  tools?: readonly string[]
): McpGrant[] => [
  {
    integrationId: HANDOFF_GRANT_ID,
    connectionScope: "workspace",
    mode: access,
    ...(access === "custom" ? { tools: [...(tools ?? [])] } : {}),
  },
  ...grants.filter((grant) => grant.integrationId !== HANDOFF_GRANT_ID),
];

export interface HandoffCatalogTool {
  approval: string;
  area: string;
  kind: "read" | "write";
  name: string;
  title: string;
}

const handoffCatalogQuery = convexQuery(api.orchestratorHandoff.catalog, {});

/** The Handoff workspace tools an orchestrator can be granted. */
export const useHandoffCatalog = (): {
  isPending: boolean;
  tools: HandoffCatalogTool[];
} => {
  const { data, isPending } = useQuery(handoffCatalogQuery);
  return { tools: data ?? [], isPending };
};

/** "Handoff (read), QA (custom) · roles: Fixer" or null when nobody uses it. */
export const usedByText = (usage: McpUsage | undefined): string | null => {
  if (!usage) {
    return null;
  }
  const parts = usage.orchestrators.map(
    (row) => `${row.name} (${MODE_WORDS[row.mode]})`
  );
  if (usage.roles.length > 0) {
    parts.push(`roles: ${usage.roles.map((role) => role.name).join(", ")}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
};
