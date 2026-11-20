import type { QueryClient } from "@tanstack/react-query";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { integrationDefinitions } from "#/lib/integration-catalog.ts";
import type {
  IntegrationClient,
  IntegrationConnection,
  IntegrationDefinition,
  IntegrationStatus,
  IntegrationToolList,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import { mockIntegrationClient } from "#/lib/integrations-mock.ts";

// Integrations: MCP servers that agents can call as tools. The UI only talks to
// the `IntegrationClient` below through the hooks in this file, so swapping the
// mock for Convex means implementing `IntegrationClient` (or replacing the
// hooks with `useQuery` / `useMutation` / `useAction`); components stay as is.
//
// Static facts (names, tool counts, auth, docs) live in integration-catalog.ts,
// full tool lists in integration-tools.data.json (loaded lazily, see below),
// shared types in integration-types.ts. Per-workspace state (connections)
// comes from the client: today the MOCK in integrations-mock.ts.

/** The one place to swap the mock for the real client. */
export const integrationClient: IntegrationClient = mockIntegrationClient;

const EMPTY: Readonly<Record<string, IntegrationConnection>> = {};
const getServerConnections = () => EMPTY;

const statusOf = (
  definition: IntegrationDefinition,
  connection: IntegrationConnection | null
): IntegrationStatus => {
  if (connection) {
    return "connected";
  }
  return definition.availability === "coming-soon"
    ? "coming-soon"
    : "available";
};

/** Every integration in the catalog with this workspace's connection. */
export const useIntegrations = (): IntegrationWithConnection[] => {
  const connections = useSyncExternalStore(
    integrationClient.subscribe,
    integrationClient.getConnections,
    getServerConnections
  );
  return useMemo(
    () =>
      integrationDefinitions.map((definition) => {
        const connection = connections[definition.id] ?? null;
        return {
          ...definition,
          connection,
          status: statusOf(definition, connection),
        };
      }),
    [connections]
  );
};

export const useIntegration = (
  id: string | undefined
): IntegrationWithConnection | undefined => {
  const integrations = useIntegrations();
  return id
    ? integrations.find((integration) => integration.id === id)
    : undefined;
};

/** Tools agents may call: every tool minus the ones turned off. */
export const enabledToolCount = (integration: IntegrationWithConnection) =>
  integration.toolCount === null
    ? null
    : Math.max(
        0,
        integration.toolCount -
          (integration.connection?.disabledTools.length ?? 0)
      );

// ---- Tool lists (lazy) -------------------------------------------------------

type ToolCatalog = Readonly<Record<string, IntegrationToolList>>;

/**
 * Every server's full tool list is ~500 KB of JSON, so it ships as its own
 * chunk: `import()` runs the first time a sheet (or a search) needs it, and
 * TanStack Query keeps it for the session.
 */
const toolCatalogQuery = queryOptions({
  queryKey: ["integration-tools"],
  queryFn: async (): Promise<ToolCatalog> => {
    const data = await import("#/lib/integration-tools.data.json");
    return data.default as ToolCatalog;
  },
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
});

/** The published tool list for one integration; `data` is null if unknown. */
export const useIntegrationTools = (id: string) => {
  const select = useCallback(
    (catalog: ToolCatalog) => catalog[id] ?? null,
    [id]
  );
  return useQuery({ ...toolCatalogQuery, select });
};

/** Same list outside React (the connect flow needs names to turn off). */
export const fetchIntegrationTools = async (
  queryClient: QueryClient,
  id: string
) => (await queryClient.fetchQuery(toolCatalogQuery))[id] ?? null;

const toSearchIndex = (catalog: ToolCatalog) =>
  Object.fromEntries(
    Object.entries(catalog).map(([id, list]) => [
      id,
      list.tools
        .map((tool) => tool.name)
        .join(" ")
        .toLowerCase(),
    ])
  ) as Readonly<Record<string, string>>;

/** Lowercased tool names per integration, loaded only once someone searches. */
export const useToolSearchIndex = (enabled: boolean) =>
  useQuery({ ...toolCatalogQuery, enabled, select: toSearchIndex }).data;
