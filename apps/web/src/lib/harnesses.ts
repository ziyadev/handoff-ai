import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import type { ConvexReactClient } from "convex/react";
import { useConvex } from "convex/react";
import { ConvexError } from "convex/values";
import { useCallback, useEffect, useMemo, useState } from "react";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { harnessDefinitions } from "#/lib/harness-catalog.ts";
import type {
  AuthMethodKind,
  HarnessClient,
  HarnessConnection,
  HarnessConnector,
  HarnessDefinition,
  HarnessErrorCode,
  HarnessHealth,
  HarnessStatus,
  HarnessWithConnection,
  LoginAttempt,
  LoginStatus,
} from "#/lib/harness-types.ts";
import { HarnessError, isLiveHarnessId } from "#/lib/harness-types.ts";

// Harnesses: the coding agents Handoff hands threads to. Connections live in
// Convex (`api.harnesses.*`, see docs/harness-auth-plan.md "Interfaces"): reads are a
// reactive query; each harness is connected with one static token (pasted,
// or for Claude created in-app: a sign-in is an attempt row the UI watches
// while the claude.ai sign-in runs in a container).
// Components use the hooks below.
//
// Static facts (names, auth methods, models, docs) live in harness-catalog.ts,
// shared types in harness-types.ts.

/** The active workspace's harness connections (one per harness, shared by everyone). */
export const harnessConnectionsQuery = convexQuery(
  api.harnesses.connections,
  {}
);

// ---- Errors --------------------------------------------------------------------

/** Contract error codes (snake_case) to the UI's failure codes. */
const contractCode: Record<string, HarnessErrorCode> = {
  busy: "busy",
  invalid_token: "invalid-key",
  device_code_disabled: "device-code-disabled",
  invalid_code: "invalid-code",
  timeout: "timeout",
};

export const harnessErrorCodeOf = (code: string | undefined) =>
  (code && contractCode[code]) || "network";

const convexErrorData = (error: unknown) => {
  if (!(error instanceof ConvexError)) {
    return null;
  }
  if (typeof error.data === "string") {
    return { message: error.data };
  }
  const data = error.data as { code?: unknown; message?: unknown } | null;
  return {
    code: typeof data?.code === "string" ? data.code : undefined,
    message: typeof data?.message === "string" ? data.message : undefined,
  };
};

const toHarnessError = (error: unknown, fallback: string) => {
  const data = convexErrorData(error);
  return new HarnessError(
    harnessErrorCodeOf(data?.code),
    data?.message ?? fallback,
    { cause: error }
  );
};

// ---- Client --------------------------------------------------------------------

const liveId = (harnessId: string) => {
  if (!isLiveHarnessId(harnessId)) {
    throw new HarnessError("network", "This harness can't be connected yet.");
  }
  return harnessId;
};

type AttemptId = Id<"harnessLoginAttempts">;

interface AttemptRow {
  _id: string;
  authorizeUrl?: string;
  error?: { code: string; message: string } | string;
  expiresAt: number;
  harnessId: string;
  status: LoginStatus;
  userCode?: string;
  verificationUrl?: string;
}

const toAttempt = (row: AttemptRow): LoginAttempt => ({
  id: row._id,
  harnessId: row.harnessId,
  status: row.status,
  expiresAt: row.expiresAt,
  authorizeUrl: row.authorizeUrl,
  verificationUrl: row.verificationUrl,
  userCode: row.userCode,
  error:
    typeof row.error === "string"
      ? { code: "internal", message: row.error }
      : row.error,
});

