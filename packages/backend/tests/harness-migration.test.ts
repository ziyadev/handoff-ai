import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import * as migration from "../convex/harnessMigration";
import { FakeDb } from "./fake-db";

// The one-off move from per-member harness connections to one workspace
// connection per harness (harnessMigration.ts): the winner rule, the
// transaction that finishes a harness, idempotence, and that a failed
// runtime call leaves the harness untouched. The runtime Worker is a
// stubbed `fetch`; handlers run against an in-memory db.

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";
const OLA = "user_ola";
const WORKSPACE = "workspace";

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let scheduled: { args: Record<string, unknown>; name: string }[];

const handler = (fn: unknown) => (fn as { _handler: Handler })._handler;

const ctx = () => ({
  db,
  scheduler: {
    runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
      scheduled.push({ name: getFunctionName(ref as never), args });
      return Promise.resolve("job");
    },
  },
  runQuery: (ref: unknown, args: unknown) => callRef(ref, args),
  runMutation: (ref: unknown, args: unknown) => callRef(ref, args),
});

const callRef = (ref: unknown, args: unknown) => {
  const [, name = ""] = getFunctionName(ref as never).split(":");
  const fn = (migration as Record<string, unknown>)[name];
  return handler(fn)(ctx(), args);
};

const run = <T = unknown>(fn: unknown, args: unknown = {}) =>
  handler(fn)(ctx(), args) as Promise<T>;

const rows = (table: string) => db.rows(table) as Row[];
const scheduledNamed = (name: string) =>
  scheduled.filter((job) => job.name === name);

const connection = (userId: string, extra: Record<string, unknown> = {}) =>
  db.insert("harnessConnections", {
    organizationId: ORG,
    userId,
    harnessId: "claude-code",
    status: "connected",
    connectedAt: 1,
    lastCheckedAt: 1,
    health: "ok",
    ...extra,
  });

// ---- Fake runtime ---------------------------------------------------------------

