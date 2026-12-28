import { beforeEach, describe, expect, mock, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Every worker run uses the workspace's one harness connection (runAs.ts):
// whoever asked for it, there is no fallback to a member's own login, and
// without a usable workspace connection the run is blocked. Also: who may
// change the connection (`harness:manage`), the connector leaving, and runs
// stopped by a rejected login or a usage limit. Handlers run against an
// in-memory db; `viewer` is the signed-in member, Better Auth's member list
// is `members`, scheduled functions are queued and run by hand, and the
// runtime Worker / GitHub are faked.

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";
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
  {
    memberId: "m2",
    userId: SAM,
    role: "member",
    createdAt: 2,
    name: "Sam Ortiz",
    email: "sam@example.com",
    image: null,
  },
];

let viewer = DANA;
let members = MEMBER_ROWS;
/** Whether the viewer holds `harness:manage` (requirePermission). */
let managesHarnesses = true;

const active = () => ({
  userId: viewer,
  access: { organization: { id: ORG } },
  permissions: {
    thread: ["create", "handoff"],
    member: ["manage"],
  },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: (_ctx: unknown, permissions: { harness?: string[] }) =>
    permissions.harness && !managesHarnesses
      ? Promise.reject(
          new ConvexError({
            code: "forbidden",
            message: "You don't have permission to do that.",
          })
        )
      : Promise.resolve(active()),
}));

const realGithub = await import("../convex/github");
mock.module("../convex/github", () => ({
  ...realGithub,
  requireGithubAppConfig: () => ({ appId: "1", privateKey: "k" }),
  installationToken: () => Promise.resolve("ghs_test"),
}));

/** Identities the fake runtime was asked to start a run as. */
const started: { organizationId: string; userId: string }[] = [];
/** The fake runtime refuses disconnects. */
let disconnectFails = false;
/** Identities + harnesses the fake runtime was asked to disconnect. */
const disconnected: {
  harnessId: string;
  organizationId: string;
  userId: string;
}[] = [];
const realWorker = await import("../convex/harnessWorker");
mock.module("../convex/harnessWorker", () => ({
  ...realWorker,
  workerConfigured: () => true,
  requirePlanModeSupport: () => Promise.resolve(),
  startRunRequest: (identity: { organizationId: string; userId: string }) => {
    started.push(identity);
    return Promise.resolve({ runnerName: `runner-${started.length}` });
  },
  disconnectRequest: (
    identity: { organizationId: string; userId: string },
    harnessId: string
  ) => {
    if (disconnectFails) {
      return Promise.reject(new Error("runtime unreachable"));
    }
    disconnected.push({ ...identity, harnessId });
    return Promise.resolve();
  },
}));

const realWorkerMcp = await import("../convex/workerMcp");
mock.module("../convex/workerMcp", () => ({
  ...realWorkerMcp,
  workerMcpForSession: () => Promise.resolve({ servers: [], names: [] }),
}));

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const threadAttention = await import("../convex/threadAttention");
const threadRuns = await import("../convex/threadRuns");
const sessions = await import("../convex/sessions");
const sessionQueue = await import("../convex/sessionQueue");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const threadSummaries = await import("../convex/threadSummaries");
const workerReports = await import("../convex/workerReports");
const harnessCleanup = await import("../convex/harnessCleanup");
const auditLog = await import("../convex/auditLog");
const harnesses = await import("../convex/harnesses");
const threadCore = await import("../convex/threadCore");
const { resolveRunAs, blockedMessage, SIGN_IN_WAKE_NOTE } = await import(
  "../convex/runAs"
);
const { parseRunEvent } = await import("../convex/runProtocol");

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
  harnessCleanup,
  harnesses,
  auditLog,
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
    return Promise.resolve(members);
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
const threadRow = (id: string) => {
  const row = rows("threads").find((thread) => thread._id === id);
  if (!row) {
    throw new Error(`missing thread ${id}`);
  }
  return row;
};
const connectionItems = () =>
  rows("inboxItems").filter((item) => item.kind === "connection");

const errorText = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      return (error.data as { message: string }).message;
    }
    return (error as Error).message;
  }
  throw new Error("expected an error");
};

