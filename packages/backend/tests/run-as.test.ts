import { beforeEach, describe, expect, mock, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Whose harness connection a worker session runs on
// (docs/plans/team-launch.md section 1 and 4.1, runAs.ts): the requester's
// own, else the workspace key, else blocked. Never another member's. Handlers
// run against an in-memory db; `viewer` is the signed-in member, Better
// Auth's member list is `members`, scheduled functions are queued and run by
// hand, and the runtime Worker / GitHub are faked.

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
/** Whether the viewer holds `member:manage`. */
let managesMembers = true;

const active = () => ({
  userId: viewer,
  access: { organization: { id: ORG } },
  permissions: {
    thread: ["create", "handoff"],
    ...(managesMembers ? { member: ["manage"] } : {}),
  },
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

/** Identities the fake runtime was asked to start a run as. */
const started: { organizationId: string; userId: string }[] = [];
const realWorker = await import("../convex/harnessWorker");
mock.module("../convex/harnessWorker", () => ({
  ...realWorker,
  workerConfigured: () => true,
  requirePlanModeSupport: () => Promise.resolve(),
  startRunRequest: (identity: { organizationId: string; userId: string }) => {
    started.push(identity);
    return Promise.resolve({ runnerName: `runner-${started.length}` });
  },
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
const memberSpend = await import("../convex/memberSpend");
const harnessCleanup = await import("../convex/harnessCleanup");
const threadCore = await import("../convex/threadCore");
const { resolveRunAs, blockedMessage } = await import("../convex/runAs");
const { sanitizeWorkspaceKey } = await import("../convex/harnessProtocol");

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

/** A connected Claude row for `userId` (or the workspace key). */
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

const addWorkspaceKey = (preferred = false) =>
  connect(WORKSPACE, { scope: "workspace", preferred, addedByUserId: DANA });

/** Dana opens a thread; the seeded fixer runs on Claude Code. */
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
  viewer = DANA;
  members = MEMBER_ROWS;
  managesMembers = true;
});

describe("run-as rule (pure)", () => {
  const usable = { status: "connected" as const };
  const key = (preferred = false) => ({
    status: "connected" as const,
    scope: "workspace" as const,
    preferred,
  });

  test("requester first, then the workspace key, then blocked", () => {
    expect(
      resolveRunAs({
        requesterUserId: SAM,
        requesterIsMember: true,
        requesterConnection: usable,
        workspaceKey: key(),
      })
    ).toEqual({ ok: true, runAs: { kind: "member", userId: SAM } });
    expect(
      resolveRunAs({
        requesterUserId: SAM,
        requesterIsMember: true,
        requesterConnection: null,
        workspaceKey: key(),
      })
    ).toEqual({ ok: true, runAs: { kind: "workspace" } });
    expect(
      resolveRunAs({
        requesterUserId: SAM,
        requesterIsMember: true,
        requesterConnection: { status: "connected", needsReconnect: true },
        workspaceKey: null,
      })
    ).toEqual({
      ok: false,
      reason: "needs_reconnect",
      workspaceKeyFailing: false,
    });
  });

  test("a preferred key wins; a broken preferred key blocks", () => {
    expect(
      resolveRunAs({
        requesterUserId: SAM,
        requesterIsMember: true,
        requesterConnection: usable,
        workspaceKey: key(true),
      })
    ).toEqual({ ok: true, runAs: { kind: "workspace" } });
    expect(
      resolveRunAs({
        requesterUserId: SAM,
        requesterIsMember: true,
        requesterConnection: usable,
        workspaceKey: { ...key(true), status: "error" },
      })
    ).toMatchObject({ ok: false, reason: "workspace_key_failing" });
  });

  test("a former member, no requester or a non-workspace key row never run", () => {
    expect(
      resolveRunAs({
        requesterUserId: SAM,
        requesterIsMember: false,
        requesterConnection: usable,
        workspaceKey: null,
      })
    ).toMatchObject({ ok: false, reason: "left" });
    expect(
      resolveRunAs({
        requesterUserId: undefined,
        requesterIsMember: false,
        requesterConnection: null,
        // A row under `workspace` without scope isn't a workspace key.
        workspaceKey: usable,
      })
    ).toMatchObject({ ok: false, reason: "no_requester" });
    expect(
      blockedMessage({
        harnessId: "claude-code",
        reason: "not_connected",
        requesterName: "Sara",
        workspaceKeyFailing: false,
      })
    ).toBe("Sara hasn't connected Claude Code.");
  });

  test("the workspace key slot takes only a Console API key", () => {
    expect(
      sanitizeWorkspaceKey(
        "claude-code",
        "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz012345"
      ).ok
    ).toBe(true);
    const oauth = sanitizeWorkspaceKey(
      "claude-code",
      "sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz012345"
    );
    expect(oauth.ok).toBe(false);
    expect(JSON.stringify(oauth)).not.toContain("AbCdEf");
    expect(
      sanitizeWorkspaceKey("cursor", "key_abcdefghijklmnopqrstuvwxyz").ok
    ).toBe(false);
  });
});

describe("who a new session runs as", () => {
  test("creator connected, a connected teammate posts last: runs as the teammate", async () => {
    await connect(DANA);
    await connect(SAM);
    const { threadId, delegate } = await setup();
    expect(threadRow(threadId).actingUserId).toBe(DANA);
    await say(threadId, SAM, "Please fix the saved-card path too.");
    expect(threadRow(threadId).actingUserId).toBe(SAM);
    const { sessionId } = await delegate();
    expect(sessionRow(sessionId).requestedByUserId).toBe(SAM);
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: SAM }]);
    expect(sessionRow(sessionId).runAsUserId).toBe(SAM);
    const views = await run<{ runAs: unknown; requestedBy: unknown }[]>(
      sessions.listForThread,
      { threadId }
    );
    expect(views[0]).toMatchObject({
      runAs: { kind: "member", userId: SAM, name: "Sam Ortiz" },
      requestedBy: { userId: SAM, name: "Sam Ortiz" },
    });
  });

  test("regression: never falls back to another member's connection", async () => {
    await connect(DANA); // Only the owner is connected.
    const { threadId, delegate } = await setup();
    await say(threadId, SAM, "Can someone take this?");
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(started).toEqual([]);
    const session = sessionRow(sessionId);
    expect(session).toMatchObject({
      state: "failed",
      errorCode: "needs_connection",
      error: "Sam Ortiz hasn't connected Claude Code.",
    });
    expect(session.runAsUserId).toBeUndefined();
    expect(connectionItems().map((item) => item.userId)).toEqual([SAM]);
    expect(rows("inboxItems").filter((item) => item.userId === DANA)).toEqual(
      []
    );
    expect(
      rows("orchestratorEvents").filter(
        (event) => event.kind === "worker-blocked"
      )
    ).toHaveLength(1);
    expect(
      rows("orchestratorEvents").some((event) => event.kind === "worker-failed")
    ).toBe(false);
    expect(rows("memberSpend")).toEqual([]);
  });

  test("a claim for anyone but the rule's pick is refused", async () => {
    await connect(DANA);
    await connect(SAM);
    const { threadId, delegate } = await setup();
    await say(threadId, SAM, "Go.");
    const { sessionId } = await delegate();
    scheduled = [];
    const claimed = await run(threadRuns.claimRun, {
      sessionId,
      runAsUserId: DANA,
    });
    expect(claimed).toBe(false);
    expect(sessionRow(sessionId).runAsUserId).toBeUndefined();
    expect(scheduledNamed("threadRuns:startSessionRun")).toHaveLength(1);
  });

  test("requester not connected, workspace key present: runs on the key", async () => {
    await connect(DANA);
    await addWorkspaceKey();
    const { threadId, delegate } = await setup();
    await say(threadId, SAM, "Go.");
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: WORKSPACE }]);
    expect(sessionRow(sessionId).runAsUserId).toBe(WORKSPACE);
    const views = await run<{ runAs: unknown }[]>(sessions.listForThread, {
      threadId,
    });
    expect(views[0]?.runAs).toEqual({ kind: "workspace" });
  });

  test("a preferred workspace key runs even when the requester is connected", async () => {
    await connect(DANA);
    await addWorkspaceKey(true);
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: WORKSPACE }]);
  });

  test("a requester who left the workspace isn't used", async () => {
    await connect(SAM);
    const { threadId, delegate } = await setup();
    await say(threadId, SAM, "Go.");
    members = MEMBER_ROWS.filter((member) => member.userId !== SAM);
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(started).toEqual([]);
    expect(sessionRow(sessionId)).toMatchObject({
      errorCode: "needs_connection",
      error: "The person who asked for this is no longer in this workspace.",
    });
    // Sam isn't a member any more: the item goes to the owners.
    expect(connectionItems().map((item) => item.userId)).toEqual([DANA]);
  });
});

