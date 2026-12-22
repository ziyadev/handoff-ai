import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// The session watchdog (sessionWatchdog.sweep, cron): a session stuck in
// `starting` is started again twice, then failed. Queued sessions, fresh
// ones and sessions of closed threads are left alone. Handlers run against
// an in-memory db; scheduled functions are queued; the runtime Worker and
// GitHub are faked.

const ORG = "org_1";
const DANA = "user_dana";
const WORKSPACE = "workspace";

const MEMBER_ROWS = [
  {
    memberId: "m1",
    userId: DANA,
    role: "owner",
    createdAt: 1,
    name: "Dana Lee",
    email: "dana@example.com",
    image: null,
  },
];

const active = () => ({
  userId: DANA,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"], member: ["manage"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const realGithub = await import("../convex/github");
mock.module("../convex/github", () => ({
  ...realGithub,
  requireGithubAppConfig: () => ({ appId: "1", privateKey: "k" }),
  installationToken: () => Promise.resolve("ghs_test"),
}));

const realWorker = await import("../convex/harnessWorker");
mock.module("../convex/harnessWorker", () => ({
  ...realWorker,
  workerConfigured: () => true,
  requirePlanModeSupport: () => Promise.resolve(),
  startRunRequest: (_identity: unknown, body: { sessionId: string }) =>
    Promise.resolve({ runnerName: `session:${body.sessionId}` }),
}));

const realWorkerMcp = await import("../convex/workerMcp");
mock.module("../convex/workerMcp", () => ({
  ...realWorkerMcp,
  workerMcpForSession: () => Promise.resolve({ servers: [], names: [] }),
}));

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const threadRuns = await import("../convex/threadRuns");
const sessions = await import("../convex/sessions");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const threadSummaries = await import("../convex/threadSummaries");
const workerReports = await import("../convex/workerReports");
const harnesses = await import("../convex/harnesses");
const sessionWatchdog = await import("../convex/sessionWatchdog");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  threadRuns,
  sessions,
  orchestratorWake,
  orchestratorRuntime,
  threadSummaries,
  workerReports,
  harnesses,
};

type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

const handlerOf = (name: string): Handler => {
  const [module = "", fn = ""] = name.split(":");
  const registered = MODULES[module]?.[fn] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

const isRateLimitCall = (args: unknown) =>
  (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
  undefined;
const isListMembers = (args: unknown) => {
  const keys = Object.keys((args ?? {}) as object);
  return keys.length === 1 && keys[0] === "organizationId";
};

const callRef = (ref: unknown, args: unknown) => {
  if (isRateLimitCall(args)) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  if (isListMembers(args)) {
    return Promise.resolve(MEMBER_ROWS);
  }
  return handlerOf(getFunctionName(ref as never))(ctx, args);
};

const makeCtx = (fakeDb: FakeDb) => {
  Object.assign(fakeDb, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  return {
    db: fakeDb,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
    },
  };
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];
const scheduledNamed = (name: string) =>
  scheduled.filter((job) => job.name === name);
const sessionRow = (id: string) => {
  const row = rows("sessions").find((session) => session._id === id);
  if (!row) {
    throw new Error(`missing session ${id}`);
  }
  return row;
};
const wakes = (kind: string) =>
  rows("orchestratorEvents").filter((event) => event.kind === kind);
/** Dana's thread with a running fixer session on the workspace connection. */
const runningWorker = async () => {
  await db.insert("harnessConnections", {
    organizationId: ORG,
    userId: WORKSPACE,
    scope: "workspace",
    credentialKind: "full",
    addedByUserId: DANA,
    harnessId: "claude-code",
    status: "connected",
    connectedAt: 1,
    lastCheckedAt: 1,
    health: "ok",
  });
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });
  const installationId = await db.insert("githubInstallations", {
    installationId: 4242,
  });
  const repositoryId = await db.insert("repositories", {
    organizationId: ORG,
    installationId,
    githubRepoId: 2,
    owner: "acme",
    name: "shop",
    fullName: "acme/shop",
    defaultBranch: "main",
    private: true,
    htmlUrl: "https://github.com/acme/shop",
    cloneUrl: "https://github.com/acme/shop.git",
    addedBy: DANA,
    addedAt: 1,
    updatedAt: 1,
    sandboxSize: "small",
  });
  const fixer = rows("agentRoles").find((row) => row.slug === "fixer");
  if (!fixer) {
    throw new Error("the seeded team has no fixer role");
  }
  db.patch("agentRoles", fixer._id, {
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
  });
  const { sessionId, agentKey } = await run<{
    agentKey: string;
    sessionId: string;
  }>(threadOps.delegate, {
    threadId,
    roleSlug: "fixer",
    summary: "Fix the checkout bug.",
    task: "Fix the checkout bug.",
    repositoryId,
  });
  await handlerOf("threadRuns:startSessionRun")(ctx, { sessionId });
  await callback(sessionId, { event: "started" });
  scheduled = [];
  return { threadId, sessionId, agentKey };
};

const callback = async (sessionId: string, body: Record<string, unknown>) =>
  await run<string>(sessions.applyRunEvent, {
    organizationId: ORG,
    userId: sessionRow(sessionId).runAsUserId,
    sessionId,
    ...body,
  });

beforeEach(() => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
});

