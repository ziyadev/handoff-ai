import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Pull request lifecycle: merging deletes the handoff/ branch, cancelling a
// thread closes its draft PRs, a draft 422 falls back to a normal PR, and
// mark_pr_ready refuses a PR the branch itself made red. GitHub is a stubbed
// `fetch`; Convex reads and writes run on the in-memory FakeDb.

const ORG = "org_1";
const USER = "user_dana";
const MEMBERS = [
  {
    memberId: "m1",
    userId: USER,
    role: "owner",
    createdAt: 1,
    name: "Dana Lee",
    email: "dana@example.com",
    image: null,
  },
];

const active = () => ({
  userId: USER,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"] },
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

const threads = await import("../convex/threads");
const gitTools = await import("../convex/orchestratorGitTools");
const merge = await import("../convex/orchestratorMerge");
const threadRuns = await import("../convex/threadRuns");
const github = await import("../convex/github");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

interface Request {
  body: Record<string, unknown> | undefined;
  method: string;
  path: string;
}

let db: FakeDb;
let requests: Request[];
let scheduled: { args: Record<string, unknown>; name: string }[];
/** Status GitHub answers a branch delete with (204 = deleted). */
let deleteStatus: number;
/** Responses for POST /pulls, in order. */
let createPulls: Response[];
/** The PR branch head GitHub reports (null = 404). */
let branchHead: { committedAt: number; sha: string } | null;
/** Check runs of the newest base commit (`base1`); null = no base commits. */
let baseRuns: { conclusion: string; name: string }[] | null;
const realFetch = globalThis.fetch;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const prBody = (number: number, draft: boolean) => ({
  number,
  html_url: `https://github.com/acme/shop/pull/${number}`,
  title: "Fix",
  draft,
  state: "open",
  merged: false,
  node_id: "PR_node",
  head: { sha: "abc123" },
});

const PULL_PATH = /\/pulls\/(?<number>\d+)$/u;

const route = (request: Request): Response => {
  const { method, path } = request;
  if (method === "DELETE" && path.includes("/git/refs/heads/")) {
    return deleteStatus === 204
      ? new Response(null, { status: 204 })
      : json(deleteStatus, { message: "nope" });
  }
  if (method === "POST" && path.endsWith("/pulls")) {
    return createPulls.shift() ?? json(500, { message: "no response queued" });
  }
  if (method === "GET" && path.includes("/pulls?")) {
    return json(200, []);
  }
  const detail = PULL_PATH.exec(path);
  if (method === "GET" && detail) {
    return json(200, prBody(Number(detail.groups?.number), false));
  }
  if (method === "GET" && path.includes("/commits?sha=")) {
    return json(200, baseRuns ? [{ sha: "base1" }] : []);
  }
  if (method === "GET" && path.includes("/commits/base1/check-runs")) {
    const runs = (baseRuns ?? []).map((run, index) => ({
      id: index + 1,
      name: run.name,
      status: "completed",
      conclusion: run.conclusion,
    }));
    return json(200, { check_runs: runs, total_count: runs.length });
  }
  if (method === "GET" && path.includes("/commits/")) {
    return json(200, { check_runs: [], statuses: [], total_count: 0 });
  }
  if (method === "GET" && path.includes("/branches/")) {
    return branchHead
      ? json(200, {
          commit: {
            sha: branchHead.sha,
            commit: {
              committer: {
                date: new Date(branchHead.committedAt).toISOString(),
              },
            },
          },
        })
      : json(404, { message: "Not Found" });
  }
  if (method === "GET") {
    return json(200, []);
  }
  return json(200, {});
};

const stubFetch = (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input));
  const raw = init?.body;
  const request: Request = {
    method: init?.method ?? "GET",
    path: `${url.pathname}${url.search}`,
    body: typeof raw === "string" ? JSON.parse(raw) : undefined,
  };
  requests.push(request);
  return Promise.resolve(route(request));
};

const deletes = () => requests.filter((request) => request.method === "DELETE");

