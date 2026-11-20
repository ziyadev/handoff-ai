import { getIntegrationDefinition } from "#/lib/integration-catalog.ts";
import type {
  IntegrationAccount,
  IntegrationAuthRequest,
  IntegrationClient,
  IntegrationConnection,
  IntegrationScope,
} from "#/lib/integration-types.ts";
import { IntegrationError } from "#/lib/integration-types.ts";
import { createLocalStore } from "#/lib/local-store.ts";

// MOCK integration backend. Front-end only: connections live in localStorage
// (per browser, not per workspace) and every network call is a timed fake so
// the flows can be demoed end to end. Replace with a Convex-backed
// IntegrationClient; nothing outside this file (and the mock auth window)
// knows it is fake.

// v2: tool names are the real ones from integration-tools.data.json.
const STORAGE_KEY = "handoff.mock.integrations.v2";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const DELAY = {
  validateKey: 1000,
  authorizeOpen: 350,
  connect: 500,
  disconnect: 500,
  toggleTool: 120,
} as const;

const MIN_KEY_LENGTH = 12;
const KEY_TAIL = 4;
/** Any key containing one of these is rejected, to demo the error state. */
const REJECTED_KEY_WORDS = ["invalid", "revoked", "expired"];
export const MOCK_AUTH_PREFIX = "mock://integration/";

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new IntegrationError("cancelled", "Cancelled."));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new IntegrationError("cancelled", "Cancelled."));
      },
      { once: true }
    );
  });

const randomId = () => Math.random().toString(36).slice(2, 10);

// ---- Persistent state -------------------------------------------------------

interface MockState {
  connections: Record<string, IntegrationConnection>;
}

const seed = (
  integrationId: string,
  scope: IntegrationScope,
  account: IntegrationAccount,
  daysAgo: number,
  extra: Partial<IntegrationConnection> = {}
): IntegrationConnection => ({
  integrationId,
  scope,
  account,
  connectedAt: Date.now() - daysAgo * DAY,
  connectedBy: "Workspace owner",
  disabledTools: [],
  health: "healthy",
  ...extra,
});

// Demo seed: two healthy workspace connections and one expired personal one.
const defaults: MockState = {
  connections: {
    github: seed("github", "workspace", { name: "acme", email: "acme" }, 12, {
      lastUsedAt: Date.now() - 14 * MINUTE,
    }),
    sentry: seed(
      "sentry",
      "workspace",
      { name: "Acme Inc.", email: "platform@acme.dev" },
      5,
      {
        disabledTools: ["update_issue", "add_issue_note"],
        lastUsedAt: Date.now() - 3 * HOUR,
      }
    ),
    linear: seed(
      "linear",
      "personal",
      { name: "Acme", email: "you@acme.dev" },
      34,
      { health: "auth-expired", lastUsedAt: Date.now() - 9 * DAY }
    ),
  },
};

const validate = (raw: unknown): Partial<MockState> => {
  if (
    typeof raw === "object" &&
    raw !== null &&
    "connections" in raw &&
    typeof raw.connections === "object" &&
    raw.connections !== null
  ) {
    return { connections: raw.connections as MockState["connections"] };
  }
  return {};
};

const store = createLocalStore<MockState>(STORAGE_KEY, defaults, validate);

const updateConnections = (
  update: (
    connections: Record<string, IntegrationConnection>
  ) => Record<string, IntegrationConnection>
) => {
  store.set({ connections: update({ ...store.get().connections }) });
};

// ---- Simulated authorization window ----------------------------------------

type Decision = "approve" | "deny";

interface PendingAuthorization {
  integrationId: string;
  listeners: Set<(decision: Decision) => void>;
  loginHint?: string;
}

const pending = new Map<string, PendingAuthorization>();

/**
 * MOCK ONLY. The real flow opens `request.url` in a popup; the mock draws a
 * fake vendor window in-app (see `integration-auth-window.tsx`) that calls this.
 */
