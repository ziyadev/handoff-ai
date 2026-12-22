import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// delegate `base` / `continue_branch`, the duplicate guard, and the refs
// sessionGit.runRepoFor sends to the runtime. In-memory db; the workspace
// guards allow; scheduled jobs are collected.

const ORG = "org_1";
const USER = "user_dana";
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

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const { runRepoFor } = await import("../convex/sessionGit");
const { seedFullTeam } = await import("./fixtures/full-team");

type Row = Record<string, unknown> & { _id: string };
type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

const makeCtx = (fakeDb: FakeDb) => {
  Object.assign(fakeDb, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  return {
    db: fakeDb,
    runQuery: () => Promise.resolve([]),
    runMutation: () => Promise.resolve({ ok: true, retryAfter: undefined }),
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

const errorText = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      const data = error.data as string | { message: string };
      return typeof data === "string" ? data : data.message;
    }
    return (error as Error).message;
  }
  throw new Error("expected an error");
};

interface Delegated {
  agentKey: string;
  baseRef?: string;
  branch: string;
  followUp: boolean;
  note?: string;
  sessionId: string;
}

const setup = async () => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });
  const repositoryId = await db.insert("repositories", {
    organizationId: ORG,
    installationId: "githubInstallations:1",
    githubRepoId: 2,
    owner: "acme",
    name: "shop",
    fullName: "acme/shop",
    defaultBranch: "main",
    private: true,
    htmlUrl: "https://github.com/acme/shop",
    cloneUrl: "https://github.com/acme/shop.git",
    addedBy: USER,
    addedAt: 1,
    updatedAt: 1,
    sandboxSize: "small",
  });
  let counter = 0;
  const delegate = (role: string, extra: Record<string, unknown> = {}) => {
    counter += 1;
    return run<Delegated>(threadOps.delegate, {
      threadId,
      roleSlug: role,
      task: `Task ${counter} for ${role}`,
      repositoryId,
      ...extra,
    });
  };
  return { threadId, repositoryId, delegate };
};

const session = (id: string) => rows("sessions").find((row) => row._id === id);

/** A worker's session after it finished: idle, branch pushed, PR open. */
const settle = (sessionId: string, fields: Record<string, unknown> = {}) =>
  db.patch("sessions", sessionId, {
    state: "waiting",
    runnerName: "runner-1",
    ...fields,
  });

beforeEach(async () => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
  await seedFullTeam(ctx as never, ORG);
});

describe("delegate base", () => {
  test("base: an agent key starts a reviewer from the fixer's branch", async () => {
    const { delegate } = await setup();
    const fixer = await delegate("fixer");
    settle(fixer.sessionId);
    const reviewer = await delegate("reviewer", { base: "@fixer" });
    const row = session(reviewer.sessionId);
    expect(reviewer.baseRef).toBe(fixer.branch);
    expect(reviewer.branch).not.toBe(fixer.branch);
    expect(row?.baseRef).toBe(fixer.branch);
    expect(row?.branch).toBe(reviewer.branch);
    expect(row?.sharedBranchOf).toBeUndefined();
    expect(reviewer.note).toContain("Starts from");
  });

  test("base: pr:<n> resolves by pull request number", async () => {
    const { delegate } = await setup();
    const fixer = await delegate("fixer");
    settle(fixer.sessionId, { prNumber: 84, prUrl: "https://x/pull/84" });
    const reviewer = await delegate("reviewer", { base: "pr:84" });
    expect(reviewer.baseRef).toBe(fixer.branch);
  });

  test("an unknown base is refused, lists valid workers, inserts nothing", async () => {
    const { delegate } = await setup();
    const fixer = await delegate("fixer");
    settle(fixer.sessionId);
    const before = rows("sessions").length;
    const message = await errorText(delegate("reviewer", { base: "ghost" }));
    expect(message).toContain("@fixer");
    expect(await errorText(delegate("reviewer", { base: "pr:9" }))).toContain(
      "matches no worker"
    );
    expect(rows("sessions")).toHaveLength(before);
  });
});