const createHarnessClient = (convex: ConvexReactClient): HarnessClient => ({
  startLogin: async (harnessId) => {
    if (harnessId !== "claude-code") {
      throw new HarnessError("network", "Only Claude has an in-app sign-in.");
    }
    try {
      const { attemptId } = await convex.action(api.harnesses.startLogin, {
        harnessId,
      });
      return attemptId;
    } catch (error) {
      throw toHarnessError(error, "Couldn't start signing in. Try again.");
    }
  },

  watchLogin: (attemptId, onChange, onError) => {
    const watch = convex.watchQuery(api.harnesses.loginAttempt, {
      attemptId: attemptId as AttemptId,
    });
    const emit = () => {
      let row: AttemptRow | null | undefined;
      try {
        row = watch.localQueryResult();
      } catch (error) {
        onError(toHarnessError(error, "Lost track of this sign-in."));
        return;
      }
      // undefined: still loading.
      if (row !== undefined) {
        onChange(row ? toAttempt(row) : null);
      }
    };
    const unsubscribe = watch.onUpdate(emit);
    emit();
    return unsubscribe;
  },

  submitClaudeCode: async (attemptId, code) => {
    try {
      await convex.action(api.harnesses.submitClaudeCode, {
        attemptId: attemptId as AttemptId,
        code,
      });
    } catch (error) {
      throw toHarnessError(error, "Couldn't send the code. Try again.");
    }
  },

  cancelLogin: async (attemptId) => {
    await convex.action(api.harnesses.cancelLogin, {
      attemptId: attemptId as AttemptId,
    });
  },

  connectWithToken: async (harnessId, token) => {
    try {
      return await convex.action(api.harnesses.connectWithToken, {
        harnessId: liveId(harnessId),
        token,
      });
    } catch (error) {
      throw toHarnessError(error, "Couldn't check the token. Try again.");
    }
  },

  disconnect: async (harnessId) => {
    try {
      await convex.action(api.harnesses.disconnect, {
        harnessId: liveId(harnessId),
      });
    } catch (error) {
      throw toHarnessError(error, "Couldn't disconnect. Try again.");
    }
  },

  testConnection: async (harnessId) => {
    try {
      return await convex.action(api.harnesses.testConnection, {
        harnessId: liveId(harnessId),
      });
    } catch (error) {
      throw toHarnessError(error, "Connection test failed.");
    }
  },
});

/**
 * Reconciles the workspace's connections with the runtime Worker once per mount
 * (Convex throttles re-checks), so a login the runtime lost shows as
 * "Authorization expired" instead of "Connected". In the desktop app this
 * also picks up the logins on the computer, and runs again whenever the
 * window gets focus (the user may have just signed in in a terminal).
 * Best effort. `fresh`: the first check skips the throttle (a page that
 * shows sign-in state, so a visit always reads the logins as they are now).
 */
export const useReconcileConnections = ({
  fresh = false,
}: {
  fresh?: boolean;
} = {}): void => {
  const convex = useConvex();
  useEffect(() => {
    const check = (force: boolean) => {
      convex
        .action(api.harnesses.refreshConnections, force ? { force } : {})
        .catch(() => undefined);
    };
    const reconcile = () => check(false);
    check(fresh);
    if (!IS_DESKTOP) {
      return;
    }
    window.addEventListener("focus", reconcile);
    return () => window.removeEventListener("focus", reconcile);
  }, [convex, fresh]);
};

/**
 * Desktop: looks at the logins on this computer again right now (the
 * Refresh button after signing in in a terminal).
 */
export const useRefreshHostLogins = (): {
  refresh: () => Promise<void>;
  refreshing: boolean;
} => {
  const convex = useConvex();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await convex.action(api.harnesses.refreshConnections, { force: true });
    } catch (error) {
      throw toHarnessError(
        error,
        "Couldn't check the logins on this computer."
      );
    } finally {
      setRefreshing(false);
    }
  }, [convex]);
  return { refresh, refreshing };
};

/** The Convex-backed client (stable per Convex client). */
export const useHarnessClient = (): HarnessClient => {
  const convex = useConvex();
  return useMemo(() => createHarnessClient(convex), [convex]);
};

// ---- Default model -----------------------------------------------------------------

// Stored on the harness connection in Convex (`harnesses.setDefaultModel`).
// Worker runs use it when the role picks "Default model"; a model chosen on
// the role or in a delegation wins. Before this lived in Convex it was a
// per-device localStorage value, migrated once by `useMigrateDefaultModels`.
const LEGACY_MODELS_KEY = "handoff.harness-models.v1";

export const DEFAULT_MODEL_HINT =
  "Used when an agent role is set to Default model. A model chosen on the role or in a delegation takes precedence.";

export const setDefaultModel = async (
  convex: ConvexReactClient,
  harnessId: string,
  modelId: string
): Promise<void> => {
  if (!isLiveHarnessId(harnessId)) {
    return;
  }
  await convex.mutation(api.harnesses.setDefaultModel, { harnessId, modelId });
};