/** A member's own connected Claude row (from before the workspace connection). */
const connect = (userId: string, extra: Record<string, unknown> = {}) =>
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

/** The workspace's Claude connection (connected by Dana unless `extra` says). */
const connectWorkspace = (extra: Record<string, unknown> = {}) =>
  connect(WORKSPACE, {
    scope: "workspace",
    credentialKind: "full",
    addedByUserId: DANA,
    ...extra,
  });

const workspaceRow = () =>
  rows("harnessConnections").find((row) => row.userId === WORKSPACE);

/** Dana opens a thread; the seeded fixer runs on Claude Agent. */
const setup = async () => {
  viewer = DANA;
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });
  scheduled = [];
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
  const delegate = (task = "Fix the checkout bug.") =>
    run<{
      agentKey: string;
      followUp: boolean;
      retry?: boolean;
      sessionId: string;
    }>(threadOps.delegate, {
      threadId,
      roleSlug: "fixer",
      summary: task,
      task,
      repositoryId,
    });
  return { threadId, delegate };
};

/** Runs the queued start of `sessionId` (threadRuns.startSessionRun). */
const start = async (sessionId: string) => {
  scheduled = scheduled.filter(
    (job) =>
      !(
        job.name === "threadRuns:startSessionRun" &&
        job.args.sessionId === sessionId
      )
  );
  await handlerOf("threadRuns:startSessionRun")(ctx, { sessionId });
};

const say = (threadId: string, userId: string, body: string) => {
  viewer = userId;
  return run(threads.sendMessage, { threadId, body });
};

const finishTurn = async (sessionId: string, costUsd = 0) => {
  await sleep(2);
  await run(sessions.applyRunEvent, {
    organizationId: ORG,
    userId: sessionRow(sessionId).runAsUserId,
    sessionId,
    event: "turn-finished",
    result: { text: "Fixed it.", pushed: false, costUsd },
  });
};

beforeEach(() => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
  started.length = 0;
  disconnected.length = 0;
  disconnectFails = false;
  viewer = DANA;
  members = MEMBER_ROWS;
  managesHarnesses = true;
});

/** Runs an internal function's handler with the shared ctx. */
const act = (name: string, args: Record<string, unknown>) =>
  handlerOf(name)(ctx, args);

const workerEvents = (kind: string) =>
  rows("orchestratorEvents").filter((event) => event.kind === kind);

describe("run-as rule (pure)", () => {
  const row = (extra: Record<string, unknown> = {}) =>
    ({ status: "connected", scope: "workspace", ...extra }) as never;

  test("a usable workspace row runs; anything else blocks", () => {
    expect(resolveRunAs(row())).toEqual({ ok: true });
    expect(resolveRunAs(null)).toEqual({ ok: false, reason: "not_connected" });
    // A member's own row (no scope) never runs anything.
    expect(resolveRunAs(row({ scope: undefined }))).toEqual({
      ok: false,
      reason: "not_connected",
    });
    expect(resolveRunAs(row({ status: "disconnected" }))).toEqual({
      ok: false,
      reason: "not_connected",
    });
    expect(resolveRunAs(row({ needsReconnect: true }))).toEqual({
      ok: false,
      reason: "needs_reconnect",
    });
  });

  test("the blocked line names the harness, not a person", () => {
    expect(
      blockedMessage({ harnessId: "claude-code", reason: "not_connected" })
    ).toBe("Claude Agent isn't connected for this workspace.");
    expect(
      blockedMessage({ harnessId: "cursor", reason: "needs_reconnect" })
    ).toBe("Cursor needs to be reconnected.");
  });
});

