import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { cancelLogin, startLogin, submitClaudeCode } from "../convex/harnesses";

// Access rules for the harness actions: any active member acts on their OWN
// attempts only. The actions run against a stub ctx (no Convex backend) and a
// stubbed Worker `fetch`; `_handler` is the registered function's raw handler.

const ME = { userId: "user_me", organizationId: "org_1" };
const MINE = "attempt_mine";
const THEIRS = "attempt_theirs";

const attempts: Record<string, Record<string, unknown>> = {
  [MINE]: {
    _id: MINE,
    ...ME,
    harnessId: "claude-code",
    status: "awaiting-user",
  },
  [THEIRS]: {
    _id: THEIRS,
    userId: "user_other",
    organizationId: ME.organizationId,
    harnessId: "claude-code",
    status: "awaiting-user",
  },
};

const nameOf = (ref: unknown): string => {
  try {
    return getFunctionName(ref as never);
  } catch {
    return "component";
  }
};

const makeCtx = (viewer: typeof ME | null = ME) => {
  const mutations: string[] = [];
  const ctx = {
    runQuery: (ref: unknown, args: Record<string, string>) => {
      const name = nameOf(ref);
      if (name === "harnesses:viewerAccess") {
        return Promise.resolve(viewer);
      }
      if (name === "harnesses:ownAttempt") {
        const row = attempts[args.attemptId];
        const owned =
          row &&
          row.userId === args.userId &&
          row.organizationId === args.organizationId;
        return Promise.resolve(owned ? row : null);
      }
      throw new Error(`unexpected query ${name}`);
    },
    runMutation: (ref: unknown) => {
      const name = nameOf(ref);
      mutations.push(name);
      if (name.startsWith("harnesses:createAttempt")) {
        return Promise.resolve({ attemptId: MINE, superseded: [] });
      }
      // rate limiter component call
      return Promise.resolve({ ok: true, retryAfter: 0 });
    },
  };
  return { ctx: ctx as never, mutations };
};

const workerCalls: string[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  process.env.HARNESS_WORKER_URL = "https://worker.test";
  process.env.SERVICE_SECRET = "test-service-secret-0123456789abcdef";
  workerCalls.length = 0;
  globalThis.fetch = ((url: string) => {
    workerCalls.push(String(url));
    return Promise.resolve(
      new Response(
        JSON.stringify({
          attemptId: MINE,
          harnessId: "claude-code",
          status: "awaiting-user",
          expiresAt: 1_800_000_000_000,
        }),
        { status: 200 }
      )
    );
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("harness actions", () => {
  test("a plain member (no harness:manage) can start a login", async () => {
    // viewerAccess no longer reports any capability: membership is enough.
    const { ctx, mutations } = makeCtx();
    const result = await (
      startLogin as unknown as {
        _handler: (c: never, a: unknown) => Promise<{ attemptId: string }>;
      }
    )._handler(ctx, { harnessId: "claude-code" });
    expect(result.attemptId).toBe(MINE);
    expect(mutations).toContain("harnesses:createAttempt");
    expect(workerCalls).toEqual(["https://worker.test/login/start"]);
  });

  test("without an active workspace nothing runs", async () => {
    const { ctx, mutations } = makeCtx(null);
    const run = (
      startLogin as unknown as {
        _handler: (c: never, a: unknown) => Promise<unknown>;
      }
    )._handler(ctx, { harnessId: "claude-code" });
    await expect(run).rejects.toThrow();
    expect(mutations).toHaveLength(0);
    expect(workerCalls).toHaveLength(0);
  });

  test("a member can't cancel another user's attempt", async () => {
    const { ctx, mutations } = makeCtx();
    const run = (
      cancelLogin as unknown as {
        _handler: (c: never, a: unknown) => Promise<unknown>;
      }
    )._handler(ctx, { attemptId: THEIRS });
    await expect(run).rejects.toThrow();
    expect(mutations).toHaveLength(0);
    expect(workerCalls).toHaveLength(0);
  });

  test("a member can't submit a code to another user's attempt", async () => {
    const { ctx, mutations } = makeCtx();
    const run = (
      submitClaudeCode as unknown as {
        _handler: (c: never, a: unknown) => Promise<unknown>;
      }
    )._handler(ctx, { attemptId: THEIRS, code: "abc#state" });
    await expect(run).rejects.toThrow();
    expect(mutations).toHaveLength(0);
    expect(workerCalls).toHaveLength(0);
  });

  test("a member can cancel their own attempt", async () => {
    const { ctx, mutations } = makeCtx();
    await (
      cancelLogin as unknown as {
        _handler: (c: never, a: unknown) => Promise<unknown>;
      }
    )._handler(ctx, { attemptId: MINE });
    expect(mutations).toContain("harnesses:endAttempt");
  });
});
