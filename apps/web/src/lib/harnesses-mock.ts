import { getHarnessDefinitionFromCatalog } from "#/lib/harness-catalog.ts";
import type {
  AuthMethodKind,
  AuthorizationRequest,
  CliLoginSession,
  HarnessAccount,
  HarnessClient,
  HarnessConnection,
  HarnessRepository,
  HarnessUsage,
} from "#/lib/harness-types.ts";
import { HarnessError, MOCK_URL_PREFIX } from "#/lib/harness-types.ts";
import { createLocalStore } from "#/lib/local-store.ts";

// MOCK harness backend. Front-end only: connections live in localStorage (per
// browser, not per workspace) and every network call is a timed fake so the
// flows can be demoed end to end. Replace with a Convex-backed HarnessClient;
// nothing outside this file (and `mock-auth-window.tsx`) knows it is fake.

const STORAGE_KEY = "handoff.mock.harnesses.v1";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const DELAY = {
  validateKey: 1100,
  authorizeOpen: 350,
  cliStart: 500,
  cliApproved: 7000,
  repos: 700,
  connect: 450,
  test: 900,
  disconnect: 500,
  setModel: 150,
} as const;

const CLI_CODE_TTL = 10 * MINUTE;
const MIN_KEY_LENGTH = 20;
const KEY_TAIL = 4;
/** Any key containing one of these is rejected, to demo the error state. */
const REJECTED_KEY_WORDS = ["invalid", "revoked", "expired"];

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new HarnessError("cancelled", "Cancelled."));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new HarnessError("cancelled", "Cancelled."));
      },
      { once: true }
    );
  });

/** Small deterministic hash so mock numbers stay stable per harness. */
const hash = (text: string): number => {
  let value = 0;
  for (const char of text) {
    value = (value * 31 + char.charCodeAt(0)) % 9973;
  }
  return value;
};

const mockUsage = (harnessId: string): HarnessUsage => {
  const seed = hash(harnessId);
  return {
    runs7d: 12 + (seed % 60),
    minutes7d: 90 + (seed % 400),
    successRate: 0.78 + (seed % 20) / 100,
    spendUsd7d: Math.round((8 + (seed % 90)) * 100) / 100,
  };
};

const randomId = () => Math.random().toString(36).slice(2, 10);

const CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
const CODE_HALF = 4;
const randomCode = () => {
  let code = "";
  for (let index = 0; index < CODE_HALF * 2; index += 1) {
    if (index === CODE_HALF) {
      code += "-";
    }
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
};

// ---- Persistent state -------------------------------------------------------

interface MockState {
  connections: Record<string, HarnessConnection>;
}

const seed = (
  harnessId: string,
  authMethod: AuthMethodKind,
  account: HarnessAccount,
  daysAgo: number,
  extra: Partial<HarnessConnection> = {}
): HarnessConnection => {
  const connectedAt = Date.now() - daysAgo * DAY;
  return {
    harnessId,
    authMethod,
    account,
    connectedAt,
    connectedBy: "Workspace owner",
    defaultModelId: getHarnessDefinitionFromCatalog(harnessId)?.models[0]?.id,
    repositories: "all",
    health: "healthy",
    lastCheckedAt: Date.now() - 2 * MINUTE,
    usage: mockUsage(harnessId),
    ...extra,
  };
};

// Demo seed: one healthy harness and one that needs re-authorising.
const defaults: MockState = {
  connections: {
    "claude-code": seed(
      "claude-code",
      "oauth",
      { name: "Platform team", email: "platform@acme.dev", plan: "Claude Max" },
      6
    ),
    "codex-cloud": seed(
      "codex-cloud",
      "oauth",
      { name: "Acme Engineering", plan: "ChatGPT Business" },
      21,
      { health: "auth-expired", repositories: ["acme/web", "acme/api"] }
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
    connections: Record<string, HarnessConnection>
  ) => Record<string, HarnessConnection>
) => {
  store.set({ connections: update({ ...store.get().connections }) });
};

// ---- Simulated authorization window ----------------------------------------

type Decision = "approve" | "deny";

interface PendingAuthorization {
  harnessId: string;
  kind: "oauth" | "github";
  listeners: Set<(decision: Decision) => void>;
  loginHint?: string;
}

const pending = new Map<string, PendingAuthorization>();

/**
 * MOCK ONLY. The real flow opens `request.url` in a popup; the mock draws a
 * fake provider window in-app (see `mock-auth-window.tsx`) that calls this.
 */
export const mockAuthWindow = {
  get: (requestId: string) => pending.get(requestId),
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

const EMAIL_SEPARATORS = /[._+-]/u;

const nameFromEmail = (email: string) => {
  const local = email.split("@")[0] ?? email;
  return local
    .split(EMAIL_SEPARATORS)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
};

const accountFor = (harnessId: string, kind: AuthMethodKind, hint?: string) => {
  const method = getHarnessDefinitionFromCatalog(harnessId)?.authMethods.find(
    (candidate) => candidate.kind === kind
  );
  const email = hint ?? "you@example.com";
  return {
    name: nameFromEmail(email) || email,
    email,
    plan: method?.plan ?? "Connected",
  } satisfies HarnessAccount;
};

// ---- Client -----------------------------------------------------------------

export const mockHarnessClient: HarnessClient = {
  subscribe: store.subscribe,
  getConnections: () => store.get().connections,

  validateApiKey: async (harnessId, rawKey) => {
    await sleep(DELAY.validateKey);
    const definition = getHarnessDefinitionFromCatalog(harnessId);
    const method = definition?.authMethods.find(
      (candidate) => candidate.kind === "api-key"
    );
    const key = rawKey.trim();
    const vendor = definition?.vendor ?? "The provider";
    if (method?.keyPrefix && !key.startsWith(method.keyPrefix)) {
      throw new HarnessError(
        "invalid-key",
        `${method.label}s start with “${method.keyPrefix}”. Check you copied the right key.`
      );
    }
    const rejected = REJECTED_KEY_WORDS.some((word) =>
      key.toLowerCase().includes(word)
    );
    if (key.length < MIN_KEY_LENGTH || rejected) {
      throw new HarnessError(
        "invalid-key",
        `${vendor} rejected this key (401). Make sure it is active and copied in full.`
      );
    }
    return {
      name: `Key ending ${key.slice(-KEY_TAIL)}`,
      plan: "Pay as you go",
    };
  },

  authorize: async (harnessId, kind, { loginHint }) => {
    await sleep(DELAY.authorizeOpen);
    const id = randomId();
    pending.set(id, { harnessId, kind, loginHint, listeners: new Set() });
    return { id, url: `${MOCK_URL_PREFIX}${harnessId}?kind=${kind}&id=${id}` };
  },

  waitForAuthorization: (request: AuthorizationRequest, signal) =>
    new Promise<HarnessAccount>((resolve, reject) => {
      const entry = pending.get(request.id);
      if (!entry) {
        reject(new HarnessError("network", "This sign-in link expired."));
        return;
      }
      const finish = () => pending.delete(request.id);
      signal.addEventListener(
        "abort",
        () => {
          finish();
          reject(new HarnessError("cancelled", "Sign-in was cancelled."));
        },
        { once: true }
      );
      entry.listeners.add((decision) => {
        finish();
        if (decision === "deny") {
          reject(
            new HarnessError(
              "denied",
              "Access was denied in the sign-in window."
            )
          );
          return;
        }
        resolve(accountFor(entry.harnessId, entry.kind, entry.loginHint));
      });
    }),

  startCliLogin: async (harnessId) => {
    await sleep(DELAY.cliStart);
    const code = randomCode();
    return {
      id: randomId(),
      code,
      command: `npx @handoff/cli login --harness ${harnessId} --code ${code}`,
      expiresAt: Date.now() + CLI_CODE_TTL,
    } satisfies CliLoginSession;
  },

  waitForCli: async (session, signal) => {
    const remaining = session.expiresAt - Date.now();
    if (remaining <= DELAY.cliApproved) {
      await sleep(Math.max(remaining, 0), signal);
      throw new HarnessError(
        "timeout",
        "The login code expired before the CLI reported back."
      );
    }
    await sleep(DELAY.cliApproved, signal);
    return { name: "MacBook Pro · runner", plan: "CLI session" };
  },

  listRepositories: async () => {
    await sleep(DELAY.repos);
    const now = Date.now();
    const repos: [string, boolean, number][] = [
      ["acme/web", true, 0.1],
      ["acme/api", true, 0.4],
      ["acme/mobile", true, 2],
      ["acme/design-system", false, 3],
      ["acme/infra", true, 5],
      ["acme/docs", false, 9],
      ["acme/cli", false, 14],
      ["acme/data-pipeline", true, 30],
    ];
    return repos.map(
      ([fullName, isPrivate, daysAgo]): HarnessRepository => ({
        fullName,
        isPrivate,
        updatedAt: now - daysAgo * DAY,
      })
    );
  },

  connect: async (input) => {
    await sleep(DELAY.connect);
    const connection: HarnessConnection = {
      ...input,
      connectedAt: Date.now(),
      health: "healthy",
      lastCheckedAt: Date.now(),
      usage: mockUsage(input.harnessId),
    };
    updateConnections((connections) => ({
      ...connections,
      [input.harnessId]: connection,
    }));
    return connection;
  },

  disconnect: async (harnessId) => {
    await sleep(DELAY.disconnect);
    updateConnections((connections) => {
      const { [harnessId]: _removed, ...rest } = connections;
      return rest;
    });
  },

  testConnection: async (harnessId) => {
    await sleep(DELAY.test);
    const connection = store.get().connections[harnessId];
    if (!connection) {
      throw new HarnessError("network", "This harness is not connected.");
    }
    if (connection.health === "auth-expired") {
      throw new HarnessError(
        "invalid-key",
        "Authorisation expired. Reconnect to keep runs going."
      );
    }
    updateConnections((connections) => ({
      ...connections,
      [harnessId]: { ...connection, lastCheckedAt: Date.now() },
    }));
    return { latencyMs: 120 + (hash(harnessId + Date.now()) % 140) };
  },

  setDefaultModel: async (harnessId, modelId) => {
    await sleep(DELAY.setModel);
    updateConnections((connections) => {
      const connection = connections[harnessId];
      return connection
        ? {
            ...connections,
            [harnessId]: { ...connection, defaultModelId: modelId },
          }
        : connections;
    });
  },
};