const readLegacyModels = (): Record<string, string> => {
  try {
    const raw: unknown = JSON.parse(
      window.localStorage.getItem(LEGACY_MODELS_KEY) ?? "null"
    );
    if (
      typeof raw === "object" &&
      raw !== null &&
      "models" in raw &&
      typeof raw.models === "object" &&
      raw.models !== null
    ) {
      return raw.models as Record<string, string>;
    }
  } catch {
    // Unreadable storage: nothing to migrate.
  }
  return {};
};

const clearLegacyModels = () => {
  try {
    window.localStorage.removeItem(LEGACY_MODELS_KEY);
  } catch {
    // Storage unavailable.
  }
};

/**
 * Pushes a pre-Convex per-device default model to the server once (only for
 * harnesses where the server has none), then clears localStorage.
 */
const useMigrateDefaultModels = (
  rows: readonly ConnectionRow[],
  loaded: boolean
) => {
  const convex = useConvex();
  useEffect(() => {
    if (!loaded) {
      return;
    }
    const legacy = readLegacyModels();
    const pending = rows.filter(
      (row) =>
        row.status !== "disconnected" &&
        !row.defaultModelId &&
        isLiveHarnessId(row.harnessId) &&
        legacy[row.harnessId]
    );
    Promise.all(
      pending.map((row) =>
        setDefaultModel(convex, row.harnessId, legacy[row.harnessId] ?? "")
      )
    )
      .catch(() => undefined)
      .finally(clearLegacyModels);
  }, [convex, loaded, rows]);
};

// ---- Connections -----------------------------------------------------------------

interface ConnectionRow {
  accountEmail?: string;
  accountLabel?: string;
  connectedAt: number;
  connectedBy: HarnessConnector | null;
  defaultModelId?: string;
  harnessId: string;
  health: "ok" | "degraded" | "failing";
  lastCheckedAt: number;
  plan?: string;
  status: "connected" | "disconnected" | "error";
}

const healthOf = (row: ConnectionRow): HarnessHealth => {
  if (row.status === "error") {
    return "auth-expired";
  }
  if (row.health === "failing") {
    return "error";
  }
  return row.health === "degraded" ? "degraded" : "healthy";
};

/** Every live connection is one stored token, however it was obtained. */
const liveMethodOf = (_definition: HarnessDefinition): AuthMethodKind =>
  "token";

const toConnection = (
  definition: HarnessDefinition,
  row: ConnectionRow,
  defaultModelId: string | undefined
): HarnessConnection => ({
  harnessId: row.harnessId,
  authMethod: liveMethodOf(definition),
  account: {
    name:
      row.accountLabel ?? row.accountEmail ?? `${definition.vendor} account`,
    email: row.accountEmail,
    plan: row.plan,
  },
  connectedAt: row.connectedAt,
  connectedBy: row.connectedBy,
  lastCheckedAt: row.lastCheckedAt,
  health: healthOf(row),
  defaultModelId: defaultModelId ?? definition.models[0]?.id,
  repositories: "all",
});

const statusOf = (
  definition: HarnessDefinition,
  connection: HarnessConnection | null
): HarnessStatus => {
  if (connection) {
    return "connected";
  }
  return definition.availability === "coming-soon"
    ? "coming-soon"
    : "available";
};

const EMPTY_ROWS: readonly ConnectionRow[] = [];

/** Every harness in the catalog with the workspace's connection (if any). */
export const useHarnesses = (): HarnessWithConnection[] => {
  const { data } = useQuery(harnessConnectionsQuery);
  const rows: readonly ConnectionRow[] = data ?? EMPTY_ROWS;
  useMigrateDefaultModels(rows, data !== undefined);
  return useMemo(() => {
    const live = new Map<string, ConnectionRow>();
    for (const row of rows) {
      if (row.status !== "disconnected") {
        live.set(row.harnessId, row);
      }
    }
    return harnessDefinitions.map((definition) => {
      const row = live.get(definition.id);
      const connection =
        row && definition.availability === "available"
          ? toConnection(definition, row, row.defaultModelId)
          : null;
      return {
        ...definition,
        connection,
        status: statusOf(definition, connection),
      };
    });
  }, [rows]);
};

export const useHarness = (
  id: string | undefined
): HarnessWithConnection | undefined => {
  const harnesses = useHarnesses();
  return id ? harnesses.find((harness) => harness.id === id) : undefined;
};