describe("every run uses the workspace connection", () => {
  test("any member's request runs on it, and the view says so", async () => {
    await connectWorkspace();
    const { threadId, delegate } = await setup();
    const first = await delegate();
    await start(first.sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: WORKSPACE }]);
    expect(sessionRow(first.sessionId).runAsUserId).toBe(WORKSPACE);

    await say(threadId, SAM, "Another change, please.");
    await run(threadOps.stopWorker, { threadId, agentKey: first.agentKey });
    const second = await delegate("Another change.");
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(sessionRow(second.sessionId).requestedByUserId).toBe(SAM);
    await start(second.sessionId);
    expect(started).toEqual([
      { organizationId: ORG, userId: WORKSPACE },
      { organizationId: ORG, userId: WORKSPACE },
    ]);
    const views = await run<
      { _id: string; requestedBy: unknown; runAs: unknown }[]
    >(sessions.listForThread, { threadId });
    expect(views.find((view) => view._id === second.sessionId)).toMatchObject({
      runAs: { kind: "workspace" },
      requestedBy: { userId: SAM, name: "Sam Ortiz" },
    });
  });

  test("a signal thread (nobody asked) runs on it too", async () => {
    await connectWorkspace();
    const { threadId, delegate } = await setup();
    db.patch("threads", threadId, {
      actingUserId: undefined,
      createdBy: undefined,
    });
    const { sessionId } = await delegate();
    expect(sessionRow(sessionId).requestedByUserId).toBeUndefined();
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: WORKSPACE }]);
  });

  test("a member's own connection is never used: no workspace connection blocks", async () => {
    await connect(DANA);
    await connect(SAM);
    const { threadId, delegate } = await setup();
    await say(threadId, SAM, "Can someone take this?");
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(started).toEqual([]);
    const session = sessionRow(sessionId);
    expect(session).toMatchObject({
      state: "failed",
      errorCode: "needs_connection",
      error: "Claude Agent isn't connected for this workspace.",
    });
    expect(session.runAsUserId).toBeUndefined();
    // The requester and the members who can connect it (Dana, the owner).
    expect(
      connectionItems()
        .map((item) => item.userId)
        .sort()
    ).toEqual([DANA, SAM].sort());
    expect(workerEvents("worker-blocked")).toHaveLength(1);
    expect(workerEvents("worker-failed")).toHaveLength(0);
    expect(rows("memberSpend")).toEqual([]);
  });

  test("a workspace login that needs reconnecting blocks", async () => {
    await connectWorkspace({ needsReconnect: true });
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(started).toEqual([]);
    expect(sessionRow(sessionId)).toMatchObject({
      errorCode: "needs_connection",
      error: "Claude Agent needs to be reconnected.",
    });
  });

  test("a claim for anything but the workspace identity is refused", async () => {
    await connectWorkspace();
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    scheduled = [];
    expect(
      await run(threadRuns.claimRun, { sessionId, runAsUserId: DANA })
    ).toBe(false);
    expect(sessionRow(sessionId).runAsUserId).toBeUndefined();
    expect(scheduledNamed("threadRuns:startSessionRun")).toHaveLength(1);
    expect(
      await run(threadRuns.claimRun, { sessionId, runAsUserId: WORKSPACE })
    ).toBe(true);
  });

  test("once someone connects, Retry starts the blocked run", async () => {
    const { threadId, delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(sessionRow(sessionId).errorCode).toBe("needs_connection");
    await connectWorkspace();
    scheduled = [];
    viewer = SAM;
    await run(sessions.resume, { sessionId });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "starting",
      requestedByUserId: SAM,
    });
    expect(sessionRow(sessionId).errorCode).toBeUndefined();
    expect(threadRow(threadId).actingUserId).toBe(SAM);
    expect(connectionItems().every((item) => item.resolvedAt)).toBe(true);
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: WORKSPACE }]);
  });

  test("Retry moves a run that never started to a connected harness", async () => {
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(sessionRow(sessionId).errorCode).toBe("needs_connection");
    await connectWorkspace({ harnessId: "cursor" });
    await run(sessions.resume, { sessionId });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "starting",
      harnessId: "cursor",
      modelId: "default",
    });
    expect(
      rows("threadActivities").some((row) =>
        String(row.text).includes("on Cursor")
      )
    ).toBe(true);
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: WORKSPACE }]);
  });

  test("Retry keeps a harness the thread pinned, and blocks again", async () => {
    const { threadId, delegate } = await setup();
    const fixer = rows("agentRoles").find((row) => row.slug === "fixer");
    await db.insert("threadRoleOverrides", {
      organizationId: ORG,
      threadId,
      roleId: fixer?._id,
      harnessId: "claude-code",
      modelId: "claude-opus-5-5",
      setByKey: `user:${DANA}`,
      updatedAt: 1,
    });
    await connectWorkspace({ harnessId: "cursor" });
    const { sessionId } = await delegate();
    expect(sessionRow(sessionId).harnessId).toBe("claude-code");
    await start(sessionId);
    expect(sessionRow(sessionId).errorCode).toBe("needs_connection");
    expect(String(workerEvents("worker-blocked")[0]?.text)).toContain(
      "Don't retry"
    );
    await run(sessions.resume, { sessionId });
    expect(sessionRow(sessionId).harnessId).toBe("claude-code");
    await start(sessionId);
    expect(sessionRow(sessionId).errorCode).toBe("needs_connection");
  });

  test("a delegation runs on the connected harness; losing it says where else to go", async () => {
    await connectWorkspace({ harnessId: "github-copilot" });
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    expect(sessionRow(sessionId)).toMatchObject({
      harnessId: "github-copilot",
      modelId: "default",
    });
    db.patch("harnessConnections", String(workspaceRow()?._id), {
      status: "disconnected",
    });
    await connectWorkspace({ harnessId: "cursor" });
    await start(sessionId);
    expect(sessionRow(sessionId).errorCode).toBe("needs_connection");
    expect(String(workerEvents("worker-blocked")[0]?.text)).toContain(
      "delegate the task to the same role again"
    );
  });

  test("anyone may message a session (no per-member account any more)", async () => {
    await connectWorkspace();
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    await finishTurn(sessionId);
    viewer = SAM;
    await run(sessionQueue.send, { sessionId, text: "Also cover refunds." });
    expect(sessionRow(sessionId).state).toBe("running");
    expect(sessionRow(sessionId).runAsUserId).not.toBe(SAM);
  });

  test("follow-ups and resume stay on the workspace identity", async () => {
    await connectWorkspace();
    const { threadId, delegate } = await setup();
    const first = await delegate();
    await start(first.sessionId);
    await finishTurn(first.sessionId);
    await say(threadId, SAM, "Also cover expired cards.");
    const followUp = await delegate("Cover expired cards.");
    expect(followUp).toMatchObject({
      followUp: true,
      sessionId: first.sessionId,
    });
    const handle = await run<{ runAsUserId: string; runAsUsable: boolean }>(
      threadRuns.runHandle,
      { sessionId: first.sessionId }
    );
    expect(handle).toMatchObject({ runAsUserId: WORKSPACE, runAsUsable: true });
    // An older session claimed for a member still talks to the runtime as
    // the workspace (the runtime re-homes it).
    db.patch("sessions", first.sessionId, { runAsUserId: DANA });
    expect(
      (
        await run<{ runAsUserId: string }>(threadRuns.runHandle, {
          sessionId: first.sessionId,
        })
      ).runAsUserId
    ).toBe(WORKSPACE);
    // Its callbacks, re-homed, report the workspace identity.
    expect(
      await run(sessions.applyRunEvent, {
        organizationId: ORG,
        userId: WORKSPACE,
        sessionId: first.sessionId,
        event: "items",
        items: [],
      })
    ).toBe("ok");
  });

  test("a follow-up turn never runs once the connection is gone", async () => {
    await connectWorkspace();
    const { threadId, delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    await finishTurn(sessionId);
    db.patch("harnessConnections", String(workspaceRow()?._id), {
      status: "disconnected",
    });
    await say(threadId, DANA, "One more thing.");
    await act("threadRuns:messageRun", { sessionId, text: "One more thing." });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      errorCode: "needs_connection",
      // Kept so its container is stopped.
      runAsUserId: WORKSPACE,
    });
    expect(workerEvents("worker-blocked")).toHaveLength(1);
    expect(scheduledNamed("threadRuns:stopRun")).toHaveLength(1);
  });

  test("usage is recorded under the workspace identity", async () => {
    await connectWorkspace();
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    await finishTurn(sessionId, 0.5);
    expect(rows("memberSpend")).toEqual([
      expect.objectContaining({ userId: WORKSPACE, costUsd: 0.5 }),
    ]);
  });
});

