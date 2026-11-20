import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { QueryClient } from "@tanstack/react-query";
import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ConvexReactClient } from "convex/react";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { useCallback, useMemo } from "react";
import { integrationDefinitions } from "#/lib/integration-catalog.ts";
import type {
  IntegrationClient,
  IntegrationConnection,
  IntegrationDefinition,
  IntegrationErrorCode,
  IntegrationStatus,
  IntegrationToolList,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import { IntegrationError } from "#/lib/integration-types.ts";

// Integrations: MCP servers that agents can call as tools. Connections live in
// Convex (api.integrations.*): reads are a reactive query, sign-in is OAuth in
// a popup (the backend's callback stores the connection), and the rest are
// mutations. Components use the hooks below.
//
// Static facts (names, tool counts, auth, docs) live in integration-catalog.ts,
// full tool lists in integration-tools.data.json (loaded lazily, see below),
// shared types in integration-types.ts.

/** Workspace connections plus the viewer's personal ones. */
export const integrationConnectionsQuery = convexQuery(
  api.integrations.list,
  {}
);

// ---- Client ---------------------------------------------------------------------

const POPUP_NAME = "handoff-integration-auth";
const POPUP_WIDTH = 520;
const POPUP_HEIGHT = 720;

const popupFeatures = () => {
  const left = Math.max(
    0,
    window.screenX + (window.outerWidth - POPUP_WIDTH) / 2
  );
  const top = Math.max(
    0,
    window.screenY + (window.outerHeight - POPUP_HEIGHT) / 2
  );
  return `popup=yes,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},left=${left},top=${top}`;
};

/**
 * Opens the sign-in popup. Call it synchronously in the click handler (popup
 * blockers only allow windows opened by a user gesture), then hand it to
 * `authorize`. Null when the browser blocked it.
 *
 * The handle is only used to point the window at the vendor. Vendors send
 * Cross-Origin-Opener-Policy, which severs it as soon as the window navigates
 * (`closed` then reads true while the user is still signing in), so it is
 * never used to detect a cancel: the sign-in's status in Convex is.
 */
export const openAuthPopup = (): Window | null => {
  const popup = window.open("about:blank", POPUP_NAME, popupFeatures());
  if (popup) {
    popup.document.title = "Connecting…";
  }
  return popup;
};

/** Opens (or reopens) the sign-in window at an authorization URL. */
export const reopenAuthPopup = (url: string): boolean =>
  window.open(url, POPUP_NAME, popupFeatures()) !== null;

const messageOf = (error: unknown, fallback: string) => {
  if (!(error instanceof ConvexError)) {
    return fallback;
  }
  if (typeof error.data === "string") {
    return error.data;
  }
  const message = (error.data as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : fallback;
};

const startFailed = (error: unknown) =>
  new IntegrationError(
    "network",
    messageOf(error, "Couldn't start signing in. Try again."),
    { cause: error }
  );

const refreshFailed = (error: unknown) =>
  new IntegrationError(
    "network",
    messageOf(error, "Couldn't read the server's tools. Try again."),
    { cause: error }
  );

const closePopup = (popup: Window | null) => {
  if (popup && !popup.closed) {
    popup.close();
  }
};

type AuthFailureReason = "cancelled" | "denied" | "expired" | "failed";

const failureCode: Record<AuthFailureReason, IntegrationErrorCode> = {
  cancelled: "cancelled",
  denied: "denied",
  expired: "expired",
  failed: "network",
};

const createIntegrationClient = (
  convex: ConvexReactClient
): IntegrationClient => ({
  authorize: async (input, popup) => {
    try {
      const { requestId, url } = await convex.action(
        api.integrations.startAuthorization,
        {
          integrationId: input.integrationId,
          scope: input.scope,
          disabledTools: [...input.disabledTools],
          readOnly: input.readOnly,
        }
      );
      // Still same-origin about:blank here, so `closed` is reliable: a window
      // the user already closed (or a blocked one) means "offer a button".
      const opened = popup !== null && !popup.closed;
      if (opened) {
        popup.location.href = url;
      }
      return { id: requestId, url, opened };
    } catch (error) {
      closePopup(popup);
      throw startFailed(error);
    }
  },

  waitForAuthorization: (request, signal) =>
    new Promise<void>((resolve, reject) => {
      const watch = convex.watchQuery(api.integrations.authRequest, {
        requestId: request.id as Id<"integrationAuthRequests">,
      });
      let unsubscribe: (() => void) | null = null;
      const finish = (outcome: () => void) => {
        unsubscribe?.();
        signal.removeEventListener("abort", onAbort);
        outcome();
      };
      const check = () => {
        const result = watch.localQueryResult();
        if (result?.status === "done") {
          finish(resolve);
          return;
        }
        if (result?.status === "error") {
          const code = failureCode[result.reason ?? "failed"];
          finish(() =>
            reject(
              new IntegrationError(
                code,
                result.error ?? "Sign-in failed. Nothing was connected."
              )
            )
          );
          return;
        }
        if (result === null) {
          finish(() =>
            reject(
              new IntegrationError("expired", "This sign-in link expired.")
            )
          );
        }
      };
      const onAbort = () =>
        finish(() =>
          reject(new IntegrationError("cancelled", "Sign-in was cancelled."))
        );
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      unsubscribe = watch.onUpdate(check);
      check();
    }),

  cancelAuthorization: async (requestId) => {
    await convex.mutation(api.integrations.cancelAuthRequest, {
      requestId: requestId as Id<"integrationAuthRequests">,
    });
  },

  disconnect: async (connectionId) => {
    await convex.mutation(api.integrations.disconnect, {
      connectionId: connectionId as Id<"integrationConnections">,
    });
  },

  refreshTools: async (connectionId) => {
    try {
      const { toolCount } = await convex.action(
        api.integrationTools.refreshTools,
        { connectionId: connectionId as Id<"integrationConnections"> }
      );
      return toolCount;
    } catch (error) {
      throw refreshFailed(error);
    }
  },

  setToolsEnabled: async (connectionId, tools, enabled) => {
    await convex.mutation(api.integrations.setToolsEnabled, {
      connectionId: connectionId as Id<"integrationConnections">,
      tools: [...tools],
      enabled,
    });
  },
});

/** The Convex-backed client (stable per Convex client). */
export const useIntegrationClient = (): IntegrationClient => {
  const convex = useConvex();
  return useMemo(() => createIntegrationClient(convex), [convex]);
};

// ---- Connections -------------------------------------------------------------------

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

/**
 * One connection per integration for the UI: the viewer's personal one when
 * they have both, since that is the one their threads use.
 */
const byIntegration = (connections: readonly IntegrationConnection[]) => {
  const map = new Map<string, IntegrationConnection>();
  for (const connection of connections) {
    const existing = map.get(connection.integrationId);
    if (!existing || connection.scope === "personal") {
      map.set(connection.integrationId, connection);
    }
  }
  return map;
};

const EMPTY: readonly IntegrationConnection[] = [];

/** Every integration in the catalog with this workspace's connection. */
export const useIntegrations = (): IntegrationWithConnection[] => {
  const { data } = useQuery(integrationConnectionsQuery);
  const connections = data ?? EMPTY;
  return useMemo(() => {
    const map = byIntegration(connections);
    return integrationDefinitions.map((definition) => {
      const connection = map.get(definition.id) ?? null;
      return {
        ...definition,
        connection,
        status: statusOf(definition, connection),
      };
    });
  }, [connections]);
};

export const useIntegration = (
  id: string | undefined
): IntegrationWithConnection | undefined => {
  const integrations = useIntegrations();
  return id
    ? integrations.find((integration) => integration.id === id)
    : undefined;
};

/** The server's real tool count once checked, else the catalog's. */
export const totalToolCount = (
  integration: IntegrationWithConnection
): number | null => integration.connection?.toolCount ?? integration.toolCount;

/** Tools agents may call: every tool minus the ones turned off. */
export const enabledToolCount = (integration: IntegrationWithConnection) => {
  const total = totalToolCount(integration);
  return total === null
    ? null
    : Math.max(0, total - (integration.connection?.disabledTools.length ?? 0));
};

// ---- Tool lists (lazy) -------------------------------------------------------

type ToolCatalog = Readonly<Record<string, IntegrationToolList>>;

/**
 * Full tool lists ship as their own chunk: `import()` runs the first time a
 * sheet (or a search) needs them, and TanStack Query keeps them for the
 * session.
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

const liveToolList = (
  live: NonNullable<FunctionReturnType<typeof api.integrationTools.tools>>
): IntegrationToolList => ({
  lastVerified: new Date(live.fetchedAt).toISOString().slice(0, 10),
  notes: "",
  published: true,
  sourceUrl: null,
  verified: true,
  // Tools without a readOnlyHint count as writes (the conservative reading).
  tools: live.tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? tool.title ?? "",
    readOnly: tool.readOnly === true,
    readOnlySource: "annotation",
  })),
});

export type ToolListState =
  | { status: "pending" }
  | { status: "error" }
  /** Connected, but the server's list hasn't been read yet. */
  | { status: "discovering"; connectionId: string }
  | { live: boolean; list: IntegrationToolList | null; status: "ready" };

/**
 * The tool list to show: the server's real tools (cached in Convex) for a
 * connected integration, else the catalog's published list.
 */
export const useToolList = (
  integration: IntegrationWithConnection
): ToolListState => {
  const connectionId = integration.connection?.id;
  const catalog = useIntegrationTools(integration.id);
  const live = useQuery(
    convexQuery(
      api.integrationTools.tools,
      connectionId
        ? { connectionId: connectionId as Id<"integrationConnections"> }
        : "skip"
    )
  );
  const liveData = live.data;
  const liveList = useMemo(
    () => (liveData ? liveToolList(liveData) : null),
    [liveData]
  );
  if (connectionId) {
    if (live.status === "pending") {
      return { status: "pending" };
    }
    if (live.status === "error") {
      return { status: "error" };
    }
    return liveList
      ? { status: "ready", live: true, list: liveList }
      : { status: "discovering", connectionId };
  }
  if (catalog.status === "pending") {
    return { status: "pending" };
  }
  if (catalog.status === "error") {
    return { status: "error" };
  }
  return { status: "ready", live: false, list: catalog.data };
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