describe("signal threads (no requester)", () => {
  const unclaimed = async () => {
    const context = await setup();
    db.patch("threads", context.threadId, {
      actingUserId: undefined,
      createdBy: undefined,
    });
    return context;
  };

  test("run on the workspace key when there is one", async () => {
    await connect(DANA);
    await addWorkspaceKey();
    const { delegate } = await unclaimed();
    const { sessionId } = await delegate();
    expect(sessionRow(sessionId).requestedByUserId).toBeUndefined();
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: WORKSPACE }]);
  });

  test("blocked: the item goes to the assignee", async () => {
    await connect(DANA);
    const { threadId, delegate } = await unclaimed();
    db.patch("threads", threadId, { assigneeUserId: SAM });
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(started).toEqual([]);
    expect(sessionRow(sessionId).error).toBe(
      "Nobody has picked this thread up yet."
    );
    expect(connectionItems().map((item) => item.userId)).toEqual([SAM]);
  });

  test("blocked: then the lead's on-call", async () => {
    const { threadId, delegate } = await unclaimed();
    const lead = rows("orchestrators").find((row) => row.isLead);
    db.patch("orchestrators", String(lead?._id), { onCallUserId: SAM });
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(connectionItems().map((item) => item.userId)).toEqual([SAM]);
    expect(threadRow(threadId).actingUserId).toBeUndefined();
  });

  test("blocked: then the workspace owners", async () => {
    const { delegate } = await unclaimed();
    const { sessionId } = await delegate();
    await start(sessionId);
    expect(connectionItems().map((item) => item.userId)).toEqual([DANA]);
  });
});

