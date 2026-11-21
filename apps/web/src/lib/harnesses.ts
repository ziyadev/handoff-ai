import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import type { ConvexReactClient } from "convex/react";
import { useConvex } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { harnessDefinitions } from "#/lib/harness-catalog.ts";
import type {
  AuthMethodKind,
  HarnessClient,
  HarnessConnection,
  HarnessDefinition,
  HarnessErrorCode,
  HarnessHealth,
  HarnessStatus,
  HarnessWithConnection,
  LoginAttempt,
  LoginStatus,
} from "#/lib/harness-types.ts";
import { HarnessError, isLiveHarnessId } from "#/lib/harness-types.ts";
import { createLocalStore } from "#/lib/local-store.ts";

// Harnesses: the coding agents Handoff hands threads to. Connections live in
// Convex (`api.harnesses.*`, see docs/harness-auth-plan.md "Interfaces"): reads are a
// reactive query; each harness is connected with one static token (pasted,
// or for Claude created in-app: a sign-in is an attempt row the UI watches
// while the claude.ai sign-in runs in a container).
// Components use the hooks below.
//
// Static facts (names, auth methods, models, docs) live in harness-catalog.ts,
// shared types in harness-types.ts. Sign-in methods that have no backend yet
// are drawn by the preview client in harnesses-mock.ts.

/** The viewer's harness connections in the active workspace. */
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
 * Reconciles the viewer's connections with the runtime Worker once per mount
 * (Convex throttles re-checks), so a login the runtime lost shows as
 * "Authorization expired" instead of "Connected". Best effort.
 */
export const useReconcileConnections = (): void => {
  const convex = useConvex();
  useEffect(() => {
    convex.action(api.harnesses.refreshConnections, {}).catch(() => undefined);
  }, [convex]);
};

/** The Convex-backed client (stable per Convex client). */
export const useHarnessClient = (): HarnessClient => {
  const convex = useConvex();
  return useMemo(() => createHarnessClient(convex), [convex]);
};

// ---- Default model (per device) -------------------------------------------------

// Not part of the Phase 1 backend: the default model is a per-device choice
// until threads run on harnesses.
const modelStore = createLocalStore<{ models: Record<string, string> }>(
  "handoff.harness-models.v1",
  { models: {} },
  (raw) =>
    typeof raw === "object" &&
    raw !== null &&
    "models" in raw &&
    typeof raw.models === "object" &&
    raw.models !== null
      ? { models: raw.models as Record<string, string> }
      : {}
);

const EMPTY_MODELS: Readonly<Record<string, string>> = {};
const getModels = () => modelStore.get().models;
const getServerModels = () => EMPTY_MODELS;

export const setDefaultModel = (harnessId: string, modelId: string) => {
  modelStore.set({ models: { ...getModels(), [harnessId]: modelId } });
};

// ---- Connections -----------------------------------------------------------------

interface ConnectionRow {
  accountEmail?: string;
  accountLabel?: string;
  connectedAt: number;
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

/** Every harness in the catalog with the viewer's connection (if any). */
export const useHarnesses = (): HarnessWithConnection[] => {
  const { data } = useQuery(harnessConnectionsQuery);
  const rows: readonly ConnectionRow[] = data ?? EMPTY_ROWS;
  const models = useSyncExternalStore(
    modelStore.subscribe,
    getModels,
    getServerModels
  );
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
          ? toConnection(definition, row, models[definition.id])
          : null;
      return {
        ...definition,
        connection,
        status: statusOf(definition, connection),
      };
    });
  }, [rows, models]);
};

export const useHarness = (
  id: string | undefined
): HarnessWithConnection | undefined => {
  const harnesses = useHarnesses();
  return id ? harnesses.find((harness) => harness.id === id) : undefined;
};
