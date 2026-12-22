import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Thread assignment and owner routing (docs/plans/team-launch.md 2.3 to
// 2.7): people assign and unassign, the lead orchestrator assigns only what
// no person assigned, assignments notify the assignee once, suggestions rank
// owners by load at the thread's priority, the board filters by assignee,
// and removing a member clears their profile and assignments. Handlers run
// against an in-memory db with Better Auth stubbed per organization.

interface Viewer {
  organizationId: string;
  permissions: Record<string, string[]>;
  userId: string;
}

const ORG = "org_1";
const OTHER_ORG = "org_2";
const NOW = 1_800_000_000_000;

const MEMBERS: Record<
  string,
  { name: string; role: string; userId: string }[]
> = {
  [ORG]: [
    { userId: "u_ziyad", name: "Ziyad Owner", role: "owner" },
    { userId: "u_sara", name: "Sara Ali", role: "member" },
    { userId: "u_omar", name: "Omar Nasser", role: "member" },
    { userId: "u_gina", name: "Gina Guest", role: "guest" },
  ],
  [OTHER_ORG]: [{ userId: "u_eve", name: "Eve Outsider", role: "owner" }],
};

const viewerFor = (userId: string, organizationId = ORG): Viewer => ({
  userId,
  organizationId,
  permissions: { thread: ["create", "handoff"] },
});

let viewer: Viewer | null = viewerFor("u_ziyad");

const active = () =>
  viewer
    ? {
        userId: viewer.userId,
        access: { organization: { id: viewer.organizationId } },
        permissions: viewer.permissions,
        isFallback: false,
      }
    : null;

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    return Promise.resolve(current);
  },
  requirePermission: (_ctx: unknown, wanted: Record<string, string[]>) => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    const allowed = Object.entries(wanted).every(([resource, actions]) =>
      actions.every((item) => current.permissions[resource]?.includes(item))
    );
    if (!allowed) {
      throw new ConvexError("You don't have permission to do that.");
    }
    return Promise.resolve(current);
  },
}));

const threadAssign = await import("../convex/threadAssign");
const threadBoard = await import("../convex/threadBoard");
const { seedFullTeam } = await import("./fixtures/full-team");
const { deleteMemberTeamData } = await import("../convex/teamCleanup");
const orchestratorContext = await import("../convex/orchestratorContext");
const { turnStateMessage } = await import("../convex/orchestratorPrompt");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

const REFERENCE_PATH = Symbol.for("toReferencePath");
const refName = (ref: unknown): string => {
  const path: unknown = Reflect.get(ref as object, REFERENCE_PATH);
  if (typeof path === "string") {
    return path;
  }
  try {
    return getFunctionName(ref as never);
  } catch {
    return "";
  }
};

const listMembers = (organizationId: string) =>
  (MEMBERS[organizationId] ?? []).map((member, index) => ({
    memberId: `m_${member.userId}`,
    userId: member.userId,
    role: member.role,
    createdAt: index,
    name: member.name,
    email: `${member.userId}@acme.test`,
    image: null,
  }));

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: string[];

const callRef = (ref: unknown, args: unknown) => {
  const name = refName(ref);
  if (name.endsWith("listMembers")) {
    return Promise.resolve(
      listMembers((args as { organizationId: string }).organizationId)
    );
  }
  if ((args as { config?: unknown } | undefined)?.config !== undefined) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  return Promise.resolve(null);
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      return error.data as { code: string; message: string };
    }
    throw error;
  }
  throw new Error("expected an error");
};

const lead = () =>
  db
    .rows("orchestrators")
    .find((row) => row.organizationId === ORG && row.isLead);

let nextNumber = 1;
const insertThread = async (fields: Record<string, unknown> = {}) => {
  const number = nextNumber;
  nextNumber += 1;
  const id = await db.insert("threads", {
    organizationId: ORG,
    number,
    title: `Thread ${number}`,
    status: "progress",
    attention: "none",
    source: { kind: "manual", label: "Manual" },
    leadOrchestratorId: lead()?._id,
    budgetLimitUsd: 10,
    costUsd: 0,
    orchestrator: { running: false, pendingWakes: 0 },
    humanUserIds: [],
    createdAt: 1,
    updatedAt: 1,
    ...fields,
  });
  await db.insert("threadAgents", {
    threadId: id,
    organizationId: ORG,
    key: "handoff",
    name: "Handoff",
    kind: "orchestrator",
    status: "idle",
    orchestratorId: lead()?._id,
    costUsd: 0,
    joinedAt: 1,
    updatedAt: 1,
  });
  return id as never;
};

