import { getHarnessDefinitionFromCatalog } from "#/lib/harness-catalog.ts";
import type {
  AuthMethodKind,
  AuthorizationRequest,
  CliLoginSession,
  HarnessAccount,
  HarnessConnection,
  HarnessRepository,
  PreviewHarnessClient,
} from "#/lib/harness-types.ts";
import { HarnessError, MOCK_URL_PREFIX } from "#/lib/harness-types.ts";

// MOCK client for the sign-in methods that have no backend yet (OAuth popup,
// API key, CLI link, GitHub App). Every call is a timed fake. No available
// harness offers these methods in Phase 1 (Claude and Codex sign in through
// the live client in harnesses.ts), so this only backs the preview steps.
// Nothing outside this file (and `mock-auth-window.tsx`) knows it is fake.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const DELAY = {
  validateKey: 1100,
  authorizeOpen: 350,
  cliStart: 500,
  cliApproved: 7000,
  repos: 700,
  connect: 450,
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

export const previewHarnessClient: PreviewHarnessClient = {
  simulatesSignInWindow: true,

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
    return {
      ...input,
      connectedAt: Date.now(),
      health: "healthy",
      lastCheckedAt: Date.now(),
    } satisfies HarnessConnection;
  },
};
