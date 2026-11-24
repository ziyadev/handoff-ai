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

const sweep = async () => {
  scheduled = [];
  await run(sessionWatchdog.sweep);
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