describe("who drives the thread", () => {
  test("an approval makes the approver the requester; a denial doesn't", async () => {
    const { threadId } = await setup();
    const ask = (question: string) =>
      run<{ activityId: string }>(threadOps.requestApproval, {
        threadId,
        question,
        detail: "",
      });
    const first = await ask("Drop the legacy table?");
    viewer = SAM;
    await run(threads.resolveApproval, {
      activityId: first.activityId,
      approve: false,
    });
    expect(threadRow(threadId).actingUserId).toBe(DANA);
    const second = await ask("Ship the migration?");
    await run(threads.resolveApproval, {
      activityId: second.activityId,
      approve: true,
    });
    expect(threadRow(threadId).actingUserId).toBe(SAM);
  });

  test("moving a thread out of Backlog makes the mover the requester", async () => {
    const { threadId } = await setup();
    await run(threads.setStatus, { threadId, status: "backlog" });
    viewer = SAM;
    await run(threads.setStatus, { threadId, status: "todo" });
    expect(threadRow(threadId).actingUserId).toBe(SAM);
  });
});

describe("agent-created threads", () => {
  test("an agent id never becomes the acting user; a split inherits its source's", async () => {
    const { threadId } = await setup();
    const repository = rows("repositories")[0] as never;
    const byAgent = await threadCore.createThread(ctx as never, {
      organizationId: ORG,
      title: "Split work",
      status: "todo",
      source: { kind: "manual", label: "Manual" },
      repository,
      createdBy: "agent:handoff",
    });
    expect(byAgent.actingUserId).toBeUndefined();
    const split = await threads.createManualThread(
      ctx as never,
      { organizationId: ORG, userId: "agent:handoff" },
      { title: "Split", brief: "", actingUserId: SAM }
    );
    expect(threadRow(split.threadId).actingUserId).toBe(SAM);
    const orphan = await threads.createManualThread(
      ctx as never,
      { organizationId: ORG, userId: "agent:handoff" },
      { title: "Split 2", brief: "", actingUserId: null }
    );
    expect(threadRow(orphan.threadId).actingUserId).toBeUndefined();
    expect(threadRow(threadId).actingUserId).toBe(DANA);
  });
});

