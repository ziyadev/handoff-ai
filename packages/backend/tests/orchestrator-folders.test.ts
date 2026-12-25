import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { Id } from "../convex/_generated/dataModel";
import {
  attachRepository,
  buildFolderTools,
  localFolderPaths,
  pickFolderForThread,
  repositoryName,
  resolveFolderForTask,
  threadOwner,
} from "../convex/orchestratorFolders";
import { newTurnState } from "../convex/orchestratorTools";
import { insertLocalRepository } from "../convex/repositories";
import { FakeDb } from "./fake-db";

// The desktop app's add_folder tool: a path the person gives is checked by
// the local runtime, added once as a local repository and becomes the
// thread's repository; without a path the folder dialog runs in its own
// action, which wakes the orchestrator with the outcome (or "type the
// path" when no dialog can open).

const ORG = "org_1";
const USER = "user_1";
const ENV_KEYS = [
  "HANDOFF_DESKTOP",
  "HARNESS_WORKER_URL",
  "SERVICE_SECRET",
] as const;

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const handlerOf = (fn: unknown): Handler =>
  (fn as { _handler: Handler })._handler;

/** The internal functions the tool runs, by name. */
const HANDLERS: Record<string, Handler> = {
  "orchestratorFolders:threadOwner": handlerOf(threadOwner),
  "orchestratorFolders:attachRepository": handlerOf(attachRepository),
  "orchestratorFolders:repositoryName": handlerOf(repositoryName),
  "orchestratorFolders:localFolderPaths": handlerOf(localFolderPaths),
  "repositories:insertLocalRepository": handlerOf(insertLocalRepository),
};

interface WorkerCall {
  body: Record<string, unknown>;
  path: string;
}

let db: FakeDb;
let scheduled: { args: unknown; name: string }[];
let wakes: Record<string, unknown>[];
let workerCalls: WorkerCall[];
let workerAnswer: (call: WorkerCall) => unknown;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

const ctx = () => {
  const run = (ref: unknown, args: unknown) => {
    const name = getFunctionName(ref as never);
    if (name === "orchestratorWake:wake") {
      wakes.push(args as Record<string, unknown>);
      return Promise.resolve(null);
    }
    const handler = HANDLERS[name];
    if (!handler) {
      throw new Error(`unexpected call ${name}`);
    }
    return handler({ db }, args);
  };
  return {
    runQuery: run,
    runMutation: run,
    scheduler: {
      runAfter: (_delay: number, ref: unknown, args: unknown) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
    },
  } as never;
};

const newThread = async (): Promise<Id<"threads">> =>
  (await db.insert("threads", {
    organizationId: ORG,
    createdBy: USER,
    title: "Hi",
    status: "todo",
  })) as Id<"threads">;

const addFolderTool = (
  threadId: Id<"threads">,
  agentKey?: string,
  name: "add_folder" | "find_folder" = "add_folder"
) => {
  const turn = newTurnState();
  const tools = buildFolderTools(ctx(), {
    threadId,
    turn,
    report: () => undefined,
    ...(agentKey ? { agentKey } : {}),
  });
  const tool = tools[name] as
    | { execute: (input: unknown, options: unknown) => Promise<unknown> }
    | undefined;
  return {
    tool,
    turn,
    call: async (input: Record<string, unknown>) =>
      (await tool?.execute(input, {
        toolCallId: "call_1",
        messages: [],
      })) as Record<string, unknown>,
  };
};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
  }
  process.env.HANDOFF_DESKTOP = "1";
  process.env.HARNESS_WORKER_URL = "http://127.0.0.1:9";
  process.env.SERVICE_SECRET = "secret";
  db = new FakeDb();
  scheduled = [];
  wakes = [];
  workerCalls = [];
  workerAnswer = (call) => ({
    ok: true,
    path: call.body.path,
    branch: "main",
    name: "shop",
    cloneUrl: `file://${String(call.body.path)}`,
  });
  globalThis.fetch = ((url: string, init: RequestInit) => {
    const call = {
      path: new URL(url).pathname,
      body: JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>,
    };
    workerCalls.push(call);
    return Promise.resolve(Response.json(workerAnswer(call)));
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnv[key];
    }
  }
});

