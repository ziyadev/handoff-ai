import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import {
  applyAttempt,
  cancelLogin,
  connectWithToken,
  createAttempt,
  disconnect,
  recordDisconnect,
  recordTokenConnect,
  startLogin,
  submitClaudeCode,
  testConnection,
} from "../convex/harnesses";
import { FakeDb } from "./fake-db";

// Access rules for the harness actions: one connection per workspace and
// harness, under the runtime identity `${org}:workspace`. Only members with
// `harness:manage` (requireHarnessManager) connect, replace, test or
// disconnect it; login attempts still belong to the member who started
// them. The actions run against a stub ctx (no Convex backend) and a
// stubbed Worker `fetch`; `_handler` is the registered function's raw handler.

const ME = { userId: "user_me", organizationId: "org_1" };
const MINE = "attempt_mine";
const THEIRS = "attempt_theirs";
const OAUTH = "sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const API_KEY = "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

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

interface Raw {
  _handler: (c: never, a: unknown) => Promise<unknown>;
}
const handlerOf = (fn: unknown) => (fn as Raw)._handler;

const nameOf = (ref: unknown): string => {
  try {
    return getFunctionName(ref as never);
  } catch {
    return "component";
  }
};

/** A stub action ctx: `viewer` is the member, `manager` their harness:manage. */
const makeCtx = (
  options: { manager?: boolean; viewer?: typeof ME | null } = {}
) => {
  const viewer = options.viewer === undefined ? ME : options.viewer;
  const manager = options.manager ?? true;
  const mutations: { args: unknown; name: string }[] = [];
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
    runMutation: (ref: unknown, args: unknown) => {
      const name = nameOf(ref);
      if (name === "harnesses:requireHarnessManager") {
        return viewer && manager
          ? Promise.resolve(viewer)
          : Promise.reject(new Error("You don't have permission to do that."));
      }
      mutations.push({ name, args });
      if (name === "harnesses:createAttempt") {
        return Promise.resolve({ attemptId: MINE, superseded: [] });
      }
      // rate limiter component call
      return Promise.resolve({ ok: true, retryAfter: 0 });
    },
  };
  return { ctx: ctx as never, mutations };
};

const workerCalls: string[] = [];
const bodies: Record<string, unknown>[] = [];
const realFetch = globalThis.fetch;
let workerAnswer: Record<string, unknown> = {};