describe("connection inbox rows", () => {
  test("a claim resolves only its own session's row", async () => {
    const { threadId, delegate } = await setup();
    await say(threadId, SAM, "Go.");
    const blocked = await delegate();
    await start(blocked.sessionId);
    const samsRow = connectionItems().find((item) => item.userId === SAM);
    expect(samsRow?.sessionId).toBe(blocked.sessionId);
    // Another run on the thread starts fine: the blocked run's rows stay open.
    await connectWorkspace();
    const other = await delegate("Another fix.");
    await start(other.sessionId);
    expect(sessionRow(other.sessionId).runAsUserId).toBe(WORKSPACE);
    expect(connectionItems().every((item) => !item.resolvedAt)).toBe(true);
  });
});

describe("who may change the workspace connection", () => {
  test("everyone sees it with who connected it; member rows aren't listed", async () => {
    await connect(SAM);
    await connectWorkspace({ addedByUserId: SAM, accountEmail: "sam@x.dev" });
    viewer = SAM;
    managesHarnesses = false;
    const list = await run<Record<string, unknown>[]>(harnesses.connections);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      userId: WORKSPACE,
      accountEmail: "sam@x.dev",
      connectedBy: { userId: SAM, name: "Sam Ortiz" },
    });
    expect(await run(harnesses.claudeConnection)).toMatchObject({
      connected: true,
      kind: "full",
      connectedByViewer: true,
    });
  });

  test("only harness:manage sets the default model (audit-logged)", async () => {
    await connectWorkspace();
    managesHarnesses = false;
    expect(
      await errorText(
        run(harnesses.setDefaultModel, {
          harnessId: "claude-code",
          modelId: "claude-sonnet-5-5",
        })
      )
    ).toBe("You don't have permission to do that.");
    expect(workspaceRow()?.defaultModelId).toBeUndefined();
    managesHarnesses = true;
    await run(harnesses.setDefaultModel, {
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
    });
    expect(workspaceRow()?.defaultModelId).toBe("claude-sonnet-5-5");
    expect(rows("auditLog").map((row) => row.tool)).toEqual([
      "harnesses_connection",
    ]);
  });
});