describe("add_folder", () => {
  test("only the lead in the desktop app has it", async () => {
    const threadId = await newThread();
    expect(addFolderTool(threadId).tool).toBeDefined();
    expect(addFolderTool(threadId, "qa").tool).toBeUndefined();
    delete process.env.HANDOFF_DESKTOP;
    expect(addFolderTool(threadId).tool).toBeUndefined();
  });

  test("a path is added and becomes the thread's repository", async () => {
    const threadId = await newThread();
    const { call, turn } = addFolderTool(threadId);
    const result = await call({ path: "/home/me/shop" });
    expect(result).toMatchObject({ ok: true });
    expect(String(result.added)).toContain("local/shop");
    expect(String(result.added)).toContain("this thread's repository");
    expect(workerCalls).toEqual([
      {
        path: "/local-repo/inspect",
        body: { path: "/home/me/shop", initGit: false },
      },
    ]);
    const [repo] = db.rows("repositories");
    expect(repo).toMatchObject({
      organizationId: ORG,
      kind: "local",
      localPath: "/home/me/shop",
      fullName: "local/shop",
      addedBy: USER,
    });
    expect(await db.get("threads", threadId)).toMatchObject({
      repositoryId: repo?._id,
      repoFullName: "local/shop",
    });
    expect(turn.toolCalls).toEqual(["add_folder"]);
  });

  test("the same folder twice is added once", async () => {
    const threadId = await newThread();
    await addFolderTool(threadId).call({ path: "/home/me/shop" });
    const other = await newThread();
    const again = await addFolderTool(other).call({ path: "/home/me/shop" });
    expect(String(again.added)).toContain("was already added");
    expect(db.rows("repositories")).toHaveLength(1);
  });

  test("a thread that has a repository keeps it", async () => {
    const threadId = await newThread();
    await addFolderTool(threadId).call({ path: "/home/me/shop" });
    const second = await addFolderTool(threadId).call({
      path: "/home/me/blog",
    });
    expect(String(second.added)).not.toContain("this thread's repository");
    expect(await db.get("threads", threadId)).toMatchObject({
      repoFullName: "local/shop",
    });
  });

  test("a folder without git is added as is (direct), never git-initialised", async () => {
    workerAnswer = (current) => ({
      ok: true,
      path: current.body.path,
      branch: "main",
      name: "notes",
      cloneUrl: "file:///home/me/notes",
      direct: true,
    });
    const threadId = await newThread();
    const result = await addFolderTool(threadId).call({
      path: "/home/me/notes",
      initGit: true,
    });
    expect(result).toMatchObject({ ok: true, repository: "local/notes" });
    expect(String(result.added)).toContain("plain folder");
    expect(workerCalls[0]?.body).toEqual({
      path: "/home/me/notes",
      initGit: false,
    });
    expect(db.rows("repositories")[0]).toMatchObject({
      localPath: "/home/me/notes",
      localMode: "direct",
    });
  });

  test("a folder that got git since is switched to the branch flow", async () => {
    let direct: boolean = true as boolean;
    workerAnswer = (current) => ({
      ok: true,
      path: current.body.path,
      branch: direct ? "main" : "trunk",
      name: "notes",
      cloneUrl: "file:///home/me/notes",
      direct,
    });
    const threadId = await newThread();
    await addFolderTool(threadId).call({ path: "/home/me/notes" });
    direct = false;
    await addFolderTool(threadId).call({ path: "/home/me/notes" });
    const [repo] = db.rows("repositories");
    expect(repo?.localMode).toBeUndefined();
    expect(repo?.defaultBranch).toBe("trunk");
  });

  test("without a path the dialog opens in its own action", async () => {
    const threadId = await newThread();
    const result = await addFolderTool(threadId).call({});
    expect(result.opened).toBe(true);
    expect(scheduled).toEqual([
      { name: "orchestratorFolders:pickFolderForThread", args: { threadId } },
    ]);
    expect(workerCalls).toHaveLength(0);
  });
});

describe("pickFolderForThread", () => {
  const pick = async (threadId: Id<"threads">) =>
    await handlerOf(pickFolderForThread)(ctx(), { threadId });

  test("the picked folder is added and the orchestrator is woken", async () => {
    workerAnswer = (call) =>
      call.path === "/local-repo/pick"
        ? { ok: true, path: "/home/me/shop" }
        : {
            ok: true,
            path: "/home/me/shop",
            branch: "main",
            name: "shop",
            cloneUrl: "file:///home/me/shop",
          };
    const threadId = await newThread();
    await pick(threadId);
    expect(workerCalls.map((call) => call.path)).toEqual([
      "/local-repo/pick",
      "/local-repo/inspect",
    ]);
    expect(await db.get("threads", threadId)).toMatchObject({
      repoFullName: "local/shop",
    });
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ threadId, reason: "folder_picked" });
    expect(String(wakes[0]?.text)).toContain("The person picked a folder");
  });

  test("no dialog on this computer: told to ask for the path", async () => {
    workerAnswer = () => ({
      ok: false,
      code: "unavailable",
      message: "No folder dialog is available on this computer.",
    });
    const threadId = await newThread();
    await pick(threadId);
    expect(String(wakes[0]?.text)).toContain(
      "Ask the person to paste the folder's path"
    );
    expect(db.rows("repositories")).toHaveLength(0);
  });

  test("a cancelled dialog says so", async () => {
    workerAnswer = () => ({
      ok: false,
      code: "cancelled",
      message: "No folder was chosen.",
    });
    const threadId = await newThread();
    await pick(threadId);
    expect(String(wakes[0]?.text)).toContain("closed the folder dialog");
  });

  test("an unreachable runtime still wakes the orchestrator", async () => {
    globalThis.fetch = (() =>
      Promise.reject(
        new Error("connect ECONNREFUSED")
      )) as unknown as typeof fetch;
    const threadId = await newThread();
    await pick(threadId);
    expect(wakes).toHaveLength(1);
    expect(String(wakes[0]?.text)).toContain("paste the folder's path");
  });
});