const thread = (id: unknown) =>
  db.rows("threads").find((row) => row._id === id) as Record<string, unknown>;
const inboxFor = (userId: string) =>
  db
    .rows("inboxItems")
    .filter((row) => row.userId === userId && row.kind === "assignment");

const insertRepo = async () =>
  await db.insert("repositories", {
    organizationId: ORG,
    installationId: "githubInstallations:0",
    githubRepoId: 1,
    owner: "acme",
    name: "api",
    fullName: "acme/api",
    defaultBranch: "main",
    private: true,
    htmlUrl: "https://github.com/acme/api",
    cloneUrl: "https://github.com/acme/api.git",
    addedAt: 1,
    updatedAt: 1,
    sandboxSize: "small",
  });

const insertProfile = async (userId: string, fields: Record<string, unknown>) =>
  await db.insert("memberProfiles", {
    organizationId: ORG,
    userId,
    areas: [],
    ownership: [],
    skills: [],
    capacity: 10,
    availability: "available",
    updatedAt: 1,
    updatedBy: userId,
    ...fields,
  });

/** `count` open threads assigned to `userId` at `priority` (load). */
const loadUp = async (userId: string, count: number, priority: string) => {
  for (let index = 0; index < count; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: test setup.
    await insertThread({
      assigneeUserId: userId,
      assignedBy: "handoff",
      assignedAt: index + 1,
      priority,
    });
  }
};

beforeEach(async () => {
  db = new FakeDb();
  scheduled = [];
  nextNumber = 1;
  viewer = viewerFor("u_ziyad");
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (_delay: number, ref: unknown) => {
        scheduled.push(refName(ref));
        return Promise.resolve("job");
      },
    },
  };
  await seedFullTeam(ctx as never, ORG, "u_ziyad");
});