describe("delegate continue_branch", () => {
  test("the same idle worker continuing its own branch is a follow-up", async () => {
    const { delegate } = await setup();
    const fixer = await delegate("fixer");
    settle(fixer.sessionId, { prNumber: 84, prUrl: "https://x/pull/84" });
    const next = await delegate("fixer", {
      base: "fixer",
      continueBranch: true,
    });
    expect(next.followUp).toBe(true);
    expect(next.branch).toBe(fixer.branch);
  });

  test("a different editing role commits on the fixer's branch", async () => {
    const { delegate } = await setup();
    const fixer = await delegate("fixer");
    settle(fixer.sessionId, { prNumber: 84, prUrl: "https://x/pull/84" });
    const roles = rows("agentRoles");
    const editing = roles.find(
      (role) => role.slug !== "fixer" && role.permission !== "read-only"
    );
    if (!editing) {
      throw new Error("no second editing role in the seeded team");
    }
    const next = await delegate(String(editing.slug), {
      base: "fixer",
      continueBranch: true,
    });
    const row = session(next.sessionId);
    expect(next.branch).toBe(fixer.branch);
    expect(row?.branch).toBe(fixer.branch);
    expect(row?.sharedBranchOf).toBe(fixer.branch);
    expect(row?.prNumber).toBe(84);
    expect(next.agentKey).not.toBe("fixer");
    expect(next.note).toContain("PR #84");
  });

  test("is refused while the other worker runs, without a base, and for a read-only role", async () => {
    const { delegate } = await setup();
    const fixer = await delegate("fixer");
    const editing = rows("agentRoles").find(
      (role) => role.slug !== "fixer" && role.permission !== "read-only"
    );
    const readOnly = rows("agentRoles").find(
      (role) => role.permission === "read-only"
    );
    if (!(editing && readOnly)) {
      throw new Error("the seeded team needs an editing and a read-only role");
    }
    // The fixer is still starting.
    expect(
      await errorText(
        delegate(String(editing.slug), { base: "fixer", continueBranch: true })
      )
    ).toContain("still starting");
    settle(fixer.sessionId);
    expect(
      await errorText(
        delegate(String(readOnly.slug), { base: "fixer", continueBranch: true })
      )
    ).toContain("read-only");
    expect(
      await errorText(delegate(String(editing.slug), { continueBranch: true }))
    ).toContain("needs a base");
  });
});

describe("reused idle worker and base", () => {
  test("a base the idle worker doesn't work from starts a new run", async () => {
    const { delegate } = await setup();
    const fixer = await delegate("fixer");
    settle(fixer.sessionId);
    const reviewer = await delegate("reviewer");
    settle(reviewer.sessionId);
    // Same base: no base given, plain follow-up.
    const again = await delegate("reviewer");
    expect(again.followUp).toBe(true);
    settle(again.sessionId);
    const rebased = await delegate("reviewer", { base: "fixer" });
    expect(rebased.followUp).toBe(false);
    expect(rebased.agentKey).toBe(reviewer.agentKey);
    expect(rebased.baseRef).toBe(fixer.branch);
    expect(session(reviewer.sessionId)?.state).toBe("finished");
    settle(rebased.sessionId);
    // Now it already works from that base: a follow-up.
    const third = await delegate("reviewer", { base: "fixer" });
    expect(third.followUp).toBe(true);
  });
});

describe("duplicate delegation guard", () => {
  test("refuses the same task for the same role while it runs", async () => {
    const { threadId, repositoryId } = await setup();
    const input = {
      threadId,
      roleSlug: "fixer",
      task: "Fix the checkout bug.",
      repositoryId,
    };
    const first = await run<Delegated>(threadOps.delegate, input);
    expect(await errorText(run(threadOps.delegate, input))).toContain(
      "already started as @fixer a moment ago"
    );
    expect(rows("sessions")).toHaveLength(1);
    const other = await run<Delegated>(threadOps.delegate, {
      ...input,
      task: "Something else.",
    });
    expect(other.agentKey).not.toBe(first.agentKey);
  });
});

describe("runRepoFor", () => {
  test("returns the branch pattern, PR refs and the start ref", async () => {
    const { threadId, delegate } = await setup();
    const fixer = await delegate("fixer");
    settle(fixer.sessionId, { prNumber: 84 });
    const reviewer = await delegate("reviewer", { base: "fixer" });
    const threadDoc = rows("threads").find((row) => row._id === threadId);
    const [repository] = rows("repositories");
    const refs = await runRepoFor(ctx as never, {
      repository: repository as never,
      session: session(reviewer.sessionId) as never,
      thread: threadDoc as never,
    });
    expect(refs.branch).toBe("main");
    expect(refs.workBranch).toBe(reviewer.branch);
    expect(refs.startRef).toBe(fixer.branch);
    expect(refs.fetchRefs).toEqual([
      `refs/heads/handoff/hnd-${threadDoc?.number}-*`,
      "refs/pull/84/head",
    ]);
  });
});
