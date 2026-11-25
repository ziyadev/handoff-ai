import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Worker follow-ups (threadRuns.messageRun): every /run/message carries a
// freshly minted installation token scoped like the first turn's (the
// session's repository, the role's git permissions), so a worker resumed
// after the first token expired (1 h) can still push. Without repository
// access, or when GitHub fails, the message still goes out without a token
// (the runtime keeps the session's last one).

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => Promise.reject(new Error("no workspace")),
  requirePermission: () => Promise.reject(new Error("no workspace")),
}));

interface Minted {
  installationId: number;
  options: { permissions: Record<string, string>; repositoryIds: number[] };
}
const minted: Minted[] = [];
let mintFails = false;
const realGithub = await import("../convex/github");
mock.module("../convex/github", () => ({
  ...realGithub,
  requireGithubAppConfig: () => ({ appId: "1", privateKey: "k" }),
  installationToken: (
    _config: unknown,
    installationId: number,
    options: Minted["options"]
  ) => {
    if (mintFails) {
      return Promise.reject(new Error("GitHub is down"));
    }
    minted.push({ installationId, options });
    return Promise.resolve(`ghs_fresh_${minted.length}`);
  },
}));

const sent: Record<string, unknown>[] = [];
/** Every /run/message attempt, failed ones included. */
const attempts: Record<string, unknown>[] = [];
/** Stop requests the (fake) runtime got. */
const stops: Record<string, unknown>[] = [];
/** Whether the (fake) runtime reports plan-mode support. */
let runtimeHasPlan = true;
/** What the (fake) runtime throws for /run/message and /run/stop. */
let messageError: Error | null = null;
let stopError: Error | null = null;
const realWorker = await import("../convex/harnessWorker");
mock.module("../convex/harnessWorker", () => ({
  ...realWorker,
  messageRunRequest: (identity: object, run: object) => {
    attempts.push({ ...identity, ...run });
    if (messageError) {
      return Promise.reject(messageError);
    }
    sent.push({ ...identity, ...run });
    return Promise.resolve();
  },
  stopRunRequest: (identity: object, run: object) => {
    if (stopError) {
      return Promise.reject(stopError);
    }
    stops.push({ ...identity, ...run });
    return Promise.resolve();
  },
  requirePlanModeSupport: () =>
    runtimeHasPlan
      ? Promise.resolve()
      : Promise.reject(
          new realWorker.WorkerError("no plan mode", { code: "internal" })
        ),
}));

const mcpPlanFlags: (boolean | undefined)[] = [];
const realWorkerMcp = await import("../convex/workerMcp");
mock.module("../convex/workerMcp", () => ({
  ...realWorkerMcp,
  workerMcpForSession: (
    _ctx: unknown,
    _sessionId: unknown,
    options?: { plan?: boolean }
  ) => {
    mcpPlanFlags.push(options?.plan);
    return Promise.resolve({ servers: [], names: [] });
  },
}));

const threadRuns = await import("../convex/threadRuns");
const { SECRETS_WITHHELD_NOTE } = await import("../convex/repoSecretScope");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

let db: FakeDb;
let mutations: string[];
/** Arguments of each `ctx.runMutation`, in order. */
let mutationArgs: Record<string, unknown>[];

/** runHandle's ctx (runAs.runAsUsable reads the workspace connection). */
const memberCtx = () => ({
  db,
  runQuery: () => Promise.resolve([{ userId: "user_1" }]),
});

const actionCtx = () => ({
  runQuery: (ref: never, args: unknown) => {
    const name = getFunctionName(ref);
    if (name === "threadRuns:historySeedFor") {
      return handlerOf(threadRuns.historySeedFor)({ db }, args);
    }
    if (name === "threadRuns:followUpMessageId") {
      return handlerOf(threadRuns.followUpMessageId)({ db }, args);
    }
    if (name !== "threadRuns:runHandle") {
      throw new Error(`unexpected query ${name}`);
    }
    return handlerOf(threadRuns.runHandle)(memberCtx(), args);
  },
  runMutation: (ref: never, args: Record<string, unknown>) => {
    mutations.push(getFunctionName(ref));
    mutationArgs.push(args);
    return Promise.resolve(null);
  },
});