describe("a session keeps its account", () => {
  test("follow-ups and resume stay on the run-as after another member posts", async () => {
    await connect(DANA);
    await connect(SAM);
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
    expect(sessionRow(first.sessionId).runAsUserId).toBe(DANA);
    const handle = await run<{ runAsUserId: string }>(threadRuns.runHandle, {
      sessionId: first.sessionId,
    });
    expect(handle.runAsUserId).toBe(DANA);

    await finishTurn(first.sessionId);
    viewer = SAM;
    await run(sessions.suspend, { sessionId: first.sessionId });
    await run(sessions.resume, { sessionId: first.sessionId });
    expect(sessionRow(first.sessionId).runAsUserId).toBe(DANA);
    expect(threadRow(threadId).actingUserId).toBe(SAM);
  });

  test("a retry after a failure re-resolves from the current acting user", async () => {
    await connect(DANA);
    await connect(SAM);
    const { threadId, delegate } = await setup();
    const first = await delegate();
    await start(first.sessionId);
    expect(sessionRow(first.sessionId).runAsUserId).toBe(DANA);
    await run(threadRuns.recordStartFailure, {
      sessionId: first.sessionId,
      error: "The container crashed.",
    });
    await say(threadId, SAM, "Try again please.");
    const retry = await delegate();
    expect(retry.sessionId).not.toBe(first.sessionId);
    expect(retry.retry).toBe(true);
    await start(retry.sessionId);
    expect(sessionRow(retry.sessionId).runAsUserId).toBe(SAM);
    expect(started.map((identity) => identity.userId)).toEqual([DANA, SAM]);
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

describe("Run on my connection", () => {
  const blocked = async () => {
    await connect(DANA);
    const context = await setup();
    await say(context.threadId, SAM, "Go.");
    const { sessionId } = await context.delegate();
    await start(sessionId);
    expect(sessionRow(sessionId).errorCode).toBe("needs_connection");
    scheduled = [];
    return { ...context, sessionId };
  };

  test("refused for a member without a connection", async () => {
    const { sessionId } = await blocked();
    viewer = SAM;
    expect(
      await errorText(run(sessions.runOnMyConnection, { sessionId }))
    ).toBe("Connect Claude Code in Settings > Harnesses first.");
    expect(sessionRow(sessionId).state).toBe("failed");
  });

  test("a connected member restarts it on their own connection", async () => {
    const { threadId, sessionId } = await blocked();
    viewer = DANA;
    await run(sessions.runOnMyConnection, { sessionId });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "starting",
      requestedByUserId: DANA,
    });
    expect(sessionRow(sessionId).errorCode).toBeUndefined();
    expect(threadRow(threadId).actingUserId).toBe(DANA);
    expect(connectionItems().every((item) => item.resolvedAt)).toBe(true);
    expect(scheduledNamed("threadRuns:startSessionRun")).toHaveLength(1);
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: DANA }]);
  });

  test("restarting a blocked session re-resolves as the person restarting it", async () => {
    const { sessionId } = await blocked();
    await connect(SAM);
    viewer = SAM;
    await run(sessions.resume, { sessionId });
    await start(sessionId);
    expect(started).toEqual([{ organizationId: ORG, userId: SAM }]);
  });
});