describe("find_folder", () => {
  const candidates = (...list: [string, number][]) =>
    list.map(([path, score]) => ({
      path,
      name: path.split("/").at(-1),
      git: false,
      score,
    }));

  test("searches the computer, passing the folders already added", async () => {
    const threadId = await newThread();
    await addFolderTool(threadId).call({ path: "/home/me/shop" });
    workerAnswer = () => ({
      ok: true,
      candidates: candidates(["/home/me/Desktop/Budget", 100]),
    });
    const { call, turn } = addFolderTool(threadId, undefined, "find_folder");
    const result = await call({ query: "budget" });
    expect(workerCalls.at(-1)).toEqual({
      path: "/local-repo/find",
      body: { query: "budget", extraPaths: ["/home/me/shop"] },
    });
    expect(result).toMatchObject({
      ok: true,
      matches: [
        { path: "/home/me/Desktop/Budget", name: "Budget", git: false },
      ],
    });
    expect(String(result.next)).toContain("add_folder with the first path");
    expect(turn.toolCalls).toEqual(["find_folder"]);
  });

  test("close matches: ask; none: say so", async () => {
    const threadId = await newThread();
    workerAnswer = () => ({
      ok: true,
      candidates: candidates(["/a/site", 80], ["/b/site-old", 70]),
    });
    const tool = addFolderTool(threadId, undefined, "find_folder");
    expect(String((await tool.call({ query: "site" })).next)).toContain(
      "ask the person which one"
    );
    workerAnswer = () => ({ ok: true, candidates: [] });
    expect(String((await tool.call({ query: "zzz" })).next)).toContain(
      "No folder by that name"
    );
  });
});

describe("resolveFolderForTask", () => {
  const owner = { organizationId: ORG, userId: USER };

  test("a clear match is found and added in one step", async () => {
    workerAnswer = (call) =>
      call.path === "/local-repo/find"
        ? {
            ok: true,
            candidates: [
              {
                path: "/home/me/Desktop",
                name: "Desktop",
                git: false,
                score: 100,
              },
              {
                path: "/home/me/old/Desktop",
                name: "Desktop",
                git: false,
                score: 60,
              },
            ],
          }
        : {
            ok: true,
            path: call.body.path,
            branch: "main",
            name: "Desktop",
            cloneUrl: "file:///home/me/Desktop",
            direct: true,
          };
    const resolved = await resolveFolderForTask(ctx(), {
      ...owner,
      query: "my desktop",
    });
    expect(resolved).toMatchObject({
      ok: true,
      fullName: "local/Desktop",
      path: "/home/me/Desktop",
      direct: true,
    });
    expect(workerCalls.map((call) => call.path)).toEqual([
      "/local-repo/find",
      "/local-repo/inspect",
    ]);
  });

  test("ambiguous or missing: the candidates to offer, nothing added", async () => {
    workerAnswer = () => ({
      ok: true,
      candidates: [
        { path: "/a/site", name: "site", git: true, score: 100 },
        { path: "/b/site", name: "site", git: false, score: 100 },
      ],
    });
    const ambiguous = await resolveFolderForTask(ctx(), {
      ...owner,
      query: "site",
    });
    expect(ambiguous).toMatchObject({ ok: false, code: "ambiguous" });
    expect(ambiguous.ok ? [] : ambiguous.candidates).toHaveLength(2);
    workerAnswer = () => ({ ok: true, candidates: [] });
    expect(
      await resolveFolderForTask(ctx(), { ...owner, query: "nope" })
    ).toMatchObject({ ok: false, code: "not_found", candidates: [] });
    expect(db.rows("repositories")).toHaveLength(0);
  });

  test("a path is added directly", async () => {
    const resolved = await resolveFolderForTask(ctx(), {
      ...owner,
      path: "/home/me/shop",
    });
    expect(resolved).toMatchObject({ ok: true, fullName: "local/shop" });
    expect(workerCalls.map((call) => call.path)).toEqual([
      "/local-repo/inspect",
    ]);
  });
});