const seed = async (
  permission: "read-only" | "edit-code" | "open-prs",
  withRepository = true
) => {
  const installationId = await db.insert("githubInstallations", {
    installationId: 4242,
  });
  const repositoryId = withRepository
    ? await db.insert("repositories", {
        installationId,
        githubRepoId: 777,
        fullName: "acme/shop",
      })
    : undefined;
  const roleId = await db.insert("agentRoles", { permission });
  await db.insert("harnessConnections", {
    organizationId: "org_1",
    userId: "workspace",
    scope: "workspace",
    harnessId: "claude-code",
    status: "connected",
  });
  return await db.insert("sessions", {
    organizationId: "org_1",
    harnessId: "claude-code",
    roleId,
    repositoryId,
    runnerName: "session:s1",
    runAsUserId: "user_1",
  });
};

const message = (sessionId: string) =>
  handlerOf(threadRuns.messageRun)(actionCtx(), {
    sessionId,
    text: "Add the null test.",
  });

beforeEach(() => {
  db = new FakeDb();
  mutations = [];
  mutationArgs = [];
  stops.length = 0;
  messageError = null;
  stopError = null;
  minted.length = 0;
  sent.length = 0;
  attempts.length = 0;
  mintFails = false;
  runtimeHasPlan = true;
  mcpPlanFlags.length = 0;
});

describe("messageRun git token", () => {
  test("every follow-up mints a fresh token scoped like the first turn", async () => {
    const sessionId = await seed("open-prs");
    await message(sessionId);
    await message(sessionId);
    expect(minted).toEqual([
      {
        installationId: 4242,
        options: {
          repositoryIds: [777],
          permissions: { contents: "write", pull_requests: "write" },
        },
      },
      {
        installationId: 4242,
        options: {
          repositoryIds: [777],
          permissions: { contents: "write", pull_requests: "write" },
        },
      },
    ]);
    expect(sent.map((body) => body.gitToken)).toEqual([
      "ghs_fresh_1",
      "ghs_fresh_2",
    ]);
    // Every call uses the workspace identity, even for a session started
    // under a member's login (the runtime re-homes it).
    expect(sent[0]).toMatchObject({
      organizationId: "org_1",
      userId: "workspace",
      runnerName: "session:s1",
      text: "Add the null test.",
    });
    expect(mutations).toEqual([]);
  });

  test("a read-only role gets a read-only token", async () => {
    await message(await seed("read-only"));
    expect(minted[0]?.options.permissions).toEqual({ contents: "read" });
  });

  test("the runtime is told whether the role is read-only (no turn-end push)", async () => {
    await message(await seed("read-only"));
    await message(await seed("edit-code"));
    expect(sent.map((body) => body.readOnly)).toEqual([true, false]);
  });

  test("no repository or a GitHub failure: sent without a token", async () => {
    await message(await seed("edit-code", false));
    expect(minted).toEqual([]);
    mintFails = true;
    await message(await seed("edit-code"));
    expect(sent).toHaveLength(2);
    expect(sent.every((body) => !("gitToken" in body))).toBe(true);
    expect(mutations).toEqual([]);
  });
});

describe("messageRun worker permission mode", () => {
  const seedThread = async (
    threadMode: "acceptEdits" | "bypassPermissions" | "default" | "plan" | null,
    leadDefault: "acceptEdits" | "plan"
  ) => {
    const leadId = await db.insert("orchestrators", {
      isLead: true,
      defaultPermissionMode: leadDefault,
    });
    const threadId = await db.insert("threads", {
      number: 1,
      title: "Checkout crash",
      leadOrchestratorId: leadId,
      ...(threadMode ? { permissionMode: threadMode } : {}),
    });
    const sessionId = await seed("edit-code");
    await db.patch("sessions", sessionId, {
      threadId,
      agentKey: "fixer",
      task: "Fix the crash",
    });
    return sessionId;
  };

  test("every turn carries the thread's mode as the worker CLI runs it", async () => {
    await message(await seedThread("plan", "acceptEdits"));
    await message(await seedThread(null, "plan"));
    await message(await seedThread(null, "acceptEdits"));
    await message(await seedThread("default", "plan"));
    await message(await seedThread("bypassPermissions", "plan"));
    expect(sent.map((body) => body.permissionMode)).toEqual([
      "plan",
      "plan",
      "bypassPermissions",
      "bypassPermissions",
      "bypassPermissions",
    ]);
    // Plan turns get read-only integration tools only.
    expect(mcpPlanFlags).toEqual([true, true, false, false, false]);
  });

  test("a runtime without plan mode never gets a Plan-mode turn (fail closed)", async () => {
    runtimeHasPlan = false;
    await message(await seedThread("plan", "acceptEdits"));
    expect(sent).toEqual([]);
    expect(mutations).toEqual(["threadRuns:noteDeliveryFailure"]);
    // Other modes don't need it.
    await message(await seedThread("acceptEdits", "plan"));
    expect(sent.map((body) => body.permissionMode)).toEqual([
      "bypassPermissions",
    ]);
  });

  test("a follow-up fetches the thread's sibling branches and PR heads", async () => {
    const sessionId = await seedThread(null, "acceptEdits");
    const { threadId } = (await db.get("sessions", sessionId)) as {
      threadId: string;
    };
    // A sibling worker opened PR #12 after this session started.
    await db.insert("sessions", {
      organizationId: "org_1",
      threadId,
      agentKey: "reviewer",
      prNumber: 12,
    });
    await message(sessionId);
    expect(sent[0]?.fetchRefs).toEqual([
      "refs/heads/handoff/hnd-1-*",
      "refs/pull/12/head",
    ]);
  });

  test("a session whose thread is gone runs read-only", async () => {
    await message(await seed("edit-code"));
    expect(sent[0]?.permissionMode).toBe("plan");
  });
});