const MINUTE = 60_000;

/** A delegated fixer session whose start never got through, `ageMs` old. */
const stuckSession = async (ageMs: number) => {
  const { sessionId, threadId } = await runningWorker();
  await db.patch("sessions", sessionId, {
    state: "starting",
    runnerName: undefined,
    updatedAt: Date.now() - ageMs,
  });
  return { sessionId, threadId };
};

type Answer = Record<string, unknown>;

/** Runs the sweep, then answers each scheduled check like the runtime would. */
const sweep = async (answer: Answer = { kind: "unsupported" }) => {
  scheduled = [];
  await run(sessionWatchdog.sweep);
  const checks = scheduledNamed("sessionWatchdog:check");
  await Promise.all(
    checks.map((job) =>
      run(sessionWatchdog.reconcile, {
        sessionId: job.args.sessionId,
        seenUpdatedAt: job.args.seenUpdatedAt,
        status: answer,
      })
    )
  );
};

const restarts = (sessionId: string) =>
  scheduledNamed("threadRuns:startSessionRun").filter(
    (job) => job.args.sessionId === sessionId
  );

describe("sessions stuck in starting", () => {
  test("restarted twice, then failed (and stopped)", async () => {
    const { sessionId } = await stuckSession(4 * MINUTE);
    await sweep();
    expect(restarts(sessionId)).toHaveLength(1);
    expect(sessionRow(sessionId)).toMatchObject({
      state: "starting",
      startAttempts: 1,
    });
    // Fresh again: the next sweep waits for it to go quiet.
    await sweep();
    expect(restarts(sessionId)).toEqual([]);
    await db.patch("sessions", sessionId, {
      updatedAt: Date.now() - 4 * MINUTE,
    });
    await sweep();
    expect(sessionRow(sessionId).startAttempts).toBe(2);
    await db.patch("sessions", sessionId, {
      updatedAt: Date.now() - 4 * MINUTE,
    });
    await sweep();
    expect(restarts(sessionId)).toEqual([]);
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      error: "The run did not start after 3 attempts.",
    });
    expect(scheduledNamed("threadRuns:stopRun")).toHaveLength(1);
    expect(wakes("worker-failed")).toHaveLength(1);
  });

  test("a retried start is accepted by claimRun", async () => {
    const { sessionId } = await stuckSession(4 * MINUTE);
    await sweep();
    await handlerOf("threadRuns:startSessionRun")(ctx, { sessionId });
    expect(sessionRow(sessionId).runnerName).toBe(`session:${sessionId}`);
  });

  test("a runner the runtime accepted is not restarted, only counted", async () => {
    const { sessionId } = await stuckSession(4 * MINUTE);
    await db.patch("sessions", sessionId, {
      runnerName: `session:${sessionId}`,
    });
    await sweep();
    expect(restarts(sessionId)).toEqual([]);
    expect(sessionRow(sessionId)).toMatchObject({
      state: "starting",
      startAttempts: 1,
      runnerName: `session:${sessionId}`,
    });
  });

  test("queued, fresh and closed-thread sessions are skipped", async () => {
    const queued = await stuckSession(4 * MINUTE);
    await db.patch("sessions", queued.sessionId, { queuedAt: 1 });
    const fresh = await stuckSession(MINUTE);
    const closed = await stuckSession(4 * MINUTE);
    await db.patch("threads", closed.threadId, {
      status: "done",
      closedAt: 1,
    });
    await sweep();
    expect(scheduledNamed("threadRuns:startSessionRun")).toEqual([]);
    for (const { sessionId } of [queued, fresh, closed]) {
      expect(sessionRow(sessionId).startAttempts).toBeUndefined();
    }
  });

  test("running sessions are left alone", async () => {
    const { sessionId } = await runningWorker();
    await db.patch("sessions", sessionId, {
      updatedAt: Date.now() - 60 * MINUTE,
    });
    await sweep();
    expect(sessionRow(sessionId)).toMatchObject({ state: "running" });
    expect(sessionRow(sessionId).startAttempts).toBeUndefined();
  });
});