const rows = (table: string) => db.rows(table) as Row[];

const nameOf = (ref: never): string => {
  try {
    return getFunctionName(ref);
  } catch {
    return "component";
  }
};

const makeCtx = () => ({
  db,
  runQuery: (ref: never, args: Record<string, unknown>) => {
    const name = nameOf(ref);
    if (name === "orchestratorGitTools:loadCancelTarget") {
      return handlerOf(gitTools.loadCancelTarget)({ db }, args);
    }
    if (name === "threadRuns:loadReadyTarget") {
      return handlerOf(threadRuns.loadReadyTarget)({ db }, args);
    }
    return Promise.resolve(MEMBERS);
  },
  runMutation: (ref: never, args: Record<string, unknown>) => {
    const name = nameOf(ref);
    if (name === "orchestratorGitTools:markCancelledPrClosed") {
      return handlerOf(gitTools.markCancelledPrClosed)(makeCtx(), args);
    }
    if (name === "orchestratorMerge:recordMerge") {
      return Promise.resolve(null);
    }
    if (name === "orchestratorMerge:watchCi") {
      return handlerOf(merge.watchCi)(makeCtx(), args);
    }
    return Promise.resolve(
      (args as { config?: unknown }).config ? { ok: true } : MEMBERS
    );
  },
  scheduler: {
    runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
      scheduled.push({ name: getFunctionName(ref as never), args });
      return Promise.resolve("job");
    },
  },
});

