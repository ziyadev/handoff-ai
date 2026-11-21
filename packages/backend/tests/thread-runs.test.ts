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
const realWorker = await import("../convex/harnessWorker");
mock.module("../convex/harnessWorker", () => ({
  ...realWorker,
  messageRunRequest: (identity: object, run: object) => {
    sent.push({ ...identity, ...run });
    return Promise.resolve();
  },
}));

const realWorkerMcp = await import("../convex/workerMcp");
mock.module("../convex/workerMcp", () => ({
  ...realWorkerMcp,
  workerMcpForSession: () => Promise.resolve({ servers: [], names: [] }),
}));

const threadRuns = await import("../convex/threadRuns");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

let db: FakeDb;
let mutations: string[];

const actionCtx = () => ({
  runQuery: (ref: never, args: unknown) => {
    const name = getFunctionName(ref);
    if (name === "threadRuns:historySeedFor") {
      return handlerOf(threadRuns.historySeedFor)({ db }, args);
    }
    if (name !== "threadRuns:runHandle") {
      throw new Error(`unexpected query ${name}`);
    }
    return handlerOf(threadRuns.runHandle)({ db }, args);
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
  return await db.insert("sessions", {
    organizationId: "org_1",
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
    expect(sent[0]).toMatchObject({
      organizationId: "org_1",
      userId: "user_1",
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