const runtimeState = (overrides: Answer = {}): Answer => ({
  kind: "status",
  status: "running",
  turns: 1,
  queueLength: 0,
  inFlight: true,
  active: true,
  lastActivityAt: Date.now(),
  outbox: { pending: 0, lastSeq: 0 },
  ...overrides,
});

/** A worker whose `running` session went quiet for 20 minutes. */
const silentSession = async () => {
  const worker = await runningWorker();
  await db.patch("sessions", worker.sessionId, {
    updatedAt: Date.now() - 20 * MINUTE,
  });
  return worker;
};

const reconcile = async (
  sessionId: string,
  status: Answer,
  extra: Answer = {}
) => {
  scheduled = [];
  await run(sessionWatchdog.reconcile, {
    sessionId,
    seenUpdatedAt: sessionRow(sessionId).updatedAt,
    status,
    ...extra,
  });
};

describe("sweep of silent running sessions", () => {
  test("schedules staggered checks, skipping fresh, human and remote-control ones", async () => {
    const silent = await silentSession();
    const fresh = await runningWorker();
    const human = await silentSession();
    await db.patch("sessions", human.sessionId, {
      driver: { kind: "human", userId: DANA },
    });
    const remote = await silentSession();
    await db.patch("sessions", remote.sessionId, {
      remoteControl: { status: "active" },
    });
    scheduled = [];
    await run(sessionWatchdog.sweep);
    const checks = scheduledNamed("sessionWatchdog:check");
    expect(checks.map((job) => job.args.sessionId)).toEqual([silent.sessionId]);
    expect(fresh.sessionId).not.toBe(silent.sessionId);
  });
});