describe("people assign", () => {
  test("assigning sets the assignee, joins them, posts a line and notifies once", async () => {
    const id = await insertThread();
    const result = await run(threadAssign.assign, {
      threadId: id,
      userId: "u_sara",
      reason: "owns payments",
    });
    expect(result).toEqual({ changed: true });
    const row = thread(id);
    expect(row.assigneeUserId).toBe("u_sara");
    expect(row.assignedBy).toBe("user:u_ziyad");
    expect(row.humanUserIds).toContain("u_sara");
    const event = db
      .rows("threadActivities")
      .find((entry) => entry.type === "event" && entry.threadId === id);
    expect(event?.text).toBe("assigned this to @sara: owns payments");
    expect(inboxFor("u_sara")).toHaveLength(1);
    const [item] = inboxFor("u_sara");
    expect(item?.readAt).toBeUndefined();
    expect(item?.preview).toBe("Ziyad Owner assigned you: owns payments");
    // Same assignee again: nothing new.
    await run(threadAssign.assign, { threadId: id, userId: "u_sara" });
    expect(inboxFor("u_sara")).toHaveLength(1);
    expect(inboxFor("u_ziyad")).toHaveLength(0);
  });

  test("self-assign sends no inbox item", async () => {
    const id = await insertThread();
    await run(threadAssign.assign, { threadId: id, userId: "u_ziyad" });
    expect(thread(id).assigneeUserId).toBe("u_ziyad");
    expect(inboxFor("u_ziyad")).toHaveLength(0);
  });

  test("with notifyAssignments off the item arrives read", async () => {
    await db.insert("userPreferences", {
      userId: "u_sara",
      updatedAt: 0,
      notifyAssignments: false,
    });
    const id = await insertThread();
    await run(threadAssign.assign, { threadId: id, userId: "u_sara" });
    const [item] = inboxFor("u_sara");
    expect(item?.readAt).toBeNumber();
  });

  test("reassigning resolves the previous assignee's item; unassign resolves all", async () => {
    const id = await insertThread();
    await run(threadAssign.assign, { threadId: id, userId: "u_sara" });
    await run(threadAssign.assign, { threadId: id, userId: "u_omar" });
    expect(inboxFor("u_sara")[0]?.resolvedAt).toBeNumber();
    expect(inboxFor("u_omar")[0]?.resolvedAt).toBeUndefined();
    await run(threadAssign.unassign, { threadId: id });
    expect(thread(id).assigneeUserId).toBeUndefined();
    expect(thread(id).assignedBy).toBeUndefined();
    expect(inboxFor("u_omar")[0]?.resolvedAt).toBeNumber();
  });

  test("guests and members of another workspace can't be assigned", async () => {
    const id = await insertThread();
    const guest = await errorOf(
      run(threadAssign.assign, { threadId: id, userId: "u_gina" })
    );
    expect(guest.code).toBe("invalid");
    const outsider = await errorOf(
      run(threadAssign.assign, { threadId: id, userId: "u_eve" })
    );
    expect(outsider.code).toBe("not_found");
    expect(thread(id).assigneeUserId).toBeUndefined();
  });

  test("another workspace can't assign or read the thread", async () => {
    const id = await insertThread();
    viewer = viewerFor("u_eve", OTHER_ORG);
    const denied = await errorOf(
      run(threadAssign.assign, { threadId: id, userId: "u_eve" })
    );
    expect(denied.code).toBe("not_found");
    expect(await run(threadAssign.forThread, { threadId: id })).toBeNull();
    expect(
      await run(threadAssign.suggest, { threadId: id, now: NOW })
    ).toBeNull();
  });

  test("forThread shows the assignee and who assigned it", async () => {
    const id = await insertThread({ priority: "high" });
    await run(threadAssign.assign, { threadId: id, userId: "u_sara" });
    const view = await run<Record<string, unknown>>(threadAssign.forThread, {
      threadId: id,
    });
    expect(view).toMatchObject({
      assignee: { userId: "u_sara", handle: "sara" },
      assignedBy: { key: "user:u_ziyad", name: "Ziyad Owner", isAgent: false },
      priority: "high",
      canAssign: true,
    });
  });
});