describe("runs whose start was never confirmed", () => {
  const unconfirmed = async () => {
    const sessionId = await seed("edit-code");
    // Claimed (run-as recorded), but the start request timed out.
    await db.patch("sessions", sessionId, { runnerName: undefined });
    return sessionId;
  };

  test("runHandle derives the runtime's runner name for a claimed session", async () => {
    const sessionId = await unconfirmed();
    const handle = (await handlerOf(threadRuns.runHandle)(memberCtx(), {
      sessionId,
    })) as { runnerName: string; started: boolean };
    expect(handle).toMatchObject({
      runnerName: `session:${sessionId}`,
      started: false,
    });
    await db.patch("sessions", sessionId, { runAsUserId: undefined });
    expect(
      await handlerOf(threadRuns.runHandle)(memberCtx(), { sessionId })
    ).toBeNull();
  });

  test("messageRun still refuses it (as ended)", async () => {
    await message(await unconfirmed());
    expect(sent).toEqual([]);
    expect(mutations).toEqual(["threadRuns:noteDeliveryFailure"]);
    expect(mutationArgs[0]).toMatchObject({ reason: "ended" });
  });

  test("stopRun stops it under the derived name; a 404 is fine", async () => {
    const sessionId = await unconfirmed();
    const stop = () =>
      handlerOf(threadRuns.stopRun)(actionCtx(), { sessionId });
    await stop();
    expect(stops).toEqual([
      expect.objectContaining({
        sessionId,
        runnerName: `session:${sessionId}`,
        userId: "workspace",
      }),
    ]);
    stopError = new realWorker.WorkerError("no such run", {
      code: "not_found",
      status: 404,
    });
    expect(await stop()).toBeNull();
    stopError = new Error("network down");
    expect(await stop()).toBeNull();
  });
});

describe("messageRun delivery failures", () => {
  const failWith = async (error: Error) => {
    messageError = error;
    mutationArgs = [];
    await message(await seed("edit-code"));
    return mutationArgs[0];
  };

  test("a 404 or 409 means the session ended; anything else is unreachable", async () => {
    const { WorkerError } = realWorker;
    expect(
      await failWith(
        new WorkerError("gone", { code: "not_found", status: 404 })
      )
    ).toMatchObject({ reason: "ended" });
    expect(
      await failWith(
        new WorkerError("stopped", { code: "invalid_state", status: 409 })
      )
    ).toMatchObject({ reason: "ended" });
    expect(
      await failWith(new WorkerError("boom", { code: "internal", status: 503 }))
    ).toMatchObject({ reason: "unreachable", error: "boom" });
    expect(
      await failWith(new WorkerError("timeout", { code: "unreachable" }))
    ).toMatchObject({ reason: "unreachable" });
  });
});