describe("reconcile of a silent running session", () => {
  test("1: a runtime without the route is noted, never failed", async () => {
    const { sessionId } = await silentSession();
    await reconcile(sessionId, { kind: "unsupported" });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "running",
      watchdog: { note: "runtime has no status route" },
    });
  });

  test("2: an active turn only refreshes the check and clears unreachable", async () => {
    const { sessionId } = await silentSession();
    await db.patch("sessions", sessionId, {
      watchdog: { checkedAt: 1, unreachableSince: 5 },
    });
    await reconcile(sessionId, runtimeState());
    const row = sessionRow(sessionId);
    expect(row.state).toBe("running");
    expect(row.watchdog).not.toHaveProperty("unreachableSince");
  });

  test("3: pending outbox schedules a flush check, at most 3 rounds", async () => {
    const { sessionId } = await silentSession();
    const pending = runtimeState({
      active: false,
      status: "idle",
      outbox: { pending: 2, lastSeq: 4 },
    });
    await reconcile(sessionId, pending);
    const [job] = scheduledNamed("sessionWatchdog:check");
    expect(job?.args).toMatchObject({ flush: true, flushRound: 1 });
    await reconcile(sessionId, pending, { flushRound: 3 });
    expect(scheduledNamed("sessionWatchdog:check")).toEqual([]);
  });

  test("4: a lost turn-finished is applied exactly once", async () => {
    const { sessionId } = await silentSession();
    const lastTerminal = {
      organizationId: ORG,
      userId: sessionRow(sessionId).runAsUserId,
      sessionId,
      event: "turn-finished",
      seq: 7,
      result: { text: "All done.", pushed: false },
    };
    const status = runtimeState({
      active: false,
      status: "idle",
      lastTerminal,
    });
    await reconcile(sessionId, status);
    expect(sessionRow(sessionId).state).toBe("waiting");
    expect(rows("sessionRunSeqs")).toMatchObject([{ sessionId, seq: 7 }]);
    const wakeCount = rows("orchestratorEvents").length;
    const items = rows("sessionItems").length;
    await db.patch("sessions", sessionId, { state: "running" });
    await reconcile(sessionId, status);
    expect(sessionRow(sessionId).state).toBe("running");
    expect(rows("orchestratorEvents")).toHaveLength(wakeCount);
    expect(rows("sessionItems")).toHaveLength(items);
  });

  test("5: an idle runtime is acted on at the second sweep only", async () => {
    const { sessionId, agentKey } = await silentSession();
    const idle = runtimeState({ active: false, status: "idle" });
    await reconcile(sessionId, idle);
    expect(sessionRow(sessionId)).toMatchObject({
      state: "running",
      watchdog: { note: "idle-mismatch" },
    });
    expect(wakes("worker-failed")).toHaveLength(0);
    await reconcile(sessionId, idle);
    expect(sessionRow(sessionId).state).toBe("waiting");
    const [wake] = wakes("worker-failed");
    expect(JSON.stringify(wake)).toContain(`@${agentKey} never received`);
    const agent = rows("threadAgents").find((row) => row.key === agentKey);
    expect(agent?.status).toBe("error");
  });

  test("5: an intervening active turn resets the idle marker", async () => {
    const { sessionId } = await silentSession();
    const idle = runtimeState({ active: false, status: "idle" });
    await reconcile(sessionId, idle);
    await reconcile(sessionId, runtimeState());
    await reconcile(sessionId, idle);
    expect(sessionRow(sessionId).state).toBe("running");
    expect(wakes("worker-failed")).toHaveLength(0);
  });

  test("6: a stopped runtime without a report fails the session", async () => {
    const { sessionId } = await silentSession();
    await reconcile(
      sessionId,
      runtimeState({ active: false, status: "stopped" })
    );
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      error: "The run stopped in the runtime without reporting.",
    });
  });

  test("7: a missing run fails at the second sweep; active resets it", async () => {
    const { sessionId } = await silentSession();
    await reconcile(sessionId, { kind: "missing" });
    expect(sessionRow(sessionId).state).toBe("running");
    await reconcile(sessionId, runtimeState());
    await reconcile(sessionId, { kind: "missing" });
    expect(sessionRow(sessionId).state).toBe("running");
    await reconcile(sessionId, { kind: "missing" });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      error: "The run was lost in the harness runtime.",
    });
  });

  test("8: unreachable fails only after 20 minutes", async () => {
    const { sessionId } = await silentSession();
    await reconcile(sessionId, { kind: "unreachable", error: "down" });
    const since = sessionRow(sessionId).watchdog as {
      unreachableSince: number;
    };
    expect(since.unreachableSince).toBeGreaterThan(0);
    expect(sessionRow(sessionId).state).toBe("running");
    await db.patch("sessions", sessionId, {
      watchdog: {
        checkedAt: Date.now(),
        unreachableSince: Date.now() - 21 * MINUTE,
      },
    });
    await reconcile(sessionId, { kind: "unreachable", error: "down" });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      error: "The harness runtime has been unreachable for 20 minutes.",
    });
  });

  test("8: an unreachable mark from before the session moved is not counted", async () => {
    const { sessionId } = await silentSession();
    // One timed-out check long ago; callbacks moved the session since.
    await db.patch("sessions", sessionId, {
      watchdog: {
        checkedAt: Date.now() - 5 * 60 * MINUTE,
        unreachableSince: Date.now() - 5 * 60 * MINUTE,
      },
    });
    await reconcile(sessionId, { kind: "unreachable", error: "down" });
    const row = sessionRow(sessionId);
    expect(row.state).toBe("running");
    const { unreachableSince } = row.watchdog as { unreachableSince: number };
    expect(unreachableSince).toBeGreaterThan(Date.now() - MINUTE);
  });

  test("7: a missing note from before the session moved is a first sighting", async () => {
    const { sessionId } = await silentSession();
    await db.patch("sessions", sessionId, {
      watchdog: { checkedAt: Date.now() - 60 * MINUTE, note: "missing" },
    });
    await reconcile(sessionId, { kind: "missing" });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "running",
      watchdog: { note: "missing" },
    });
  });

  test("3: a terminal is not replayed while callbacks are still pending", async () => {
    const { sessionId } = await silentSession();
    const pending = runtimeState({
      active: false,
      status: "idle",
      outbox: { pending: 2, lastSeq: 9 },
      lastTerminal: {
        organizationId: ORG,
        userId: sessionRow(sessionId).runAsUserId,
        sessionId,
        event: "turn-finished",
        seq: 9,
        result: { text: "All done.", pushed: false },
      },
    });
    await reconcile(sessionId, pending, { flushRound: 3 });
    const row = sessionRow(sessionId);
    expect(row.state).toBe("running");
    expect(rows("sessionRunSeqs").map((item) => item.seq)).not.toContain(9);
    expect(row.watchdog).not.toHaveProperty("note");
  });

  test("a session that moved since the sweep is left alone", async () => {
    const { sessionId } = await silentSession();
    await run(sessionWatchdog.reconcile, {
      sessionId,
      seenUpdatedAt: sessionRow(sessionId).updatedAt - 1,
      status: { kind: "missing" },
    });
    expect(sessionRow(sessionId).watchdog).toBeUndefined();
  });

  test("a session that moved has its old marks cleared", async () => {
    const { sessionId } = await silentSession();
    await db.patch("sessions", sessionId, {
      watchdog: { checkedAt: 1, unreachableSince: 1, note: "missing" },
    });
    await run(sessionWatchdog.reconcile, {
      sessionId,
      seenUpdatedAt: sessionRow(sessionId).updatedAt - 1,
      status: { kind: "unreachable", error: "down" },
    });
    expect(sessionRow(sessionId).watchdog).toBeUndefined();
    expect(sessionRow(sessionId).state).toBe("running");
  });

  test("a starting session the runtime knows gets its runner name", async () => {
    const { sessionId } = await stuckSession(4 * MINUTE);
    await sweep(runtimeState());
    expect(sessionRow(sessionId)).toMatchObject({
      state: "starting",
      runnerName: `session:${sessionId}`,
    });
    expect(restarts(sessionId)).toEqual([]);
  });
});