describe("orchestrator assign", () => {
  test("assigns an unassigned thread and may change its own assignment", async () => {
    const id = await insertThread();
    const first = await run(threadAssign.assignByAgent, {
      threadId: id,
      user: "@sara",
      reason: "owns payments",
    });
    expect(first).toEqual({ ok: true, assignee: "@sara", changed: true });
    expect(thread(id).assignedBy).toBe("handoff");
    expect(inboxFor("u_sara")).toHaveLength(1);
    const second = await run(threadAssign.assignByAgent, {
      threadId: id,
      user: "omar",
      reason: "lighter load",
    });
    expect(second).toMatchObject({ ok: true, assignee: "@omar" });
  });

  test("never overrides a person's assignment", async () => {
    const id = await insertThread();
    await run(threadAssign.assign, { threadId: id, userId: "u_sara" });
    const result = await run<{ error: string; ok: boolean }>(
      threadAssign.assignByAgent,
      { threadId: id, user: "@omar", reason: "lighter load" }
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("never change a person's assignment");
    expect(thread(id).assigneeUserId).toBe("u_sara");
    expect(inboxFor("u_omar")).toHaveLength(0);
  });

  test("refuses guests and unknown handles", async () => {
    const id = await insertThread();
    const guest = await run<{ ok: boolean }>(threadAssign.assignByAgent, {
      threadId: id,
      user: "@gina",
      reason: "x",
    });
    expect(guest.ok).toBe(false);
    const stranger = await run<{ error: string; ok: boolean }>(
      threadAssign.assignByAgent,
      { threadId: id, user: "@eve", reason: "x" }
    );
    expect(stranger.ok).toBe(false);
    expect(stranger.error).toContain("@sara");
    expect(stranger.error).not.toContain("@gina");
  });
});

describe("routing suggestions", () => {
  const setup = async () => {
    const repoId = await insertRepo();
    // Sara owns the payments paths, Omar the whole repo.
    await insertProfile("u_sara", {
      ownership: [{ repositoryId: repoId, paths: ["src/payments/**"] }],
    });
    await insertProfile("u_omar", {
      ownership: [{ repositoryId: repoId, paths: [] }],
    });
    return repoId;
  };

  test("urgent goes to the overloaded path owner, flagged, with a backup to mention", async () => {
    const repoId = await setup();
    await loadUp("u_sara", 2, "urgent"); // 16/10
    const id = await insertThread({ priority: "urgent", repositoryId: repoId });
    const result = await run<{
      next: string;
      ok: true;
      owners: { overloaded: boolean; user: string }[];
    }>(threadAssign.suggestForAgent, {
      threadId: id,
      now: NOW,
      paths: ["src/payments/stripe.ts"],
    });
    expect(result.owners[0]).toMatchObject({ user: "@sara", overloaded: true });
    expect(result.next).toContain("over capacity");
    expect(result.next).toContain("overloaded");
  });

  test("medium skips an overloaded owner when another owner has room", async () => {
    const repoId = await setup();
    await loadUp("u_sara", 2, "urgent");
    const id = await insertThread({ priority: "medium", repositoryId: repoId });
    const result = await run<{ ok: true; owners: { user: string }[] }>(
      threadAssign.suggestForAgent,
      { threadId: id, now: NOW, paths: ["src/payments/stripe.ts"] }
    );
    expect(result.owners.map((owner) => owner.user)).toEqual(["@omar"]);
  });

  test("an away owner hands the work to their backup", async () => {
    const repoId = await insertRepo();
    await insertProfile("u_sara", {
      ownership: [{ repositoryId: repoId, paths: ["src/payments/**"] }],
      awayUntil: NOW + 86_400_000,
      backupUserId: "u_omar",
    });
    const id = await insertThread({ priority: "high", repositoryId: repoId });
    const result = await run<{
      ok: true;
      owners: { coversFor?: string; user: string }[];
    }>(threadAssign.suggestForAgent, {
      threadId: id,
      now: NOW,
      paths: ["src/payments"],
    });
    expect(result.owners[0]).toMatchObject({
      user: "@omar",
      coversFor: "@sara",
    });
  });

  test("no owner: leave it unassigned and ask", async () => {
    const id = await insertThread({ priority: "low" });
    const result = await run<{ next: string; owners: unknown[] }>(
      threadAssign.suggestForAgent,
      { threadId: id, now: NOW, areas: ["billing"] }
    );
    expect(result.owners).toEqual([]);
    expect(result.next).toContain("Leave it unassigned");
  });

  test("a person's assignment is reported, not re-suggested", async () => {
    await setup();
    const id = await insertThread({ priority: "medium" });
    await run(threadAssign.assign, { threadId: id, userId: "u_omar" });
    const result = await run<{ next: string }>(threadAssign.suggestForAgent, {
      threadId: id,
      now: NOW,
    });
    expect(result.next).toContain("A person assigned this thread to @omar");
  });

  test("the picker lists only this workspace's non-guest members", async () => {
    const repoId = await setup();
    const id = await insertThread({ priority: "medium", repositoryId: repoId });
    const result = await run<{
      members: { userId: string }[];
      suggested: { userId: string }[];
    }>(threadAssign.suggest, { threadId: id, now: NOW });
    const ids = result.members.map((member) => member.userId).sort();
    expect(ids).toEqual(["u_omar", "u_sara", "u_ziyad"]);
    expect(result.suggested.map((item) => item.userId)).toEqual(["u_omar"]);
  });
});

describe("board and my threads", () => {
  test("assignee filter and assignedToMe", async () => {
    const mine = await insertThread({ priority: "low" });
    const urgent = await insertThread({ priority: "urgent" });
    await insertThread();
    await run(threadAssign.assign, { threadId: mine, userId: "u_ziyad" });
    await run(threadAssign.assign, { threadId: urgent, userId: "u_ziyad" });
    const column = await run<{
      cards: { _id: string; assigneeUserId?: string }[];
    }>(threadBoard.column, { status: "progress", assignee: "me" });
    expect(column.cards.map((card) => card._id)).toEqual([urgent, mine]);
    expect(column.cards[0]?.assigneeUserId).toBe("u_ziyad");
    const unassigned = await run<{ cards: unknown[] }>(threadBoard.column, {
      status: "progress",
      assignee: "unassigned",
    });
    expect(unassigned.cards).toHaveLength(1);
    const assigned = await run<{ _id: string }[]>(
      threadAssign.assignedToMe,
      {}
    );
    expect(assigned.map((row) => row._id).sort()).toEqual(
      [mine, urgent].sort()
    );
  });
});

describe("board ordering", () => {
  test("an unassigned closed column reads the newest threads first", async () => {
    for (let index = 0; index < 3; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: test setup.
      await insertThread({ status: "done", updatedAt: 100 + index });
    }
    const column = await run<{ cards: { number: number }[] }>(
      threadBoard.column,
      { status: "done", sort: "recent", assignee: "unassigned", limit: 2 }
    );
    expect(column.cards.map((card) => card.number)).toEqual([3, 2]);
  });
});

describe("member removal", () => {
  test("deletes their profile, clears backups and unassigns their threads", async () => {
    await insertProfile("u_sara", { areas: ["billing"] });
    await insertProfile("u_omar", { backupUserId: "u_sara" });
    const id = await insertThread();
    await run(threadAssign.assign, { threadId: id, userId: "u_sara" });
    await deleteMemberTeamData(ctx as never, ORG, "u_sara");
    expect(
      db.rows("memberProfiles").some((row) => row.userId === "u_sara")
    ).toBe(false);
    const omar = db
      .rows("memberProfiles")
      .find((row) => row.userId === "u_omar");
    expect(omar?.backupUserId).toBeUndefined();
    expect(thread(id).assigneeUserId).toBeUndefined();
    expect(inboxFor("u_sara")[0]?.resolvedAt).toBeNumber();
    expect(scheduled).toEqual(["threads:clearAutoApprove"]);
  });
});

describe("orchestrator context", () => {
  test("the Team block carries ownership, load, away state and the assignee", async () => {
    const repoId = await insertRepo();
    await insertProfile("u_sara", {
      areas: ["billing"],
      ownership: [{ repositoryId: repoId, paths: ["src/payments/**"] }],
      skills: ["postgres"],
    });
    await insertProfile("u_omar", {
      awayUntil: NOW + 86_400_000,
      backupUserId: "u_sara",
    });
    await loadUp("u_sara", 1, "high");
    const id = await insertThread({ priority: "high" });
    await run(threadAssign.assign, { threadId: id, userId: "u_sara" });
    const setup = await run<{
      context: Parameters<typeof turnStateMessage>[0];
    } | null>(orchestratorContext.load, { threadId: id, now: NOW });
    if (!setup) {
      throw new Error("no setup");
    }
    const { context } = setup;
    expect(context.thread.priority).toBe("high");
    expect(context.thread.assignee).toEqual({
      handle: "sara",
      by: "Ziyad Owner",
      byPerson: true,
    });
    const text = turnStateMessage(context);
    expect(text).toContain(
      "- @sara (Sara Ali) owns billing; acme/api: src/payments/**. Skills: postgres. Load 8/10."
    );
    expect(text).toContain("- @omar (Omar Nasser). Load 0/10. Away until");
    expect(text).toContain("(backup @sara).");
    // Guests aren't on the roster but keep their handle for the timeline.
    expect(text).not.toContain("- @gina");
    expect(context.people.some((person) => person.handle === "gina")).toBe(
      true
    );
  });

  test("a big workspace's roster is capped, members with a profile first", () => {
    const members = Array.from({ length: 40 }, (_, index) => ({
      userId: `u${index}`,
      handle: `m${String(index).padStart(2, "0")}`,
      name: `M ${index}`,
      email: "",
      image: null,
      role: "member",
      createdAt: index,
      isGuest: false,
    }));
    const roster = orchestratorContext.rosterOf(
      members,
      (userId) => userId === "u39"
    );
    expect(roster).toHaveLength(orchestratorContext.TEAM_ROSTER_MAX);
    expect(roster.map((member) => member.userId)).toContain("u39");
    expect(roster.map((member) => member.handle)).toEqual(
      [...roster.map((member) => member.handle)].sort()
    );
  });
});