describe("messageRun messageId", () => {
  /** A session whose transcript holds the follow-up, as forwardToSession stores it. */
  const seedFollowUp = async () => {
    const sessionId = await seed("edit-code");
    await db.insert("sessionItems", {
      sessionId,
      seq: 0,
      type: "message",
      authorId: "lead",
      text: "Add the null test.",
    });
    await db.insert("sessionItems", {
      sessionId,
      seq: 1,
      type: "thought",
      text: "On it.",
    });
    const itemId = await db.insert("sessionItems", {
      sessionId,
      seq: 2,
      type: "message",
      authorId: "lead",
      text: "Add the null test.",
    });
    return { sessionId, itemId };
  };

  test("carries the stored message's id", async () => {
    const { sessionId, itemId } = await seedFollowUp();
    await message(sessionId);
    expect(sent[0]?.messageId).toBe(`message:${itemId}`);
  });

  test("a timed-out delivery is retried once with the same id", async () => {
    const { sessionId, itemId } = await seedFollowUp();
    messageError = new realWorker.WorkerError("timeout", {
      code: "unreachable",
    });
    await message(sessionId);
    expect(attempts.map((attempt) => attempt.messageId)).toEqual([
      `message:${itemId}`,
      `message:${itemId}`,
    ]);
    expect(mutations).toEqual(["threadRuns:noteDeliveryFailure"]);
  });

  test("an ended session is not retried", async () => {
    const { sessionId } = await seedFollowUp();
    messageError = new realWorker.WorkerError("gone", {
      code: "not_found",
      status: 404,
    });
    await message(sessionId);
    expect(attempts).toHaveLength(1);
  });

  test("without a stored message it goes out once, without an id", async () => {
    const sessionId = await seed("edit-code");
    await message(sessionId);
    expect(sent[0]).not.toHaveProperty("messageId");
  });
});

describe("secrets withheld on an external-origin thread", () => {
  const seedStart = async (source: { kind: string; label: string }) => {
    const threadId = await db.insert("threads", {
      organizationId: "org_1",
      number: 9,
      title: "Checkout 500s",
      status: "progress",
      source,
    });
    const installationId = await db.insert("githubInstallations", {
      installationId: 4242,
    });
    const repositoryId = await db.insert("repositories", {
      installationId,
      githubRepoId: 777,
      fullName: "acme/shop",
      cloneUrl: "https://github.com/acme/shop.git",
      defaultBranch: "main",
      sandboxSize: "small",
    });
    await db.insert("repositorySecrets", {
      repositoryId,
      name: "STRIPE_KEY",
      valueEnc: "enc",
    });
    const roleId = await db.insert("agentRoles", {
      permission: "edit-code",
      instructions: "Fix it.",
    });
    await db.insert("harnessConnections", {
      organizationId: "org_1",
      userId: "workspace",
      scope: "workspace",
      harnessId: "claude-code",
      status: "connected",
    });
    const sessionId = await db.insert("sessions", {
      organizationId: "org_1",
      threadId,
      harnessId: "claude-code",
      agentKey: "fixer",
      roleId,
      repositoryId,
      state: "starting",
      task: "Fix the 500s.",
    });
    return { sessionId, threadId };
  };

  const loadTarget = async (sessionId: string) =>
    (await handlerOf(threadRuns.loadRunTarget)({ db }, { sessionId })) as {
      ok: boolean;
      target: {
        secretsWithheld: boolean;
        repo: { secrets: { name: string }[] };
      };
    };

  const withheldNotes = (threadId: string) =>
    [...(db.tables.get("threadActivities")?.values() ?? [])].filter(
      (row) =>
        row.threadId === threadId &&
        row.type === "event" &&
        row.text === SECRETS_WITHHELD_NOTE
    );

  test("a signal thread nobody joined starts without secrets, noted once", async () => {
    const { sessionId, threadId } = await seedStart({
      kind: "sentry",
      label: "Sentry error",
    });
    const loaded = await loadTarget(sessionId);
    expect(loaded.ok).toBe(true);
    expect(loaded.target.secretsWithheld).toBe(true);
    expect(loaded.target.repo.secrets).toEqual([]);

    const markStarted = handlerOf(threadRuns.markStarted);
    await markStarted(
      { db },
      { sessionId, runnerName: "session:a", secretsWithheld: true }
    );
    await markStarted(
      { db },
      { sessionId, runnerName: "session:a", secretsWithheld: true }
    );
    expect(withheldNotes(threadId)).toHaveLength(1);
    expect(withheldNotes(threadId)[0]).toMatchObject({ kind: "status" });
  });

  test("a manual thread's run gets its secrets and no note", async () => {
    const { sessionId, threadId } = await seedStart({
      kind: "manual",
      label: "Manual",
    });
    const loaded = await loadTarget(sessionId);
    expect(loaded.target.secretsWithheld).toBe(false);
    expect(loaded.target.repo.secrets.map((s) => s.name)).toEqual([
      "STRIPE_KEY",
    ]);
    await handlerOf(threadRuns.markStarted)(
      { db },
      { sessionId, runnerName: "session:a" }
    );
    expect(withheldNotes(threadId)).toEqual([]);
  });
});