describe("the member who connected it leaves", () => {
  const removeMember = async (userId: string) => {
    members = MEMBER_ROWS.filter((member) => member.userId !== userId);
    scheduled = [];
    await harnessCleanup.deleteMemberHarnesses(ctx as never, ORG, userId);
  };

  test("their connection is disconnected and its credential deleted", async () => {
    await connectWorkspace({ addedByUserId: SAM });
    await connect(SAM); // a leftover row from before
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    await finishTurn(sessionId);
    await removeMember(SAM);
    expect(rows("harnessConnections")).toEqual([
      expect.objectContaining({ userId: WORKSPACE, status: "disconnected" }),
    ]);
    expect(rows("auditLog").map((row) => row.summary)).toEqual([
      "Disconnected the workspace's Claude Agent connection: the member who connected it left",
    ]);
    // Every live Remote Control ends (they ran under that login).
    expect(
      scheduledNamed("sessions:stopRemoteControlsOf").map((job) => job.args)
    ).toEqual([{ organizationId: ORG }]);
    const [drop] = scheduledNamed("harnessCleanup:dropDepartedConnections");
    await act("harnessCleanup:dropDepartedConnections", drop?.args ?? {});
    expect(disconnected).toEqual([
      { organizationId: ORG, userId: WORKSPACE, harnessId: "claude-code" },
    ]);
    // The next turn blocks instead of running on their subscription.
    const handle = await run<{ runAsUsable: boolean }>(threadRuns.runHandle, {
      sessionId,
    });
    expect(handle.runAsUsable).toBe(false);
  });

  test("a failed runtime delete is retried with backoff, then audited", async () => {
    await connectWorkspace({ addedByUserId: SAM });
    await removeMember(SAM);
    const [drop] = scheduledNamed("harnessCleanup:dropDepartedConnections");
    disconnectFails = true;
    scheduled = [];
    await act("harnessCleanup:dropDepartedConnections", drop?.args ?? {});
    const [retry] = scheduledNamed("harnessCleanup:dropDepartedConnections");
    expect(retry?.args).toMatchObject({
      harnessIds: ["claude-code"],
      attempt: 1,
    });
    // The last attempt gives up and leaves an error in the audit log.
    scheduled = [];
    await act("harnessCleanup:dropDepartedConnections", {
      ...(retry?.args ?? {}),
      attempt: 4,
    });
    expect(scheduledNamed("harnessCleanup:dropDepartedConnections")).toEqual(
      []
    );
    expect(rows("auditLog").at(-1)).toMatchObject({
      outcome: "error",
      tool: "harnesses_connection",
    });
    // A later attempt that works deletes it.
    disconnectFails = false;
    await act("harnessCleanup:dropDepartedConnections", retry?.args ?? {});
    expect(disconnected).toEqual([
      { organizationId: ORG, userId: WORKSPACE, harnessId: "claude-code" },
    ]);
  });

  test("a reconnect before the runtime cleanup wins", async () => {
    await connectWorkspace({ addedByUserId: SAM });
    await removeMember(SAM);
    const [drop] = scheduledNamed("harnessCleanup:dropDepartedConnections");
    db.patch("harnessConnections", String(workspaceRow()?._id), {
      status: "connected",
      addedByUserId: DANA,
    });
    await act("harnessCleanup:dropDepartedConnections", drop?.args ?? {});
    expect(disconnected).toEqual([]);
  });

  test("another member leaving changes nothing", async () => {
    await connectWorkspace({ addedByUserId: DANA });
    await removeMember(SAM);
    expect(workspaceRow()?.status).toBe("connected");
    expect(scheduledNamed("harnessCleanup:dropDepartedConnections")).toEqual(
      []
    );
    expect(
      scheduledNamed("sessions:stopRemoteControlsOf").map((job) => job.args)
    ).toEqual([{ organizationId: ORG, userId: SAM }]);
  });
});