describe("per-member usage", () => {
  test("memberSpend rows are keyed by runAsUserId, including the workspace key", async () => {
    await connect(DANA);
    await addWorkspaceKey();
    const { threadId, delegate } = await setup();
    const own = await delegate();
    await start(own.sessionId);
    await finishTurn(own.sessionId, 0.5);
    await finishTurn(own.sessionId, 0.25);

    await say(threadId, SAM, "Another change, please.");
    await run(threadOps.stopWorker, { threadId, agentKey: own.agentKey });
    const keyed = await delegate("Another change.");
    expect(keyed.sessionId).not.toBe(own.sessionId);
    await start(keyed.sessionId);
    expect(sessionRow(keyed.sessionId).runAsUserId).toBe(WORKSPACE);
    await finishTurn(keyed.sessionId, 1);

    const month = new Date().toISOString().slice(0, 7);
    const spend = await run<
      { costUsd: number; sessions: number; userId: string }[]
    >(memberSpend.forWorkspace, { month });
    const byUser = Object.fromEntries(
      spend.map((row) => [row.userId, [row.costUsd, row.sessions]])
    );
    expect(byUser).toEqual({ [DANA]: [0.75, 1], [WORKSPACE]: [1, 1] });
    viewer = DANA;
    const mine = await run<{ userId: string }[]>(memberSpend.mine, { month });
    expect(mine.map((row) => row.userId)).toEqual([DANA]);
    // The per-person breakdown is for member managers only.
    managesMembers = false;
    expect(await run(memberSpend.forWorkspace, { month })).toEqual([]);
    expect((await run<unknown[]>(memberSpend.mine, { month })).length).toBe(1);
  });
});

/** Runs an internal action's handler with the shared ctx. */
const act = (name: string, args: Record<string, unknown>) =>
  handlerOf(name)(ctx, args);

/** A session of Sam's that started on his own connection. */
const samsRunningSession = async () => {
  await connect(DANA);
  await connect(SAM);
  const context = await setup();
  await say(context.threadId, SAM, "Please fix it.");
  const { sessionId, agentKey } = await context.delegate();
  await start(sessionId);
  expect(sessionRow(sessionId).runAsUserId).toBe(SAM);
  return { ...context, sessionId, agentKey };
};

describe("a run-as account that goes away", () => {
  test("removing a member deletes their connections and blocks their open sessions", async () => {
    const { sessionId } = await samsRunningSession();
    members = MEMBER_ROWS.filter((member) => member.userId !== SAM);
    scheduled = [];
    await harnessCleanup.deleteMemberHarnesses(ctx as never, ORG, SAM);
    expect(rows("harnessConnections").map((row) => row.userId)).toEqual([DANA]);
    const purge = scheduledNamed("harnessCleanup:purgeRuntime");
    expect(purge.map((job) => job.args)).toEqual([
      { organizationId: ORG, userIds: [SAM] },
    ]);
    const [sweep] = scheduledNamed("threadRuns:blockMemberSessions");
    await act("threadRuns:blockMemberSessions", sweep?.args ?? {});
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      errorCode: "needs_connection",
      // Kept so its container is stopped on the account it ran on.
      runAsUserId: SAM,
    });
    expect(String(sessionRow(sessionId).error)).toContain(
      "a former member's Claude Code account"
    );
    expect(scheduledNamed("threadRuns:stopRun")).toHaveLength(1);
    // Sam isn't a member: the item goes to the owner.
    expect(connectionItems().map((item) => item.userId)).toEqual([DANA]);
  });

  test("a follow-up turn or resume never runs on a connection that went away", async () => {
    const { threadId, sessionId } = await samsRunningSession();
    await finishTurn(sessionId);
    const samRow = rows("harnessConnections").find((row) => row.userId === SAM);
    db.delete("harnessConnections", String(samRow?._id));
    const handle = await run<{ runAsUsable: boolean }>(threadRuns.runHandle, {
      sessionId,
    });
    expect(handle.runAsUsable).toBe(false);
    await say(threadId, DANA, "One more thing.");
    await act("threadRuns:messageRun", { sessionId, text: "One more thing." });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "failed",
      errorCode: "needs_connection",
    });
    expect(
      rows("orchestratorEvents").some(
        (event) => event.kind === "worker-blocked"
      )
    ).toBe(true);
    // Only the first start went to the runtime.
    expect(started).toEqual([{ organizationId: ORG, userId: SAM }]);
  });
});

