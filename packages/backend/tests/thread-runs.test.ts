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
/** Whether the (fake) runtime reports plan-mode support. */
let runtimeHasPlan = true;
const realWorker = await import("../convex/harnessWorker");
mock.module("../convex/harnessWorker", () => ({
  ...realWorker,
  messageRunRequest: (identity: object, run: object) => {
    sent.push({ ...identity, ...run });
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

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

let db: FakeDb;
let mutations: string[];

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
    if (name !== "threadRuns:runHandle") {
      throw new Error(`unexpected query ${name}`);
    }
    return handlerOf(threadRuns.runHandle)(memberCtx(), args);
  },
  runMutation: (ref: never) => {
    mutations.push(getFunctionName(ref));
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
  minted.length = 0;
  sent.length = 0;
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

  test("a session whose thread is gone runs read-only", async () => {
    await message(await seed("edit-code"));
    expect(sent[0]?.permissionMode).toBe("plan");
  });
});