/** What the runtime answers `/connection/adopt` per member (status + body). */
let adoptAnswers: Record<string, { body: unknown; status: number }>;
const workerCalls: { body: Record<string, unknown>; path: string }[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  db = new FakeDb();
  scheduled = [];
  adoptAnswers = {};
  workerCalls.length = 0;
  process.env.HARNESS_WORKER_URL = "https://worker.test";
  process.env.SERVICE_SECRET = "test-service-secret-0123456789abcdef";
  globalThis.fetch = ((url: string, init?: { body?: string }) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
    workerCalls.push({ path, body });
    if (path === "/connection/adopt") {
      const answer = adoptAnswers[String(body.fromUserId)] ?? {
        status: 404,
        body: { error: { code: "not_found", message: "Nothing to adopt." } },
      };
      return Promise.resolve(
        new Response(JSON.stringify(answer.body), { status: answer.status })
      );
    }
    return Promise.resolve(new Response("{}", { status: 200 }));
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const adopted = (account: Record<string, unknown> = {}, kind = "full") => ({
  status: 200,
  body: { adopted: true, account, kind },
});

// ---- Pure selection -------------------------------------------------------------

describe("winner rule (pure)", () => {
  const row = (userId: string, extra: Record<string, unknown> = {}) =>
    ({
      userId,
      status: "connected",
      connectedAt: 1,
      lastCheckedAt: 1,
      ...extra,
    }) as never;

  test("usable first, then a full login, then newest connect, then newest check", () => {
    expect(
      migration.adoptionOrder([
        row("dead", { needsReconnect: true, credentialKind: "full" }),
        row("gone", { status: "disconnected", connectedAt: 99 }),
        row("token-new", { credentialKind: "legacy", connectedAt: 50 }),
        row("full-old", { credentialKind: "full", connectedAt: 10 }),
        row("full-new", { credentialKind: "full", connectedAt: 20 }),
        row("token-checked", {
          credentialKind: "legacy",
          connectedAt: 50,
          lastCheckedAt: 9,
        }),
        row(WORKSPACE, { credentialKind: "full", connectedAt: 100 }),
      ])
    ).toEqual(["full-new", "full-old", "token-checked", "token-new"]);
  });

  test("old API-key rows are found; a new workspace connection is kept", () => {
    const base = {
      organizationId: ORG,
      connectedAt: 1,
      lastCheckedAt: 1,
      health: "ok",
      status: "connected",
    };
    const plans = migration.planOrg([
      {
        ...base,
        _id: "1",
        userId: WORKSPACE,
        harnessId: "claude-code",
        scope: "workspace",
        preferred: false,
      },
      { ...base, _id: "2", userId: DANA, harnessId: "claude-code" },
      {
        ...base,
        _id: "3",
        userId: WORKSPACE,
        harnessId: "cursor",
        scope: "workspace",
      },
      { ...base, _id: "4", userId: SAM, harnessId: "cursor" },
      {
        ...base,
        _id: "5",
        userId: WORKSPACE,
        harnessId: "github-copilot",
        scope: "workspace",
      },
    ] as never);
    expect(plans).toEqual([
      {
        harnessId: "claude-code",
        legacyKey: true,
        workspaceLive: false,
        candidates: [DANA],
        memberUserIds: [DANA],
      },
      {
        harnessId: "cursor",
        legacyKey: false,
        workspaceLive: true,
        candidates: [SAM],
        memberUserIds: [SAM],
      },
    ]);
  });
});

// ---- Whole runs -----------------------------------------------------------------

describe("adoptOrg", () => {
  test("the best usable connection wins; the rest are deleted", async () => {
    await connection(DANA, { credentialKind: "legacy", connectedAt: 30 });
    await connection(SAM, {
      credentialKind: "full",
      connectedAt: 20,
      plan: "max",
      defaultModelId: "claude-sonnet-5-5",
    });
    await connection(OLA, { credentialKind: "full", needsReconnect: true });
    adoptAnswers[SAM] = adopted({ plan: "max", email: "sam@x.dev" });
    const outcomes = await run(migration.adoptOrg, { organizationId: ORG });
    expect(outcomes).toEqual([
      { harnessId: "claude-code", outcome: "adopted", winnerUserId: SAM },
    ]);
    expect(workerCalls.map((call) => call.body)).toEqual([
      {
        organizationId: ORG,
        userId: WORKSPACE,
        fromUserId: SAM,
        harnessId: "claude-code",
      },
    ]);
    expect(rows("harnessConnections")).toEqual([
      expect.objectContaining({
        userId: WORKSPACE,
        scope: "workspace",
        addedByUserId: SAM,
        credentialKind: "full",
        plan: "max",
        accountEmail: "sam@x.dev",
        defaultModelId: "claude-sonnet-5-5",
        connectedAt: 20,
        status: "connected",
      }),
    ]);
    expect(
      scheduledNamed("harnessMigration:purgeMembers").map((job) => job.args)
    ).toEqual([
      { organizationId: ORG, harnessId: "claude-code", userIds: [DANA, OLA] },
    ]);
    expect(scheduledNamed("harnessMigration:repointSessions")).toHaveLength(1);
  });

  test("a member with nothing to move is skipped for the next best", async () => {
    await connection(DANA, { credentialKind: "full", connectedAt: 30 });
    await connection(SAM, { credentialKind: "full", connectedAt: 20 });
    // Dana: 404 (nothing at either end, the default answer).
    adoptAnswers[SAM] = adopted();
    const outcomes = await run<{ winnerUserId?: string }[]>(
      migration.adoptOrg,
      { organizationId: ORG }
    );
    expect(outcomes[0]?.winnerUserId).toBe(SAM);
    expect(workerCalls.map((call) => call.body.fromUserId)).toEqual([
      DANA,
      SAM,
    ]);
  });

  test("a failed adopt leaves the harness untouched; a re-run finishes it", async () => {
    await connection(DANA, { credentialKind: "full" });
    await connection(SAM, { credentialKind: "legacy" });
    adoptAnswers[DANA] = {
      status: 409,
      body: { error: { code: "busy", message: "Refreshing; try later." } },
    };
    const first = await run<{ outcome: string }[]>(migration.adoptOrg, {
      organizationId: ORG,
    });
    expect(first.map((row) => row.outcome)).toEqual(["failed"]);
    expect(rows("harnessConnections").map((row) => row.userId)).toEqual([
      DANA,
      SAM,
    ]);
    expect(scheduled).toEqual([]);

    // The runtime moved it on a call whose answer was lost: a repeat
    // answers `adopted: false` and Dana still wins.
    adoptAnswers[DANA] = {
      status: 200,
      body: {
        adopted: false,
        kind: "full",
        account: { plan: "pro" },
        sourceUserId: DANA,
      },
    };
    const second = await run(migration.adoptOrg, { organizationId: ORG });
    expect(second).toEqual([
      { harnessId: "claude-code", outcome: "adopted", winnerUserId: DANA },
    ]);
    expect(rows("harnessConnections")).toEqual([
      expect.objectContaining({
        userId: WORKSPACE,
        addedByUserId: DANA,
        plan: "pro",
      }),
    ]);
    // Idempotent: nothing left to do.
    workerCalls.length = 0;
    expect(await run(migration.adoptOrg, { organizationId: ORG })).toEqual([]);
    expect(workerCalls).toEqual([]);
  });

  test("a repeat answer wins only for the member whose credential it is", async () => {
    // An earlier run moved Sam's credential (Dana had none then); Dana's
    // vault is still empty, so her repeat answer names Sam.
    await connection(DANA, { credentialKind: "full", connectedAt: 30 });
    await connection(SAM, { credentialKind: "full", connectedAt: 20 });
    const repeat = (sourceUserId?: string) => ({
      status: 200,
      body: {
        adopted: false,
        kind: "full",
        ...(sourceUserId ? { sourceUserId } : {}),
      },
    });
    adoptAnswers[DANA] = repeat(SAM);
    adoptAnswers[SAM] = repeat(SAM);
    expect(await run(migration.adoptOrg, { organizationId: ORG })).toEqual([
      { harnessId: "claude-code", outcome: "adopted", winnerUserId: SAM },
    ]);
    expect(rows("harnessConnections")).toEqual([
      expect.objectContaining({ userId: WORKSPACE, addedByUserId: SAM }),
    ]);
  });

  test("a repeat naming a member without a usable row still attributes it to them", async () => {
    await connection(DANA, { credentialKind: "full" });
    adoptAnswers[DANA] = {
      status: 200,
      body: {
        adopted: false,
        kind: "full",
        account: { plan: "max" },
        sourceUserId: "user_gone",
      },
    };
    expect(await run(migration.adoptOrg, { organizationId: ORG })).toEqual([
      {
        harnessId: "claude-code",
        outcome: "adopted",
        winnerUserId: "user_gone",
      },
    ]);
    expect(rows("harnessConnections")).toEqual([
      expect.objectContaining({
        userId: WORKSPACE,
        addedByUserId: "user_gone",
        plan: "max",
        credentialKind: "full",
      }),
    ]);
  });

  test("a repeat that names nobody (older runtime) leaves the harness untouched", async () => {
    await connection(DANA, { credentialKind: "full" });
    adoptAnswers[DANA] = { status: 200, body: { adopted: false } };
    const outcomes = await run<{ outcome: string }[]>(migration.adoptOrg, {
      organizationId: ORG,
    });
    expect(outcomes.map((row) => row.outcome)).toEqual(["failed"]);
    expect(rows("harnessConnections").map((row) => row.userId)).toEqual([DANA]);
  });

  test("an old API key is deleted in the runtime first, then replaced", async () => {
    await connection(WORKSPACE, { scope: "workspace", preferred: true });
    await connection(DANA, { credentialKind: "full" });
    adoptAnswers[DANA] = adopted();
    await run(migration.adoptOrg, { organizationId: ORG });
    // (Another test file may replace disconnectRequest with a fake, so only
    // the adopt call is certain to reach this fetch stub.)
    const paths = workerCalls.map((call) => call.path);
    expect(paths.at(-1)).toBe("/connection/adopt");
    const disconnect = workerCalls.find(
      (call) => call.path === "/connection/disconnect"
    );
    if (disconnect) {
      expect(paths).toEqual(["/connection/disconnect", "/connection/adopt"]);
      expect(disconnect.body).toMatchObject({ userId: WORKSPACE });
    }
    const [row] = rows("harnessConnections");
    expect(rows("harnessConnections")).toHaveLength(1);
    expect(row).toMatchObject({ userId: WORKSPACE, addedByUserId: DANA });
    expect(row?.preferred).toBeUndefined();
  });

  test("no usable connection: member rows go, the workspace reads not connected", async () => {
    await connection(DANA, { needsReconnect: true, credentialKind: "full" });
    const outcomes = await run(migration.adoptOrg, { organizationId: ORG });
    expect(outcomes).toEqual([{ harnessId: "claude-code", outcome: "none" }]);
    expect(workerCalls).toEqual([]);
    expect(rows("harnessConnections")).toEqual([]);
    expect(
      scheduledNamed("harnessMigration:purgeMembers").map((job) => job.args)
    ).toEqual([
      { organizationId: ORG, harnessId: "claude-code", userIds: [DANA] },
    ]);
  });

  test("a workspace connection made after the deploy is kept", async () => {
    await connection(WORKSPACE, {
      scope: "workspace",
      credentialKind: "full",
      addedByUserId: OLA,
    });
    await connection(DANA, { credentialKind: "full" });
    const outcomes = await run(migration.adoptOrg, { organizationId: ORG });
    expect(outcomes).toEqual([{ harnessId: "claude-code", outcome: "kept" }]);
    expect(workerCalls).toEqual([]);
    expect(rows("harnessConnections")).toEqual([
      expect.objectContaining({ userId: WORKSPACE, addedByUserId: OLA }),
    ]);
  });
});

describe("finishing touches", () => {
  test("open member sign-ins from before the run are cancelled", async () => {
    const attempt = (createdAt: number) =>
      db.insert("harnessLoginAttempts", {
        organizationId: ORG,
        userId: DANA,
        harnessId: "claude-code",
        status: "awaiting-user",
        expiresAt: 10_000,
        createdAt,
        updatedAt: createdAt,
      });
    const old = await attempt(5);
    const fresh = await attempt(500);
    await run(migration.finishAdopt, {
      organizationId: ORG,
      harnessId: "claude-code",
      cutoff: 100,
    });
    const status = (id: string) =>
      rows("harnessLoginAttempts").find((row) => row._id === id)?.status;
    expect(status(old)).toBe("cancelled");
    expect(status(fresh)).toBe("awaiting-user");
  });

  test("live sessions are re-pointed to the workspace identity", async () => {
    const session = (extra: Record<string, unknown>) =>
      db.insert("sessions", {
        organizationId: ORG,
        harnessId: "claude-code",
        state: "running",
        runAsUserId: DANA,
        updatedAt: 1,
        ...extra,
      });
    const live = await session({});
    const ended = await session({ state: "finished" });
    const other = await session({ harnessId: "cursor" });
    await run(migration.repointSessions, {
      organizationId: ORG,
      harnessId: "claude-code",
    });
    const runAs = (id: string) =>
      rows("sessions").find((row) => row._id === id)?.runAsUserId;
    expect(runAs(live)).toBe(WORKSPACE);
    expect(runAs(ended)).toBe(DANA);
    expect(runAs(other)).toBe(DANA);
  });

  test("start schedules each workspace once", async () => {
    await connection(DANA);
    await connection(SAM);
    await db.insert("harnessConnections", {
      organizationId: "org_2",
      userId: WORKSPACE,
      scope: "workspace",
      harnessId: "cursor",
      status: "connected",
      connectedAt: 1,
      lastCheckedAt: 1,
      health: "ok",
    });
    await db.insert("harnessConnections", {
      organizationId: "org_3",
      userId: OLA,
      harnessId: "cursor",
      status: "connected",
      connectedAt: 1,
      lastCheckedAt: 1,
      health: "ok",
    });
    expect(await run(migration.start, { cutoff: 7 })).toEqual({
      scheduled: 2,
      done: true,
    });
    expect(
      scheduledNamed("harnessMigration:adoptOrg").map((job) => job.args)
    ).toEqual([
      { organizationId: ORG, cutoff: 7 },
      { organizationId: "org_3", cutoff: 7 },
    ]);
    expect(await run(migration.pending)).toEqual([ORG, "org_3"]);
    // A workspace already scheduled on the previous page isn't again.
    scheduled = [];
    await run(migration.start, { cutoff: 7, lastOrganizationId: ORG });
    expect(
      scheduledNamed("harnessMigration:adoptOrg").map(
        (job) => job.args.organizationId
      )
    ).toEqual(["org_3"]);
  });
});