describe("runs stopped by the harness connection", () => {
  const running = async () => {
    await connectWorkspace();
    const context = await setup();
    await say(context.threadId, SAM, "Please fix it.");
    const { sessionId } = await context.delegate();
    await start(sessionId);
    scheduled = [];
    return { ...context, sessionId };
  };
  const fail = (sessionId: string, fields: Record<string, unknown>) =>
    run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: WORKSPACE,
      sessionId,
      event: "failed",
      ...fields,
    });
  const failureItems = () =>
    rows("inboxItems").filter((item) => item.kind === "failure");

  test("a rejected login: needs_reconnect, a connection item, a status check", async () => {
    const { sessionId } = await running();
    await fail(sessionId, {
      error: "Claude is not connected for this workspace.",
      errorCode: "auth",
    });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      errorCode: "needs_reconnect",
      error:
        "Claude Agent rejected the workspace's login. Reconnect it in Settings > Harnesses, then retry.",
    });
    expect(failureItems()).toHaveLength(0);
    expect(connectionItems().map((item) => item.title)).toContain(
      `Reconnect Claude Agent so @${sessionRow(sessionId).agentKey} can run`
    );
    expect(
      scheduledNamed("harnesses:checkWorkspaceConnection").map(
        (job) => job.args
      )
    ).toEqual([{ organizationId: ORG, harnessId: "claude-code" }]);
    expect(scheduledNamed("threadRuns:stopRun")).toHaveLength(1);
    expect(workerEvents("worker-blocked")).toHaveLength(1);
    expect(workerEvents("worker-failed")).toHaveLength(0);
  });

  test("Google asking to sign in mid-run: one Reconnect item, no codes, no sign-in link, no retry", async () => {
    const { sessionId, delegate, threadId } = await running();
    db.patch("sessions", sessionId, { harnessId: "antigravity" });
    const link =
      "https://accounts.google.com/o/oauth2/auth?client_id=x.apps.googleusercontent.com&state=abc";
    await fail(sessionId, {
      error: `Google sign-in needed: the agent's Google CLI isn't signed in for Handoff's agents. Open this URL in your browser to sign in: ${link}`,
      errorCode: "auth",
    });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      errorCode: "needs_reconnect",
      error:
        "Google sign-in needed. Reconnect Google in Settings > AI subscription, then continue.",
    });
    // The raw output is kept, without the link.
    const kept = rows("sessionItems")
      .filter((item) => item.sessionId === sessionId)
      .map((item) => JSON.stringify(item));
    expect(kept.join("\n")).toContain("sign-in link removed");
    expect(kept.join("\n")).not.toContain("accounts.google.com");
    // The lead is told to wait and never to ask for codes.
    const [wake] = workerEvents("worker-blocked");
    expect(JSON.stringify(wake)).toContain(SIGN_IN_WAKE_NOTE);
    expect(JSON.stringify(wake)).not.toContain("accounts.google.com");
    expect(workerEvents("worker-failed")).toHaveLength(0);
    expect(failureItems()).toHaveLength(0);
    expect(
      scheduledNamed("harnesses:checkWorkspaceConnection").map(
        (job) => job.args
      )
    ).toEqual([{ organizationId: ORG, harnessId: "antigravity" }]);
    const items = connectionItems().length;
    expect(items).toBeGreaterThan(0);
    // The lead can't add a second "please sign in" ask on top of it.
    const asked = await run<{ ok: boolean; error?: string }>(
      threadAttention.requestHuman,
      {
        threadId,
        question: "Google sign-in expired. Please reconnect Google.",
        says: {
          forPerson: "Google needs a new sign-in.",
          kind: "setup-problem",
          ready: false,
          service: "Google",
          account: "handoff-ai-login",
        },
      }
    );
    expect(asked).toMatchObject({ ok: false });
    expect(asked.error).toContain(
      "already shows the person a Reconnect button"
    );

    // A second blocked run on the same thread updates that item in place.
    await say(threadId, SAM, "Try again please.");
    await run(threadOps.stopWorker, {
      threadId,
      agentKey: sessionRow(sessionId).agentKey,
    });
    const second = await delegate("Make the poster again.");
    await start(second.sessionId);
    db.patch("sessions", second.sessionId, { harnessId: "antigravity" });
    await fail(second.sessionId, {
      error: "Error: authentication required",
      errorCode: "auth",
    });
    expect(connectionItems()).toHaveLength(items);
  });

  test("a usage limit stores when it resets and tells the orchestrator to wait", async () => {
    const { sessionId } = await running();
    const resetsAt = Date.now() + 3_600_000;
    await fail(sessionId, {
      error: "You've hit your 5-hour limit · resets 3pm (Etc/UTC)",
      errorCode: "usage_limit",
      resetsAt,
    });
    expect(sessionRow(sessionId)).toMatchObject({
      errorCode: "usage_limit",
      limitResetsAt: resetsAt,
    });
    expect(scheduledNamed("harnesses:checkWorkspaceConnection")).toEqual([]);
    expect(failureItems()).toHaveLength(0);
    expect(String(workerEvents("worker-blocked")[0]?.text)).toContain(
      "waiting for the limit to reset"
    );
  });

  test("without the runtime's code it is an ordinary failure, whatever the text", async () => {
    // Texts the runtime deliberately leaves uncoded (transient limits, git /
    // gh logins): the backend must not guess a block from them.
    const uncoded = [
      "Server is temporarily limiting requests (not your usage limit)",
      "Rate limit reached for requests",
      "batch response: This repository is over its data quota. Account responsible for LFS bandwidth should purchase more data packs to restore access.",
      "You are not logged into any GitHub hosts. To log in, run: gh auth login",
      "error: token has expired",
      "Claude AI usage limit reached|1900000000",
      "The CLI exited with code 1: remote: Permission to acme/shop.git denied. fatal: unable to access: The requested URL returned error: 403",
    ];
    for (const error of uncoded) {
      // biome-ignore lint/performance/noAwaitInLoops: one run per text.
      const { sessionId } = await running();
      await fail(sessionId, { error });
      expect(sessionRow(sessionId)).toMatchObject({ state: "failed", error });
      expect(sessionRow(sessionId).errorCode).toBeUndefined();
      expect(sessionRow(sessionId).limitResetsAt).toBeUndefined();
    }
    expect(workerEvents("worker-failed")).toHaveLength(uncoded.length);
    expect(workerEvents("worker-blocked")).toHaveLength(0);
    expect(connectionItems()).toHaveLength(0);
  });

  test("Retry reopens it and clears the block", async () => {
    const { sessionId } = await running();
    await fail(sessionId, {
      error: "limit",
      errorCode: "usage_limit",
      resetsAt: Date.now() + 60_000,
    });
    scheduled = [];
    await run(sessions.resume, { sessionId });
    const session = sessionRow(sessionId);
    expect(session.state).toBe("waiting");
    expect(session.errorCode).toBeUndefined();
    expect(session.limitResetsAt).toBeUndefined();
    expect(connectionItems().every((item) => item.resolvedAt)).toBe(true);
    expect(scheduledNamed("threadRuns:resumeRun")).toHaveLength(1);
  });
});