export const mockIntegrationAuth = {
  respond: (requestId: string, decision: Decision) => {
    const entry = pending.get(requestId);
    if (!entry) {
      return;
    }
    for (const listener of entry.listeners) {
      listener(decision);
    }
  },
};

const accountFor = (
  integrationId: string,
  loginHint?: string
): IntegrationAccount => {
  const vendor = getIntegrationDefinition(integrationId)?.name ?? "Vendor";
  return { name: `Acme on ${vendor}`, email: loginHint ?? "you@acme.dev" };
};

// ---- Client -----------------------------------------------------------------

export const mockIntegrationClient: IntegrationClient = {
  subscribe: store.subscribe,
  getConnections: () => store.get().connections,

  validateApiKey: async (integrationId, rawKey) => {
    await sleep(DELAY.validateKey);
    const definition = getIntegrationDefinition(integrationId);
    const key = rawKey.trim();
    const label = definition?.keyLabel ?? "Key";
    if (definition?.keyPrefix && !key.startsWith(definition.keyPrefix)) {
      throw new IntegrationError(
        "invalid-key",
        `${label}s for ${definition.name} start with “${definition.keyPrefix}”. Check you copied the right value.`
      );
    }
    const rejected = REJECTED_KEY_WORDS.some((word) =>
      key.toLowerCase().includes(word)
    );
    if (key.length < MIN_KEY_LENGTH || rejected) {
      throw new IntegrationError(
        "invalid-key",
        `${definition?.vendor ?? "The server"} rejected this ${label.toLowerCase()} (401). Make sure it is active and copied in full.`
      );
    }
    return { name: `${label} ending ${key.slice(-KEY_TAIL)}` };
  },

  authorize: async (integrationId, { loginHint }) => {
    await sleep(DELAY.authorizeOpen);
    const id = randomId();
    pending.set(id, { integrationId, loginHint, listeners: new Set() });
    return { id, url: `${MOCK_AUTH_PREFIX}${integrationId}?id=${id}` };
  },

  waitForAuthorization: (request: IntegrationAuthRequest, signal) =>
    new Promise<IntegrationAccount>((resolve, reject) => {
      const entry = pending.get(request.id);
      if (!entry) {
        reject(new IntegrationError("network", "This sign-in link expired."));
        return;
      }
      const finish = () => pending.delete(request.id);
      signal.addEventListener(
        "abort",
        () => {
          finish();
          reject(new IntegrationError("cancelled", "Sign-in was cancelled."));
        },
        { once: true }
      );
      entry.listeners.add((decision) => {
        finish();
        if (decision === "deny") {
          reject(
            new IntegrationError(
              "cancelled",
              "You cancelled the request in the sign-in window. Nothing was connected."
            )
          );
          return;
        }
        resolve(accountFor(entry.integrationId, entry.loginHint));
      });
    }),

  connect: async (input) => {
    await sleep(DELAY.connect);
    const connection: IntegrationConnection = {
      ...input,
      disabledTools: input.disabledTools ?? [],
      connectedAt: Date.now(),
      health: "healthy",
    };
    updateConnections((connections) => ({
      ...connections,
      [input.integrationId]: connection,
    }));
    return connection;
  },

  disconnect: async (integrationId) => {
    await sleep(DELAY.disconnect);
    updateConnections((connections) => {
      const { [integrationId]: _removed, ...rest } = connections;
      return rest;
    });
  },

  setToolsEnabled: async (integrationId, tools, enabled) => {
    // Optimistic: write first so the switch moves instantly, then "save".
    const changed = new Set(tools);
    updateConnections((connections) => {
      const connection = connections[integrationId];
      if (!connection) {
        return connections;
      }
      const others = connection.disabledTools.filter(
        (name) => !changed.has(name)
      );
      return {
        ...connections,
        [integrationId]: {
          ...connection,
          disabledTools: enabled ? others : [...others, ...changed],
        },
      };
    });
    await sleep(DELAY.toggleTool);
  },
};