beforeEach(() => {
  db = new FakeDb();
  requests = [];
  scheduled = [];
  deleteStatus = 204;
  createPulls = [];
  branchHead = null;
  baseRuns = null;
  globalThis.fetch = stubFetch as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const seedRepo = async () => {
  const installationId = await db.insert("githubInstallations", {
    installationId: 4242,
  });
  return await db.insert("repositories", {
    installationId,
    githubRepoId: 777,
    fullName: "acme/shop",
    defaultBranch: "main",
  });
};

// ---- Merge deletes the branch ------------------------------------------------------------------

const MERGE_ARGS = {
  approvalId: "threadActivities:99",
  approvalResolvedAt: Date.now(),
  bypass: true,
  method: "squash",
};

const mergeWith = async (branch: string) => {
  const repositoryId = await seedRepo();
  const sessionId = await db.insert("sessions", {
    prNumber: 30,
    repositoryId,
    branch,
  });
  return await handlerOf(merge.mergePullRequest)(makeCtx(), {
    ...MERGE_ARGS,
    sessionId,
    branch,
  });
};

describe("merge cleans up the branch", () => {
  test("a handoff/ branch is deleted after the merge", async () => {
    await expect(mergeWith("handoff/hnd-1-fixer")).resolves.toEqual({
      number: 30,
      merged: true,
    });
    expect(deletes().map((request) => request.path)).toEqual([
      "/repos/acme/shop/git/refs/heads/handoff/hnd-1-fixer",
    ]);
  });

  test("404 and 422 on delete are ignored", async () => {
    for (const status of [404, 422]) {
      deleteStatus = status;
      requests = [];
      // biome-ignore lint/performance/noAwaitInLoops: one scenario at a time.
      await expect(mergeWith("handoff/hnd-1-fixer")).resolves.toMatchObject({
        merged: true,
      });
      expect(deletes()).toHaveLength(1);
    }
  });

  test("a delete failure does not fail the merge", async () => {
    deleteStatus = 403;
    await expect(mergeWith("handoff/hnd-1-fixer")).resolves.toMatchObject({
      merged: true,
    });
    expect(deletes()).toHaveLength(1);
  });

  test("a branch outside handoff/ is never deleted", async () => {
    await expect(mergeWith("feature/login")).resolves.toMatchObject({
      merged: true,
    });
    expect(deletes()).toHaveLength(0);
    await expect(
      gitTools.deleteBranch("tok", "acme/shop", "main")
    ).rejects.toThrow("not a handoff/ branch");
    expect(deletes()).toHaveLength(0);
  });
});

// ---- Cancelling closes draft PRs ---------------------------------------------------------------

const cancelScenario = async () => {
  const repositoryId = await seedRepo();
  const { threadId } = (await handlerOf(threads.create)(makeCtx(), {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  })) as { threadId: string };
  const thread = rows("threads").find((row) => row._id === threadId) as Row;
  const worker = async (key: string, number: number, state: string) => {
    const sessionId = await db.insert("sessions", {
      threadId,
      agentKey: key,
      prNumber: number,
      repositoryId,
      branch: `handoff/hnd-${thread.number}-${key}`,
      state: "finished",
    });
    await db.insert("threadAgents", {
      threadId,
      key,
      kind: "worker",
      sessionId,
      status: "done",
    });
    await db.insert("threadActivities", {
      threadId,
      type: "pr",
      number,
      state,
      at: number,
    });
    await db.insert("threadLinks", {
      threadId,
      prNumber: number,
      state: state === "draft" ? "Draft" : "Open",
      at: number,
    });
    return sessionId;
  };
  await worker("drafter", 11, "draft");
  await worker("reviewer", 12, "open");
  return threadId;
};

const setStatus = async (threadId: string, status: string) => {
  await handlerOf(threads.setStatus)(makeCtx(), { threadId, status });
};

const runCancelJobs = async () => {
  for (const job of scheduled.filter(
    (item) => item.name === "orchestratorGitTools:closeCancelledPullRequest"
  )) {
    // biome-ignore lint/performance/noAwaitInLoops: jobs run in order.
    await handlerOf(gitTools.closeCancelledPullRequest)(makeCtx(), job.args);
  }
};

const cardState = (number: number) =>
  rows("threadActivities").find(
    (row) => row.type === "pr" && row.number === number
  )?.state;

describe("cancelling a thread", () => {
  test("closes only the draft PR, deletes its branch and names the open one", async () => {
    const threadId = await cancelScenario();
    await setStatus(threadId, "cancelled");
    const jobs = scheduled.filter(
      (item) => item.name === "orchestratorGitTools:closeCancelledPullRequest"
    );
    expect(jobs).toHaveLength(1);
    await runCancelJobs();
    const patches = requests.filter((request) => request.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(patches[0]?.path).toBe("/repos/acme/shop/pulls/11");
    expect(patches[0]?.body).toEqual({ state: "closed" });
    const comment = requests.find((request) => request.method === "POST");
    expect(String(comment?.body?.body)).toContain("was cancelled");
    expect(deletes().map((request) => request.path)).toHaveLength(1);
    expect(deletes()[0]?.path).toContain("handoff/hnd-");
    expect(cardState(11)).toBe("closed");
    expect(cardState(12)).toBe("open");
    expect(rows("threadLinks").find((row) => row.prNumber === 11)?.state).toBe(
      "Closed"
    );
    const events = rows("threadActivities")
      .filter((row) => row.type === "event")
      .map((row) => String(row.text));
    expect(
      events.some((text) => text.includes("PR #12 is still open on GitHub."))
    ).toBe(true);
  });

  test("done and failed close nothing", async () => {
    for (const status of ["done", "failed"]) {
      db = new FakeDb();
      scheduled = [];
      // biome-ignore lint/performance/noAwaitInLoops: one scenario at a time.
      const threadId = await cancelScenario();
      await setStatus(threadId, status);
      expect(scheduled.map((item) => item.name)).not.toContain(
        "orchestratorGitTools:closeCancelledPullRequest"
      );
    }
  });
});

// ---- Draft fallback ----------------------------------------------------------------------------

const PR_INPUT = {
  base: "main",
  body: "b",
  head: "handoff/hnd-1-fixer",
  title: "t",
  draft: true,
};

describe("draft fallback", () => {
  test("a draft 422 retries as a normal PR and says so", async () => {
    createPulls = [
      json(422, {
        message: "Draft pull requests are not supported in this repository.",
      }),
      json(201, prBody(40, false)),
    ];
    const pr = await github.createPullRequest("tok", "acme/shop", PR_INPUT);
    expect(pr).toMatchObject({
      number: 40,
      draft: false,
      draftUnsupported: true,
    });
    const posts = requests.filter((request) => request.method === "POST");
    expect(posts.map((request) => request.body?.draft)).toEqual([true, false]);
  });

  test("another 422 is not retried", async () => {
    createPulls = [json(422, { message: "Validation Failed" })];
    await expect(
      github.createPullRequest("tok", "acme/shop", PR_INPUT)
    ).rejects.toThrow("422");
    expect(
      requests.filter((request) => request.method === "POST")
    ).toHaveLength(1);
  });

  test("an existing open PR still wins over the retry", async () => {
    createPulls = [json(422, { message: "A pull request already exists" })];
    const existing = { ...prBody(41, true) };
    const previous = globalThis.fetch;
    globalThis.fetch = ((input: unknown, init?: RequestInit) =>
      String(input).includes("/pulls?") && (init?.method ?? "GET") === "GET"
        ? Promise.resolve(json(200, [existing]))
        : stubFetch(input, init)) as unknown as typeof fetch;
    const pr = await github.createPullRequest("tok", "acme/shop", PR_INPUT);
    globalThis.fetch = previous;
    expect(pr.number).toBe(41);
    expect(pr.draftUnsupported).toBeUndefined();
  });
});

// ---- mark_pr_ready gate ------------------------------------------------------------------------

const readySession = async (
  verdict: string,
  failing: string[],
  baseFailing: string[],
  options: { baseUnknown?: boolean; threadId?: string } = {}
) => {
  const repositoryId = await db.insert("repositories", {
    installationId: await db.insert("githubInstallations", {
      installationId: 4242,
    }),
    githubRepoId: 777,
    fullName: "acme/shop",
    defaultBranch: "main",
    ...(options.baseUnknown
      ? {}
      : {
          baseHealth: {
            state: baseFailing.length > 0 ? "red" : "green",
            failingChecks: baseFailing,
            checkedAt: Date.now(),
          },
        }),
  });
  const sessionId = await db.insert("sessions", {
    prNumber: 30,
    repositoryId,
    threadId: options.threadId ?? "threads:1",
    agentKey: "fixer",
    branch: "handoff/hnd-1-fixer",
    ci: {
      seq: 1,
      state: "complete",
      since: 1,
      attempt: 1,
      headSha: "abc123",
      verdict,
    },
  });
  for (const name of failing) {
    // biome-ignore lint/performance/noAwaitInLoops: few rows.
    await db.insert("sessionChecks", {
      sessionId,
      runKey: `check:${name}`,
      headSha: "abc123",
      name,
      status: "failed",
      updatedAt: 1,
    });
  }
  return sessionId;
};

const markReady = async (sessionId: string) =>
  await handlerOf(threadRuns.markPullRequestReady)(makeCtx(), { sessionId });

describe("mark_pr_ready gate", () => {
  test("refused when the branch caused the failure", async () => {
    const sessionId = await readySession("failing", ["unit", "lint"], ["lint"]);
    await expect(markReady(sessionId)).rejects.toThrow(
      "CI is failing on PR #30 because of this branch (unit)"
    );
    expect(requests).toHaveLength(0);
  });

  test("allowed when every failure is pre-existing", async () => {
    const sessionId = await readySession("failing", ["lint"], ["lint"]);
    await expect(markReady(sessionId)).resolves.toEqual({ number: 30 });
  });

  test("allowed while CI is pending, passing or absent", async () => {
    for (const verdict of ["pending", "passing", "none"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one scenario at a time.
      const sessionId = await readySession(verdict, [], []);
      await expect(markReady(sessionId)).resolves.toEqual({ number: 30 });
    }
  });
});

describe("mark_pr_ready honours a person's merge approval", () => {
  const approve = async (
    resolvedAt: number,
    state = "approved",
    threadId = "threads:1"
  ) =>
    await db.insert("threadActivities", {
      threadId,
      type: "approval",
      at: resolvedAt - 10,
      authorId: "lead",
      question: "Merge despite failing CI?",
      detail: "",
      state,
      resolvedAt,
      purpose: { kind: "merge", agent: "fixer" },
    });

  test("a merge approval after the latest push lets a failing PR be marked ready", async () => {
    const sessionId = await readySession("failing", ["unit"], []);
    branchHead = { sha: "abc123", committedAt: Date.now() - 60_000 };
    await approve(Date.now() - 1000);
    await expect(markReady(sessionId)).resolves.toEqual({ number: 30 });
  });

  test("an approval from before the latest push, or a pending one, doesn't", async () => {
    const sessionId = await readySession("failing", ["unit"], []);
    branchHead = { sha: "abc123", committedAt: Date.now() - 1000 };
    await approve(Date.now() - 60_000);
    await expect(markReady(sessionId)).rejects.toThrow(
      "because of this branch (unit)"
    );
    // Another thread: only a pending ask and a used approval.
    branchHead = null;
    const other = await readySession("failing", ["unit"], [], {
      threadId: "threads:2",
    });
    await approve(Date.now(), "pending", "threads:2");
    const used = await approve(Date.now(), "approved", "threads:2");
    db.patch("threadActivities", used as never, { consumedAt: Date.now() });
    await expect(markReady(other)).rejects.toThrow(
      "because of this branch (unit)"
    );
  });
});

describe("mark_pr_ready blames only the branch's own failures", () => {
  test("failures also red on main are named pre-existing", async () => {
    const sessionId = await readySession("failing", ["unit", "lint"], ["lint"]);
    const error = await markReady(sessionId).catch((caught: Error) => caught);
    const text = String((error as Error).message);
    expect(text).toContain("because of this branch (unit).");
    expect(text).toContain("lint also fails on main (pre-existing");
    expect(text).not.toContain("this branch (unit, lint)");
    expect(text).not.toContain("overrideCi");
  });

  test("an unknown base health reads main live before blaming the branch", async () => {
    baseRuns = [
      { name: "lint", conclusion: "failure" },
      { name: "unit", conclusion: "success" },
    ];
    const allOnMain = await readySession("failing", ["lint"], [], {
      baseUnknown: true,
    });
    await expect(markReady(allOnMain)).resolves.toEqual({ number: 30 });
    const mixed = await readySession("failing", ["unit", "lint"], [], {
      baseUnknown: true,
    });
    const error = await markReady(mixed).catch((caught: Error) => caught);
    expect(String((error as Error).message)).toContain(
      "because of this branch (unit). lint also fails on main"
    );
  });
});

describe("merge gate keeps CI watched", () => {
  test("a pending-CI refusal starts the CI poll for the PR head", async () => {
    const repositoryId = await seedRepo();
    const sessionId = await db.insert("sessions", {
      prNumber: 30,
      repositoryId,
      branch: "handoff/hnd-1-fixer",
      ci: {
        seq: 2,
        state: "complete",
        since: 1,
        attempt: 1,
        headSha: "old",
        verdict: "failing",
      },
    });
    const error = await handlerOf(merge.mergePullRequest)(makeCtx(), {
      sessionId,
      branch: "handoff/hnd-1-fixer",
      bypass: true,
      method: "squash",
    }).catch((caught: Error) => caught);
    expect(String((error as Error).message)).toContain("Call wait with on ci.");
    const session = rows("sessions").find(
      (row) => row._id === sessionId
    ) as Row & {
      ci: { headSha?: string; seq: number; state: string };
    };
    expect(session.ci).toMatchObject({
      seq: 3,
      state: "polling",
      headSha: "abc123",
    });
    expect(scheduled.map((job) => job.name)).toContain("threadCiPoll:poll");
  });
});