describe("statusRunRequest", () => {
  const identity = { organizationId: ORG, userId: DANA };
  const run_ = { runnerName: "session:x", sessionId: "x" };
  const original = globalThis.fetch;
  const respond = (code: number, payload: unknown) => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(JSON.stringify(payload), { status: code })
      )) as unknown as typeof fetch;
  };
  const request = async () => {
    process.env.HARNESS_WORKER_URL = "https://worker.test";
    process.env.SERVICE_SECRET = "secret";
    try {
      return await realWorker.statusRunRequest(identity, run_);
    } finally {
      globalThis.fetch = original;
    }
  };
  const body = {
    exists: true,
    status: "idle",
    turns: 2,
    queueLength: 0,
    inFlight: false,
    active: false,
    lastActivityAt: 10,
    outbox: { pending: 0, lastSeq: 3 },
  };

  test("parses each answer kind", async () => {
    respond(200, body);
    expect(await request()).toMatchObject({ kind: "status", status: "idle" });
    respond(200, { exists: false });
    expect(await request()).toEqual({ kind: "missing" });
    respond(404, { error: "not found" });
    expect(await request()).toEqual({ kind: "unsupported" });
    respond(500, { error: "boom" });
    expect(await request()).toMatchObject({ kind: "unreachable" });
  });

  test("a malformed body is unreachable", async () => {
    respond(200, { ...body, outbox: { pending: "x" } });
    expect(await request()).toMatchObject({ kind: "unreachable" });
    respond(200, { ...body, status: "napping" });
    expect(await request()).toMatchObject({ kind: "unreachable" });
    respond(200, "nope");
    expect(await request()).toMatchObject({ kind: "unreachable" });
  });
});
