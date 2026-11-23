import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import {
  cancelLogin,
  connectWorkspaceKey,
  recordWorkspaceKey,
  recordWorkspaceKeyCheck,
  recordWorkspaceKeyRemoved,
  startLogin,
  submitClaudeCode,
} from "../convex/harnesses";
import { FakeDb } from "./fake-db";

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

// The workspace key (docs/plans/team-launch.md 1.3): `harness:manage` only
// (requireKeyManager), a Console API key only, stored under the reserved
// `workspace` identity, and every change audit-logged.

const API_KEY = "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const OAUTH = "sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

interface Raw {
  _handler: (c: never, a: unknown) => Promise<unknown>;
}
const handlerOf = (fn: unknown) => (fn as Raw)._handler;

const keyCtx = (manager: boolean) => {
  const mutations: { args: unknown; name: string }[] = [];
  const ctx = {
    runQuery: () => Promise.reject(new Error("unexpected query")),
    runMutation: (ref: unknown, args: unknown) => {
      const name = nameOf(ref);
      if (name === "harnesses:requireKeyManager") {
        return manager
          ? Promise.resolve(ME)
          : Promise.reject(new Error("You don't have permission to do that."));
      }
      mutations.push({ name, args });
      return Promise.resolve({ ok: true, retryAfter: 0 });
    },
  };
  return { ctx: ctx as never, mutations };
};

describe("workspace key", () => {
  const bodies: Record<string, unknown>[] = [];
  beforeEach(() => {
    bodies.length = 0;
    globalThis.fetch = ((url: string, init?: { body?: string }) => {
      workerCalls.push(String(url));
      bodies.push(JSON.parse(init?.body ?? "{}") as Record<string, unknown>);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            connected: true,
            test: { ok: true, durationMs: 10, reply: "HANDOFF_OK" },
          }),
          { status: 200 }
        )
      );
    }) as unknown as typeof fetch;
  });

  test("a member without harness:manage can't add it", async () => {
    const { ctx, mutations } = keyCtx(false);
    await expect(
      handlerOf(connectWorkspaceKey)(ctx, {
        harnessId: "claude-code",
        token: API_KEY,
      })
    ).rejects.toThrow();
    expect(workerCalls).toHaveLength(0);
    expect(mutations).toHaveLength(0);
  });

  test("a subscription token is refused before the Worker sees it", async () => {
    const { ctx } = keyCtx(true);
    await expect(
      handlerOf(connectWorkspaceKey)(ctx, {
        harnessId: "claude-code",
        token: OAUTH,
      })
    ).rejects.toThrow();
    expect(workerCalls).toHaveLength(0);
  });

  test("an API key is stored under the workspace identity", async () => {
    const { ctx, mutations } = keyCtx(true);
    await handlerOf(connectWorkspaceKey)(ctx, {
      harnessId: "claude-code",
      token: API_KEY,
      preferred: true,
    });
    expect(workerCalls).toEqual(["https://worker.test/connection/token"]);
    expect(bodies[0]).toMatchObject({
      organizationId: ME.organizationId,
      userId: "workspace",
      harnessId: "claude-code",
    });
    const recorded = mutations.find(
      (call) => call.name === "harnesses:recordWorkspaceKey"
    );
    expect(recorded?.args).toMatchObject({
      organizationId: ME.organizationId,
      actorUserId: ME.userId,
      preferred: true,
    });
    expect(JSON.stringify(mutations)).not.toContain(API_KEY);
  });

  test("adding, replacing and removing are audit-logged", async () => {
    const db = new FakeDb();
    const ctx = { db } as never;
    const record = (preferred?: boolean) =>
      handlerOf(recordWorkspaceKey)(ctx, {
        organizationId: ME.organizationId,
        actorUserId: ME.userId,
        harnessId: "claude-code",
        health: "ok",
        ...(preferred === undefined ? {} : { preferred }),
      });
    await record(true);
    await record();
    const rows = db.rows("harnessConnections");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: "workspace",
      scope: "workspace",
      preferred: true,
      addedByUserId: ME.userId,
      status: "connected",
    });
    await handlerOf(recordWorkspaceKeyRemoved)(ctx, {
      organizationId: ME.organizationId,
      actorUserId: ME.userId,
      harnessId: "claude-code",
    });
    expect(db.rows("harnessConnections")).toHaveLength(0);
    expect(db.rows("auditLog").map((row) => row.summary)).toEqual([
      "Added the Claude Code workspace key",
      "Replaced the Claude Code workspace key",
      "Removed the Claude Code workspace key",
    ]);
  });

  test("only a rejected key leaves service; a timeout just degrades it", async () => {
    const db = new FakeDb();
    const ctx = { db } as never;
    await handlerOf(recordWorkspaceKey)(ctx, {
      organizationId: ME.organizationId,
      actorUserId: ME.userId,
      harnessId: "claude-code",
      health: "ok",
      preferred: true,
    });
    const check = (ok: boolean, errorCode?: string) =>
      handlerOf(recordWorkspaceKeyCheck)(ctx, {
        organizationId: ME.organizationId,
        harnessId: "claude-code",
        ok,
        ...(errorCode ? { errorCode } : {}),
      });
    const key = () => db.rows("harnessConnections")[0];
    await check(false, "timeout");
    expect(key()).toMatchObject({ status: "connected", health: "degraded" });
    await check(false, "rate_limited");
    expect(key()).toMatchObject({ status: "connected", health: "degraded" });
    await check(false, "invalid_token");
    expect(key()).toMatchObject({ status: "error", health: "failing" });
    await check(true);
    expect(key()).toMatchObject({ status: "connected", health: "ok" });
  });
});