beforeEach(() => {
  process.env.HARNESS_WORKER_URL = "https://worker.test";
  process.env.SERVICE_SECRET = "test-service-secret-0123456789abcdef";
  workerCalls.length = 0;
  bodies.length = 0;
  workerAnswer = {
    attemptId: MINE,
    harnessId: "claude-code",
    status: "awaiting-user",
    expiresAt: 1_800_000_000_000,
  };
  globalThis.fetch = ((url: string, init?: { body?: string }) => {
    workerCalls.push(String(url));
    bodies.push(JSON.parse(init?.body ?? "{}") as Record<string, unknown>);
    return Promise.resolve(
      new Response(JSON.stringify(workerAnswer), { status: 200 })
    );
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("who may change the workspace connection", () => {
  test("a member without harness:manage can't connect, sign in, test or disconnect", async () => {
    const { ctx, mutations } = makeCtx({ manager: false });
    const calls = [
      () => handlerOf(startLogin)(ctx, { harnessId: "claude-code" }),
      () =>
        handlerOf(connectWithToken)(ctx, {
          harnessId: "claude-code",
          token: OAUTH,
        }),
      () => handlerOf(testConnection)(ctx, { harnessId: "claude-code" }),
      () => handlerOf(disconnect)(ctx, { harnessId: "claude-code" }),
      () =>
        handlerOf(submitClaudeCode)(ctx, { attemptId: MINE, code: "abc#st" }),
    ];
    for (const call of calls) {
      // biome-ignore lint/performance/noAwaitInLoops: each must reject.
      await expect(call()).rejects.toThrow();
    }
    expect(workerCalls).toHaveLength(0);
    expect(mutations).toHaveLength(0);
  });

  test("a manager's sign-in runs under the workspace identity", async () => {
    const { ctx, mutations } = makeCtx();
    const result = (await handlerOf(startLogin)(ctx, {
      harnessId: "claude-code",
    })) as { attemptId: string };
    expect(result.attemptId).toBe(MINE);
    // The attempt row is the member's own.
    expect(
      mutations.find((call) => call.name === "harnesses:createAttempt")?.args
    ).toMatchObject({ userId: ME.userId, organizationId: ME.organizationId });
    expect(workerCalls).toEqual(["https://worker.test/login/start"]);
    expect(bodies[0]).toMatchObject({
      organizationId: ME.organizationId,
      userId: "workspace",
    });
    // The Worker's answer is recorded for the workspace identity too.
    expect(
      mutations.find((call) => call.name === "harnesses:applyAttempt")?.args
    ).toMatchObject({ userId: "workspace", attemptId: MINE });
  });

  test("a pasted token is stored for the workspace, attributed to the manager", async () => {
    workerAnswer = {
      connected: true,
      test: { ok: true, durationMs: 10, reply: "HANDOFF_OK" },
    };
    const { ctx, mutations } = makeCtx();
    await handlerOf(connectWithToken)(ctx, {
      harnessId: "claude-code",
      token: OAUTH,
    });
    expect(workerCalls).toEqual(["https://worker.test/connection/token"]);
    expect(bodies[0]).toMatchObject({
      organizationId: ME.organizationId,
      userId: "workspace",
      harnessId: "claude-code",
    });
    expect(
      mutations.find((call) => call.name === "harnesses:recordTokenConnect")
        ?.args
    ).toMatchObject({
      organizationId: ME.organizationId,
      actorUserId: ME.userId,
    });
    expect(JSON.stringify(mutations)).not.toContain(OAUTH);
  });

  test("an Anthropic API key is refused before the Worker sees it", async () => {
    const { ctx } = makeCtx();
    await expect(
      handlerOf(connectWithToken)(ctx, {
        harnessId: "claude-code",
        token: API_KEY,
      })
    ).rejects.toThrow("Anthropic API keys aren't supported");
    expect(workerCalls).toHaveLength(0);
  });

  test("disconnect deletes the workspace credential and ends Remote Control", async () => {
    workerAnswer = {};
    const { ctx, mutations } = makeCtx();
    await handlerOf(disconnect)(ctx, { harnessId: "claude-code" });
    expect(workerCalls).toEqual(["https://worker.test/connection/disconnect"]);
    expect(bodies[0]).toMatchObject({ userId: "workspace" });
    expect(mutations.map((call) => call.name)).toEqual([
      "sessions:stopRemoteControlsOf",
      "harnesses:recordDisconnect",
    ]);
    // Every live Remote Control in the workspace, not just the caller's.
    expect(mutations[0]?.args).toEqual({ organizationId: ME.organizationId });
  });
});

describe("login attempts", () => {
  test("without an active workspace nothing runs", async () => {
    const { ctx, mutations } = makeCtx({ viewer: null });
    await expect(
      handlerOf(startLogin)(ctx, { harnessId: "claude-code" })
    ).rejects.toThrow();
    expect(mutations).toHaveLength(0);
    expect(workerCalls).toHaveLength(0);
  });

  test("a member can't cancel another user's attempt", async () => {
    const { ctx, mutations } = makeCtx();
    await expect(
      handlerOf(cancelLogin)(ctx, { attemptId: THEIRS })
    ).rejects.toThrow();
    expect(mutations).toHaveLength(0);
    expect(workerCalls).toHaveLength(0);
  });

  test("a manager can't submit a code to another manager's attempt", async () => {
    const { ctx, mutations } = makeCtx();
    await expect(
      handlerOf(submitClaudeCode)(ctx, { attemptId: THEIRS, code: "abc#st" })
    ).rejects.toThrow();
    expect(mutations).toHaveLength(0);
    expect(workerCalls).toHaveLength(0);
  });

  test("a member can cancel their own attempt", async () => {
    const { ctx, mutations } = makeCtx();
    await handlerOf(cancelLogin)(ctx, { attemptId: MINE });
    expect(mutations.map((call) => call.name)).toContain(
      "harnesses:endAttempt"
    );
    expect(bodies[0]).toMatchObject({ userId: "workspace" });
  });
});

describe("recorders (one row per workspace and harness)", () => {
  const ORG = ME.organizationId;
  const DANA = "user_dana";
  const SAM = "user_sam";
  const dbCtx = (db: FakeDb) => {
    Object.assign(db, {
      normalizeId: (table: string, id: string) =>
        id.startsWith(`${table}:`) ? id : null,
    });
    return {
      db,
      scheduler: {
        runAfter: () => Promise.resolve("job"),
        runAt: () => Promise.resolve("job"),
      },
    } as never;
  };

  test("a second connect replaces the first, audit-logged with what it replaced", async () => {
    const db = new FakeDb();
    const ctx = dbCtx(db);
    const connect = (actorUserId: string, email: string) =>
      handlerOf(recordTokenConnect)(ctx, {
        organizationId: ORG,
        actorUserId,
        harnessId: "claude-code",
        health: "ok",
        account: { email },
      });
    await connect(DANA, "dana@example.com");
    await connect(SAM, "sam@example.com");
    const rows = db.rows("harnessConnections");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organizationId: ORG,
      userId: "workspace",
      scope: "workspace",
      harnessId: "claude-code",
      status: "connected",
      credentialKind: "legacy",
      accountEmail: "sam@example.com",
      addedByUserId: SAM,
    });
    const audit = db.rows("auditLog");
    expect(audit.map((row) => row.summary)).toEqual([
      "Connected the workspace's Claude Agent connection (token)",
      "Replaced the workspace's Claude Agent connection (token)",
    ]);
    expect(audit[1]?.before).toEqual({
      accountEmail: "dana@example.com",
      addedByUserId: DANA,
    });

    await handlerOf(recordDisconnect)(ctx, {
      organizationId: ORG,
      harnessId: "claude-code",
      actorUserId: DANA,
    });
    expect(db.rows("harnessConnections")[0]?.status).toBe("disconnected");
    expect(db.rows("auditLog")).toHaveLength(3);
  });

  test("a sign-in callback lands on the workspace row only for the workspace identity", async () => {
    const db = new FakeDb();
    const ctx = dbCtx(db);
    const { attemptId } = (await handlerOf(createAttempt)(ctx, {
      organizationId: ORG,
      userId: DANA,
      harnessId: "claude-code",
      mode: "remote-control",
    })) as { attemptId: string };
    const callback = {
      attemptId,
      organizationId: ORG,
      harnessId: "claude-code",
      mode: "remote-control",
      status: "connected",
      expiresAt: Date.now() + 60_000,
      account: { plan: "max" },
    };
    // A member identity (a sign-in from before) or another workspace: ignored.
    expect(
      await handlerOf(applyAttempt)(ctx, { ...callback, userId: DANA })
    ).toBe("not_found");
    expect(
      await handlerOf(applyAttempt)(ctx, {
        ...callback,
        userId: "workspace",
        organizationId: "org_2",
      })
    ).toBe("not_found");
    expect(db.rows("harnessConnections")).toHaveLength(0);
    expect(
      await handlerOf(applyAttempt)(ctx, { ...callback, userId: "workspace" })
    ).toBe("ok");
    expect(db.rows("harnessConnections")).toEqual([
      expect.objectContaining({
        userId: "workspace",
        scope: "workspace",
        credentialKind: "full",
        plan: "max",
        addedByUserId: DANA,
      }),
    ]);
  });

  test("a new sign-in supersedes any open one for the workspace, whoever started it", async () => {
    const db = new FakeDb();
    const ctx = dbCtx(db);
    const start = (userId: string) =>
      handlerOf(createAttempt)(ctx, {
        organizationId: ORG,
        userId,
        harnessId: "claude-code",
        mode: "remote-control",
      }) as Promise<{ attemptId: string; superseded: string[] }>;
    const first = await start(DANA);
    const second = await start(SAM);
    expect(second.superseded).toEqual([first.attemptId]);
    expect(
      db.rows("harnessLoginAttempts").find((row) => row._id === first.attemptId)
        ?.status
    ).toBe("cancelled");
  });
});