describe("driving someone else's session", () => {
  const danasSession = async () => {
    await connect(DANA);
    const context = await setup();
    const { sessionId } = await context.delegate();
    await start(sessionId);
    await finishTurn(sessionId);
    return { ...context, sessionId };
  };

  test("take over, reopen and Continue in Claude are refused for another member's account", async () => {
    const { sessionId } = await danasSession();
    viewer = SAM;
    const refusal =
      'This session runs on Dana Lee\'s Claude Code account. Use "Run on my connection" to continue it on yours.';
    expect(await errorText(run(sessions.takeOver, { sessionId }))).toBe(
      refusal
    );
    expect(
      await errorText(run(sessions.startRemoteControl, { sessionId }))
    ).toBe(refusal);
    viewer = DANA;
    await run(sessions.stop, { sessionId });
    viewer = SAM;
    expect(await errorText(run(sessions.resume, { sessionId }))).toBe(refusal);
    expect(sessionRow(sessionId).driver).toEqual({ kind: "agent" });
  });

  test("Run on my connection moves the worker to a new session on the caller's account", async () => {
    const { threadId, sessionId } = await danasSession();
    await connect(SAM);
    viewer = SAM;
    scheduled = [];
    await run(sessions.runOnMyConnection, { sessionId });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "finished",
      runAsUserId: DANA,
    });
    expect(scheduledNamed("threadRuns:stopRun")).toHaveLength(1);
    const [job] = scheduledNamed("threadRuns:startSessionRun");
    const next = String(job?.args.sessionId);
    expect(next).not.toBe(sessionId);
    expect(sessionRow(next)).toMatchObject({
      state: "starting",
      requestedByUserId: SAM,
      branch: sessionRow(sessionId).branch,
    });
    expect(threadRow(threadId).actingUserId).toBe(SAM);
    await start(next);
    expect(started.at(-1)).toEqual({ organizationId: ORG, userId: SAM });
    // Its own account now: nothing to move.
    expect(
      await errorText(run(sessions.runOnMyConnection, { sessionId: next }))
    ).toBe("This session already runs on your connection.");
  });

  test("anyone may drive a session on the workspace key", async () => {
    await addWorkspaceKey(true);
    const { delegate } = await setup();
    const { sessionId } = await delegate();
    await start(sessionId);
    await finishTurn(sessionId);
    viewer = SAM;
    await run(sessions.takeOver, { sessionId });
    expect(sessionRow(sessionId).driver).toEqual({
      kind: "human",
      userId: SAM,
    });
  });

  test("a restart is refused at the orchestrator's monthly cap", async () => {
    const { sessionId } = await danasSession();
    await connect(SAM);
    const lead = rows("orchestrators").find((row) => row.isLead);
    db.patch("orchestrators", String(lead?._id), { monthlyCapUsd: 1 });
    await db.insert("orchestratorSpend", {
      organizationId: ORG,
      orchestratorId: lead?._id,
      month: new Date().toISOString().slice(0, 7),
      spentUsd: 5,
      updatedAt: 1,
    });
    viewer = SAM;
    expect(
      await errorText(run(sessions.runOnMyConnection, { sessionId }))
    ).toContain("monthly cap");
    expect(sessionRow(sessionId).state).not.toBe("finished");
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
    await connect(DANA);
    const { threadId, delegate } = await setup();
    await say(threadId, SAM, "Go.");
    const blocked = await delegate();
    await start(blocked.sessionId);
    const [row] = connectionItems();
    expect(row?.sessionId).toBe(blocked.sessionId);
    // Another run on the thread starts fine: Sam's row stays open.
    await say(threadId, DANA, "I'll take it.");
    const other = await delegate("Another fix.");
    await start(other.sessionId);
    expect(sessionRow(other.sessionId).runAsUserId).toBe(DANA);
    expect(connectionItems()[0]?.resolvedAt).toBeUndefined();
  });
});