describe("failure codes (pure)", () => {
  const base = {
    kind: "run",
    organizationId: ORG,
    userId: WORKSPACE,
    sessionId: "s1",
  };

  test("the callback carries a code and reset time only on failed", () => {
    const now = Date.now();
    expect(
      parseRunEvent({
        ...base,
        event: "failed",
        error: "x",
        errorCode: "usage_limit",
        resetsAt: Math.floor(now / 1000) + 600,
      })
    ).toMatchObject({
      errorCode: "usage_limit",
      resetsAt: (Math.floor(now / 1000) + 600) * 1000,
    });
    expect(
      parseRunEvent({ ...base, event: "failed", errorCode: "needs_reconnect" })
        ?.errorCode
    ).toBe("auth");
    // A nonsense reset time is dropped; an unknown code too.
    expect(
      parseRunEvent({
        ...base,
        event: "failed",
        errorCode: "usage_limit",
        resetsAt: now + 400 * 24 * 3_600_000,
      })?.resetsAt
    ).toBeUndefined();
    expect(
      parseRunEvent({ ...base, event: "failed", errorCode: "boom" })?.errorCode
    ).toBeUndefined();
    expect(
      parseRunEvent({ ...base, event: "turn-finished", errorCode: "auth" })
        ?.errorCode
    ).toBeUndefined();
  });
});
