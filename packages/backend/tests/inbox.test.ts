import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Inbox (inboxNotify.ts / inbox.ts): who gets a row for approvals, mentions,
// PRs and failures, that the person who caused it never does, that rows
// dedupe per activity, and that answering an approval resolves every row.
// Handlers run against the in-memory db; Better Auth's member and role lists
// are MEMBERS and ROLES, and the signed-in member is `viewer`.

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";
const OLA = "user_ola";

const MEMBERS = [
  { userId: DANA, role: "owner", name: "Dana Lee" },
  { userId: SAM, role: "member", name: "Sam Ortiz" },
  // "viewer" is a custom role without thread:create.
  { userId: OLA, role: "viewer", name: "Ola Berg" },
].map((member, index) => ({
  ...member,
  memberId: `m${index}`,
  createdAt: index + 1,
  email: `${member.name.split(" ")[0]?.toLowerCase()}@example.com`,
  image: null,
}));

const ROLES = [
  {
    role: "member",
    permission: JSON.stringify({ thread: ["create", "handoff"] }),
  },
  { role: "viewer", permission: JSON.stringify({ thread: [] }) },
];

let viewer = DANA;
const active = () => ({
  userId: viewer,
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
const inbox = await import("../convex/inbox");
const threadPlanning = await import("../convex/threadPlanning");
const { pickRecipients, clampLine } = await import("../convex/inboxModel");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;

const REFERENCE_PATH = Symbol.for("toReferencePath");

/** Function name of an app reference, or the path of a component one. */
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

const callRef = (ref: unknown, args: unknown) => {
  const name = refName(ref);
  if (name.endsWith("listRoles")) {
    return Promise.resolve(ROLES);
  }
  if (name.endsWith("listMembers")) {
    return Promise.resolve(MEMBERS);
  }
  if ((args as { config?: unknown } | undefined)?.config !== undefined) {
    // Rate limiter: always allow.
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  // Wakes, rate limits and other component calls don't matter here.
  return Promise.resolve(null);
};

const makeCtx = (fakeDb: FakeDb) => ({
  db: fakeDb,
  runQuery: callRef,
  runMutation: callRef,
  scheduler: { runAfter: () => Promise.resolve("job") },
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const items = () => db.rows("inboxItems") as Row[];
const itemsFor = (userId: string) =>
  items().filter((row) => row.userId === userId);

const errorText = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      return String(
        typeof error.data === "string"
          ? error.data
          : (error.data as { message: string }).message
      );
    }
    return (error as Error).message;
  }
  throw new Error("expected an error");
};

/** Nobody on call (the seed puts the creator on call): approvals reach everyone at once. */
const clearOnCall = async () => {
  for (const row of db.rows("orchestrators") as Row[]) {
    // biome-ignore lint/performance/noAwaitInLoops: a handful of seeded rows.
    await db.patch("orchestrators", row._id, { onCallUserId: undefined });
  }
};

const createThread = async (as = DANA) => {
  viewer = as;
  const created = await run<{ threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });
  await clearOnCall();
  return created.threadId;
};

const requestApproval = async (threadId: string) =>
  (
    await run<{ activityId: string }>(threadOps.requestApproval, {
      threadId,
      question: "Open the PR?",
      detail: "Checks are green.",
    })
  ).activityId;

/** A thread with no human on it (as if a signal opened it). */
const signalThread = async () => {
  const threadId = await createThread();
  await db.patch("threads", threadId, {
    createdBy: undefined,
    humanUserIds: undefined,
  });
  await Promise.all(
    db
      .rows("threadActivities")
      .map((row) => db.delete("threadActivities", row._id))
  );
  return threadId;
};

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = makeCtx(db);
  viewer = DANA;
});

describe("pickRecipients", () => {
  const members = new Set([DANA, SAM, OLA]);

  test("drops the actor, non-members and repeats", () => {
    expect(
      pickRecipients({
        actorUserId: DANA,
        candidates: [DANA, SAM, "user_gone", SAM, OLA],
        members,
      })
    ).toEqual([SAM, OLA]);
  });

  test("falls back only when nobody is left", () => {
    expect(
      pickRecipients({
        actorUserId: DANA,
        candidates: [DANA],
        fallback: [DANA, SAM],
        members,
      })
    ).toEqual([SAM]);
    expect(
      pickRecipients({
        actorUserId: null,
        candidates: [OLA],
        fallback: [SAM],
        members,
      })
    ).toEqual([OLA]);
  });

  test("clampLine flattens and caps", () => {
    expect(clampLine("  a\n\nb  ", 10)).toBe("a b");
    expect(clampLine("x".repeat(20), 10)).toHaveLength(10);
  });
});

describe("recipients", () => {
  test("approvals go to the thread's humans", async () => {
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "I can look too." });
    await requestApproval(threadId);
    const approvals = items().filter((row) => row.kind === "approval");
    expect(approvals.map((row) => row.userId).sort()).toEqual([DANA, SAM]);
    expect(approvals[0]?.title).toBe("Open the PR?");
  });

  test("approvals on a thread nobody is on go to thread writers", async () => {
    const threadId = await signalThread();
    await requestApproval(threadId);
    // Ola's role has no thread:create.
    expect(
      items()
        .filter((row) => row.kind === "approval")
        .map((row) => row.userId)
        .sort()
    ).toEqual([DANA, SAM]);
  });

  test("a mention reaches the member, never its author", async () => {
    const threadId = await createThread();
    await run(threads.sendMessage, {
      threadId,
      body: "@sam can you check? cc @dana",
    });
    const mentions = items().filter((row) => row.kind === "mention");
    expect(mentions.map((row) => row.userId)).toEqual([SAM]);
    expect(mentions[0]?.actorKey).toBe(`user:${DANA}`);
  });

  test("an agent's plain message never pings people: their @mentions go", async () => {
    const threadId = await createThread();
    await run(threadOps.postMessage, {
      threadId,
      text: "@dana, the receipt is now per order; @handoff and @sam saw it.",
    });
    expect(items()).toHaveLength(0);
    const message = (db.rows("threadActivities") as Row[]).findLast(
      (row) => row.type === "message"
    );
    expect(message?.body).toBe(
      "The receipt is now per order; @handoff and Sam saw it."
    );
  });

  test("messages without people mentions create nothing", async () => {
    const threadId = await createThread();
    await run(threads.sendMessage, { threadId, body: "@handoff go ahead" });
    expect(items()).toHaveLength(0);
  });

  test("a status change never reaches anyone's inbox", async () => {
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "Following." });
    for (const status of ["review", "failed", "progress", "done"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: statuses in order.
      await run(threads.setStatus, { threadId, status });
    }
    expect(items()).toHaveLength(0);
  });
});

describe("reading the inbox", () => {
  interface ListedView {
    actor: { kind: string; name: string };
    kind: string;
    thread?: { key: string; title: string };
  }
  const openView = async (as: string) => {
    viewer = as;
    const { page } = await run<{ page: ListedView[] }>(inbox.list, {
      filter: "open",
      paginationOpts: { numItems: 20, cursor: null },
    });
    return page;
  };

  test("rows carry their thread and agent, so a busy thread never re-runs the list", async () => {
    const threadId = await createThread();
    await requestApproval(threadId);
    const [row] = items().filter((item) => item.kind === "approval");
    expect(row?.threadNumber).toBe(1);
    expect(row?.threadTitle).toBe("Checkout fails");
    expect(row?.actorView).toMatchObject({ kind: "orchestrator" });
    const actorName = (row?.actorView as { name: string } | undefined)?.name;
    // An agent step patches the thread and its agent rows all the time: the
    // list reads neither (gone here, still listed as written).
    await db.patch("threads", threadId, { title: "Changed under the list" });
    for (const agent of db.rows("threadAgents") as Row[]) {
      // biome-ignore lint/performance/noAwaitInLoops: a few rows.
      await db.delete("threadAgents", agent._id);
    }
    const [view] = await openView(DANA);
    expect(view?.thread).toMatchObject({
      key: "HND-1",
      title: "Checkout fails",
    });
    expect(view?.actor).toMatchObject({
      kind: "orchestrator",
      name: actorName,
    });
  });

  test("renaming the thread renames its inbox rows", async () => {
    const threadId = await createThread();
    await requestApproval(threadId);
    await run(threadPlanning.update, { threadId, title: "Saved cards fail" });
    const [view] = await openView(DANA);
    expect(view?.thread?.title).toBe("Saved cards fail");
  });

  test("older rows without the copy still read the live thread", async () => {
    const threadId = await createThread();
    await requestApproval(threadId);
    for (const row of items()) {
      // biome-ignore lint/performance/noAwaitInLoops: a few rows.
      await db.patch("inboxItems", row._id, {
        threadNumber: undefined,
        threadTitle: undefined,
        actorView: undefined,
      });
    }
    await db.patch("threads", threadId, { title: "Live title" });
    const [view] = await openView(DANA);
    expect(view?.thread?.title).toBe("Live title");
    expect(view?.actor.kind).toBe("orchestrator");
  });
});

describe("dedupe and resolution", () => {
  test("one row per (recipient, activity)", async () => {
    const threadId = await createThread();
    const activityId = await requestApproval(threadId);
    expect(itemsFor(DANA)).toHaveLength(1);
    const { notifyActivity } = await import("../convex/inboxNotify");
    const activity = (await db.get("threadActivities", activityId)) as Row;
    await notifyActivity(
      ctx as never,
      { _id: threadId } as never,
      activityId as never,
      activity as never
    );
    expect(itemsFor(DANA)).toHaveLength(1);
  });

  test("answering an approval resolves and reads every row", async () => {
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "Here." });
    const activityId = await requestApproval(threadId);
    viewer = SAM;
    await run(threads.resolveApproval, { activityId, approve: true });
    const [dana, sam] = [itemsFor(DANA)[0], itemsFor(SAM)[0]];
    expect(dana?.resolvedAt).toBeNumber();
    expect(sam?.resolvedAt).toBeNumber();
    expect(sam?.readAt).toBeNumber();
    expect(dana?.readAt).toBeNumber();
    viewer = DANA;
    const counts = await run<{ approvalsPending: number; unread: number }>(
      inbox.counts
    );
    expect(counts).toMatchObject({ approvalsPending: 0, unread: 0, open: 0 });
  });

  test("resolved rows never count as unread", async () => {
    const threadId = await createThread();
    await requestApproval(threadId);
    const [row] = itemsFor(DANA);
    // A row resolved before resolve-implies-read existed.
    await db.patch("inboxItems", row?._id as string, { resolvedAt: 1 });
    expect(await run<{ unread: number }>(inbox.counts)).toMatchObject({
      unread: 0,
    });
  });
});

describe("own rows only", () => {
  test("read, archive and counts are per viewer", async () => {
    const threadId = await createThread();
    await requestApproval(threadId);
    const [row] = itemsFor(DANA);
    viewer = SAM;
    expect(await errorText(run(inbox.markRead, { id: row?._id }))).toBe(
      "Inbox item not found."
    );
    viewer = DANA;
    expect(
      await run<{ approvalsPending: number; unread: number }>(inbox.counts)
    ).toMatchObject({ unread: 1, approvalsPending: 1 });
    await run(inbox.archive, { id: row?._id });
    expect(
      await run<{ approvalsPending: number; unread: number }>(inbox.counts)
    ).toMatchObject({ unread: 0, approvalsPending: 0, open: 0 });
    await run(inbox.unarchive, { id: row?._id });
    await run(inbox.markUnread, { id: row?._id });
    const marked = await run<{ marked: number }>(inbox.markAllRead);
    expect(marked.marked).toBe(1);
  });
});

const threadPresence = await import("../convex/threadPresence");

describe("viewing a thread", () => {
  test("viewers get no mentions and pre-read approvals", async () => {
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "On it with you." });
    viewer = DANA;
    await run(threadPresence.viewing, { threadId });
    viewer = OLA;
    await run(threads.sendMessage, { threadId, body: "@dana @sam check?" });
    viewer = DANA;
    expect(itemsFor(DANA).filter((row) => row.kind === "mention")).toEqual([]);
    expect(itemsFor(SAM).map((row) => row.kind)).toEqual(["mention"]);
    await requestApproval(threadId);
    const [danaApproval] = itemsFor(DANA).filter(
      (row) => row.kind === "approval"
    );
    expect(danaApproval?.readAt).toBeNumber();
    expect(danaApproval?.resolvedAt).toBeUndefined();
    // Read but still pending: it stays in the default (open) view.
    expect(
      await run<{ approvalsPending: number; open: number; unread: number }>(
        inbox.counts
      )
    ).toMatchObject({ approvalsPending: 1, unread: 0, open: 1 });
  });

  test("a stale heartbeat no longer suppresses", async () => {
    const threadId = await createThread();
    await run(threadPresence.viewing, { threadId });
    const [presence] = db.rows("threadViewers") as Row[];
    await db.patch("threadViewers", presence?._id as string, {
      lastViewedAt: Date.now() - 5 * 60 * 1000,
    });
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "@dana look" });
    viewer = DANA;
    expect(itemsFor(DANA).map((row) => row.kind)).toEqual(["mention"]);
  });

  test("viewing and markThreadRead read only the caller's rows on that thread", async () => {
    const threadId = await createThread();
    const otherId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "Here." });
    await requestApproval(threadId);
    await requestApproval(otherId);
    viewer = DANA;
    const marked = await run<number>(threadPresence.viewing, { threadId });
    expect(marked).toBe(1);
    const dana = itemsFor(DANA);
    expect(dana.find((row) => row.threadId === threadId)?.readAt).toBeNumber();
    expect(dana.find((row) => row.threadId === threadId)?.resolvedAt).toBe(
      undefined
    );
    expect(dana.find((row) => row.threadId === otherId)?.readAt).toBe(
      undefined
    );
    expect(itemsFor(SAM)[0]?.readAt).toBeUndefined();
    const again = await run<{ marked: number }>(inbox.markThreadRead, {
      threadId: otherId,
    });
    expect(again.marked).toBe(1);
    expect(itemsFor(SAM)[0]?.readAt).toBeUndefined();
  });
});

describe("collapsing", () => {
  test("a failed run and moving to Failed create no row", async () => {
    const threadId = await createThread();
    const { notifySessionFailed, notifyThreadStatus } = await import(
      "../convex/inboxNotify"
    );
    const sessionId = await db.insert("sessions", {
      threadId,
      organizationId: ORG,
      agentKey: "claude",
      error: "exit 1: boom",
    });
    const session = (await db.get("sessions", sessionId)) as Row;
    await notifySessionFailed(
      ctx as never,
      session as never,
      "The run crashed"
    );
    await notifyThreadStatus(
      ctx as never,
      threadId as never,
      "failed",
      "handoff"
    );
    expect(items()).toHaveLength(0);
  });

  test("a PR card and its ready-for-review create no row", async () => {
    const threadId = await createThread();
    const { notifyActivity } = await import("../convex/inboxNotify");
    const card = {
      type: "pr",
      authorKey: "claude",
      number: 7,
      title: "Fix saved cards",
      branch: "fix/checkout",
      state: "open",
    };
    const cardId = await db.insert("threadActivities", {
      ...card,
      threadId,
      organizationId: ORG,
      at: Date.now(),
    });
    await notifyActivity(
      ctx as never,
      { _id: threadId } as never,
      cardId as never,
      card as never
    );
    expect(items()).toHaveLength(0);
  });
});

describe("assignment", () => {
  const assign = async (
    threadId: string,
    assigneeUserId: string,
    actorKey = `user:${DANA}`
  ) => {
    const { notifyAssigned } = await import("../convex/inboxNotify");
    await db.patch("threads", threadId, {
      assigneeUserId,
      assignedBy: actorKey,
      assignedAt: Date.now(),
    });
    await notifyAssigned(ctx as never, { _id: threadId } as never, {
      assigneeUserId,
      actorKey,
      reason: "owns src/payments, lightest load",
    });
  };
  const assignments = (userId: string) =>
    itemsFor(userId).filter((row) => row.kind === "assignment");

  test("one row for the assignee, with who and why", async () => {
    const threadId = await createThread();
    await assign(threadId, SAM);
    await assign(threadId, SAM);
    const rows = assignments(SAM);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("HND-1 Checkout fails");
    expect(rows[0]?.preview).toBe(
      "Dana Lee assigned you: owns src/payments, lightest load"
    );
    expect(rows[0]?.readAt).toBeUndefined();
    expect(assignments(DANA)).toHaveLength(0);
  });

  test("an agent assigning names the agent", async () => {
    const threadId = await createThread();
    const [lead] = db
      .rows("threadAgents")
      .filter((row) => row.kind === "orchestrator") as Row[];
    await assign(threadId, SAM, String(lead?.key));
    expect(assignments(SAM)[0]?.preview).toStartWith(
      `${String(lead?.name)} assigned you`
    );
  });

  test("no row on self-assign or for a non-member", async () => {
    const threadId = await createThread();
    await assign(threadId, DANA);
    await assign(threadId, "user_gone");
    expect(items().filter((row) => row.kind === "assignment")).toHaveLength(0);
  });

  test("stays in the To-do view once read; reassigning resolves it", async () => {
    const threadId = await createThread();
    await assign(threadId, SAM);
    viewer = SAM;
    const [row] = assignments(SAM);
    await run(inbox.markRead, { id: row?._id });
    const open = await run<{ page: { kind: string }[] }>(inbox.list, {
      filter: "open",
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(open.page.map((item) => item.kind)).toEqual(["assignment"]);
    expect(
      await run<{ byKind: Record<string, number>; open: number }>(inbox.counts)
    ).toMatchObject({ open: 1, byKind: { assignment: 1 } });
    await assign(threadId, OLA);
    expect(assignments(SAM)[0]?.resolvedAt).toBeNumber();
    expect(assignments(OLA)).toHaveLength(1);
    const after = await run<{ page: unknown[] }>(inbox.list, {
      filter: "open",
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(after.page).toHaveLength(0);
  });

  test("the detail says whether it is still the recipient's", async () => {
    const threadId = await createThread();
    await assign(threadId, SAM);
    viewer = SAM;
    const list = async () =>
      (
        await run<{ page: { detail: unknown }[] }>(inbox.list, {
          filter: "all",
          paginationOpts: { numItems: 20, cursor: null },
        })
      ).page[0]?.detail;
    expect(await list()).toEqual({
      kind: "assignment",
      current: true,
      assigneeUserId: SAM,
    });
    await db.patch("threads", threadId, { assigneeUserId: undefined });
    expect(await list()).toEqual({ kind: "assignment", current: false });
  });

  test("closing the thread resolves it", async () => {
    const { notifyThreadStatus } = await import("../convex/inboxNotify");
    const threadId = await createThread();
    await assign(threadId, SAM);
    await notifyThreadStatus(
      ctx as never,
      threadId as never,
      "done",
      "handoff"
    );
    expect(assignments(SAM)[0]?.resolvedAt).toBeNumber();
  });
});

describe("blocked runs", () => {
  const blockedSession = async (threadId: string, endedAt = 1) =>
    await db.insert("sessions", {
      threadId,
      organizationId: ORG,
      agentKey: `fixer-${endedAt}`,
      harnessId: "claude-code",
      state: "failed",
      errorCode: "needs_connection",
      error: "Sam hasn't connected Claude Agent.",
      updatedAt: endedAt,
      endedAt,
    });
  const connectionNeeded = async (sessionId: string, recipients: string[]) => {
    const { notifyConnectionNeeded } = await import("../convex/inboxNotify");
    const session = (await db.get("sessions", sessionId)) as Row;
    await notifyConnectionNeeded(
      ctx as never,
      { _id: session.threadId } as never,
      { session: session as never, recipients, harnessId: "claude-code" }
    );
  };
  const connections = (userId: string) =>
    itemsFor(userId).filter((row) => row.kind === "connection");
  const leadOrchestrator = () =>
    (db.rows("orchestrators") as Row[]).find((row) => row.isLead) as Row;

  test("the requester and the harness managers hear, once per thread", async () => {
    const threadId = await createThread();
    const sessionId = await blockedSession(threadId, 1);
    await connectionNeeded(sessionId, [SAM]);
    await connectionNeeded(await blockedSession(threadId, 2), [SAM]);
    expect(connections(SAM)).toHaveLength(1);
    expect(connections(SAM)[0]?.title).toBe(
      "Connect Claude Agent so @fixer-2 can run"
    );
    expect(connections(SAM)[0]?.preview).toStartWith("Sam hasn't connected");
    // Dana (owner) holds harness:manage: she can fix the connection.
    expect(connections(DANA)).toHaveLength(1);
    expect(connections(OLA)).toHaveLength(0);
  });

  test("the title follows why the run is blocked", async () => {
    const threadId = await createThread();
    const reconnect = await blockedSession(threadId, 1);
    await db.patch("sessions", reconnect, { errorCode: "needs_reconnect" });
    await connectionNeeded(reconnect, [SAM]);
    expect(connections(SAM)[0]?.title).toBe(
      "Reconnect Claude Agent so @fixer-1 can run"
    );
    const other = await createThread();
    const limited = await blockedSession(other, 2);
    await db.patch("sessions", limited, { errorCode: "usage_limit" });
    await connectionNeeded(limited, [SAM]);
    expect(connections(SAM).find((row) => row.threadId === other)?.title).toBe(
      "Claude Agent usage limit reached for @fixer-2"
    );
  });

  test("a blocked session is not a failure and not a repeated failure", async () => {
    const { notifySessionFailed } = await import("../convex/inboxNotify");
    const threadId = await createThread();
    await db.patch("orchestrators", leadOrchestrator()._id, {
      onCallUserId: SAM,
    });
    const blocked = await blockedSession(threadId, 1);
    await notifySessionFailed(
      ctx as never,
      (await db.get("sessions", blocked)) as never,
      "Blocked"
    );
    expect(items().filter((row) => row.kind === "failure")).toHaveLength(0);
    const crashed = await db.insert("sessions", {
      threadId,
      organizationId: ORG,
      agentKey: "fixer-2",
      state: "failed",
      error: "exit 1",
      updatedAt: 2,
      endedAt: 2,
    });
    await notifySessionFailed(
      ctx as never,
      (await db.get("sessions", crashed)) as never,
      "Crashed"
    );
    // The blocked run before it doesn't make this a second failure in a row,
    // and a single failed run reaches nobody.
    expect(itemsFor(SAM)).toHaveLength(0);
    expect(itemsFor(DANA)).toHaveLength(0);
  });

  test("no requester (or one who left): the harness managers", async () => {
    const threadId = await signalThread();
    const sessionId = await blockedSession(threadId);
    await db.patch("threads", threadId, { assigneeUserId: OLA });
    await connectionNeeded(sessionId, []);
    expect(items().map((row) => row.userId)).toEqual([DANA]);

    const second = await signalThread();
    await connectionNeeded(await blockedSession(second), ["user_gone"]);
    expect(
      items()
        .filter((row) => row.threadId === second)
        .map((row) => row.userId)
    ).toEqual([DANA]);

    // A custom role with harness:manage counts too.
    ROLES.push({
      role: "viewer",
      permission: JSON.stringify({ harness: ["manage"] }),
    });
    try {
      const third = await signalThread();
      await connectionNeeded(await blockedSession(third), []);
      expect(
        items()
          .filter((row) => row.threadId === third)
          .map((row) => row.userId)
          .sort()
      ).toEqual([OLA, DANA].sort());
    } finally {
      ROLES.pop();
    }
  });

  test("the detail carries the harness; resolving clears it", async () => {
    const { resolveConnectionRows } = await import("../convex/inboxNotify");
    const threadId = await createThread();
    await connectionNeeded(await blockedSession(threadId), [SAM]);
    viewer = SAM;
    const open = await run<{ page: { detail: unknown }[] }>(inbox.list, {
      filter: "open",
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(open.page[0]?.detail).toEqual({
      kind: "connection",
      harnessId: "claude-code",
      reason: "Sam hasn't connected Claude Agent.",
      sessionAgentKey: "fixer-1",
      errorCode: "needs_connection",
    });
    await resolveConnectionRows(ctx as never, threadId as never);
    expect(connections(SAM)[0]?.resolvedAt).toBeNumber();
    expect(connections(SAM)[0]?.readAt).toBeNumber();
  });
});

describe("connection recipients", () => {
  test("first non-empty step of the chain wins", async () => {
    const { pickConnectionRecipients } = await import("../convex/inboxModel");
    const members = new Set([DANA, SAM, OLA]);
    const base = { members, ownerIds: [DANA] };
    expect(
      pickConnectionRecipients({
        ...base,
        requesterUserIds: [SAM],
        assigneeUserId: OLA,
      })
    ).toEqual([SAM]);
    expect(
      pickConnectionRecipients({
        ...base,
        requesterUserIds: ["user_gone"],
        assigneeUserId: OLA,
        onCallUserId: SAM,
      })
    ).toEqual([OLA]);
    expect(
      pickConnectionRecipients({
        ...base,
        requesterUserIds: [],
        onCallUserId: SAM,
      })
    ).toEqual([SAM]);
    expect(pickConnectionRecipients({ ...base, requesterUserIds: [] })).toEqual(
      [DANA]
    );
    expect(
      pickConnectionRecipients({
        members,
        ownerIds: [],
        requesterUserIds: [],
      })
    ).toEqual([]);
  });
});

const threadAttention = await import("../convex/threadAttention");
const nav = await import("../convex/nav");
const { seedFullTeam } = await import("./fixtures/full-team");

describe("requests for input (request_human)", () => {
  const ask = async (
    threadId: string,
    input: { authorKey?: string; question?: string; user?: string } = {}
  ) =>
    await run<{ asked?: string[]; error?: string; ok: boolean }>(
      threadAttention.requestHuman,
      { threadId, question: input.question ?? "Keep the old API?", ...input }
    );
  const requests = (userId: string) =>
    itemsFor(userId).filter((row) => row.kind === "request");
  const attention = async (threadId: string) =>
    ((await db.get("threads", threadId)) as Row).attention;

  test("In review needs nobody: no row, no needs-you", async () => {
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "Following." });
    viewer = DANA;
    await run(threads.setStatus, { threadId, status: "review" });
    expect(items()).toHaveLength(0);
    expect(await attention(threadId)).toBe("none");
  });

  test("asking a named member gives only them a standing row", async () => {
    const threadId = await createThread();
    const result = await ask(threadId, { user: "@sam" });
    expect(result).toMatchObject({ ok: true, asked: ["Sam Ortiz"] });
    expect(itemsFor(DANA)).toHaveLength(0);
    const [row] = requests(SAM);
    expect(row).toMatchObject({ title: "Keep the old API?" });
    expect(row?.readAt).toBeUndefined();
    expect(await attention(threadId)).toBe("needs-you");
    // The question is posted as a "Needs your input" ask (no mention row).
    const message = (db.rows("threadActivities") as Row[]).find(
      (item) => item.type === "message" && item._id === row?.activityId
    );
    expect(message?.body).toBe("Keep the old API?");
    expect(message?.ask).toMatchObject({ state: "open", userIds: [SAM] });
    expect(itemsFor(SAM)).toHaveLength(1);
    viewer = SAM;
    expect(await run<{ open: number }>(inbox.counts)).toMatchObject({
      open: 1,
      byKind: expect.objectContaining({ request: 1 }),
    });
    await run(inbox.markRead, { id: row?._id });
    // Read, but still waiting on Sam: it stays in the To-do view.
    expect(await run<{ open: number }>(inbox.counts)).toMatchObject({
      open: 1,
    });
  });

  test("no name: the assignee, else the thread's people", async () => {
    const threadId = await createThread();
    await ask(threadId);
    expect(requests(DANA)).toHaveLength(1);
    const other = await createThread();
    await db.patch("threads", other, { assigneeUserId: SAM });
    await ask(other);
    expect(requests(SAM)).toHaveLength(1);
    expect(requests(DANA)).toHaveLength(1);
  });

  test("an unknown member is refused and nothing is written", async () => {
    const threadId = await createThread();
    const result = await ask(threadId, { user: "@nobody" });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("@sam");
    expect(items()).toHaveLength(0);
    expect(await attention(threadId)).toBe("none");
  });

  test("a person replying answers it and clears needs-you", async () => {
    const threadId = await createThread();
    await ask(threadId, { user: "@sam" });
    viewer = DANA;
    await run(threads.sendMessage, { threadId, body: "Yes, keep it." });
    const [row] = requests(SAM);
    expect(row?.resolvedAt).toBeNumber();
    expect(row?.readAt).toBeNumber();
    expect(await attention(threadId)).toBe("none");
  });

  test("a pending approval keeps the thread needs-you after a reply", async () => {
    const threadId = await createThread();
    await requestApproval(threadId);
    await ask(threadId, { user: "@sam" });
    await run(threads.sendMessage, { threadId, body: "Looking." });
    expect(await attention(threadId)).toBe("needs-you");
  });

  test("Done resolves it, and racing Done leaves nothing stale", async () => {
    const threadId = await createThread();
    await ask(threadId, { user: "@sam" });
    await requestApproval(threadId);
    await run(threadOps.setStatus, { threadId, status: "done" });
    const open = items().filter((row) => row.resolvedAt === undefined);
    expect(open).toEqual([]);
    expect(await attention(threadId)).toBe("none");
    viewer = SAM;
    expect(await run<{ open: number }>(inbox.counts)).toMatchObject({
      open: 0,
      unread: 0,
    });
    // Asking after the close is refused: nothing new lands.
    const late = await ask(threadId, { user: "@sam" });
    expect(late.ok).toBe(false);
    expect(requests(SAM)).toHaveLength(1);
  });

  test("Cancelled resolves it too; Failed keeps it", async () => {
    const cancelled = await createThread();
    await ask(cancelled, { user: "@sam" });
    await run(threadOps.setStatus, {
      threadId: cancelled,
      status: "cancelled",
    });
    expect(requests(SAM)[0]?.resolvedAt).toBeNumber();
    const failed = await createThread();
    await ask(failed, { user: "@sam" });
    await run(threadOps.setStatus, { threadId: failed, status: "failed" });
    expect(
      requests(SAM).find((row) => row.threadId === failed)?.resolvedAt
    ).toBeUndefined();
  });

  test("asking again collapses into one open row per person", async () => {
    const threadId = await createThread();
    await ask(threadId, { user: "@sam" });
    await ask(threadId, { user: "@sam", question: "Or drop it?" });
    const rows = requests(SAM);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("Or drop it?");
    // No stray mention row from either question's @sam.
    expect(itemsFor(SAM)).toHaveLength(1);
    expect(rows[0]?.readAt).toBeUndefined();
  });

  const askRow = (activityId: unknown) =>
    (db.rows("threadActivities") as Row[]).find(
      (item) => item._id === activityId
    ) as (Row & { ask?: Record<string, unknown> }) | undefined;

  test("an ask makes exactly one needs-you item and a reply resolves it", async () => {
    const threadId = await createThread();
    const result = await run<{ activityId: string; ok: boolean }>(
      threadAttention.requestHuman,
      {
        threadId,
        question: "Merge with the red base?",
        user: "@sam",
        choices: ["Merge anyway", "Leave it open", " merge anyway "],
      }
    );
    expect(result.ok).toBe(true);
    expect(askRow(result.activityId)?.ask).toMatchObject({
      state: "open",
      choices: ["Merge anyway", "Leave it open"],
    });
    // Asking the same again posts nothing new and keeps one item.
    const again = await run<{ activityId: string; duplicate?: boolean }>(
      threadAttention.requestHuman,
      { threadId, question: "merge with the red base", user: "@sam" }
    );
    expect(again).toMatchObject({
      activityId: result.activityId,
      duplicate: true,
    });
    expect(items()).toHaveLength(1);
    expect(requests(SAM)).toHaveLength(1);
    expect(
      (db.rows("threadActivities") as Row[]).filter(
        (row) => (row as { ask?: unknown }).ask !== undefined
      )
    ).toHaveLength(1);
    viewer = SAM;
    const feed = await run<{ _id: string; kind: string; title: string }[]>(
      inbox.needsInput
    );
    expect(feed).toEqual([
      expect.objectContaining({
        kind: "request",
        title: "Merge with the red base?",
        unread: true,
      }),
    ]);
    // A choice button posts the choice as a reply: answered.
    await run(threads.sendMessage, { threadId, body: "Merge anyway" });
    expect(askRow(result.activityId)?.ask).toMatchObject({
      state: "answered",
      answeredBy: `user:${SAM}`,
      answer: "Merge anyway",
    });
    expect(requests(SAM)[0]?.resolvedAt).toBeNumber();
    expect(await attention(threadId)).toBe("none");
    expect(await run<unknown[]>(inbox.needsInput)).toEqual([]);
  });

  test("needs you is one set: the feed Home lists and the Inbox badge's count", async () => {
    const threadId = await createThread();
    await ask(threadId, {
      user: "@sam",
      question: "Should I send the refund reply to the customer?",
    });
    viewer = SAM;
    const needsYou = async () =>
      (await run<{ needsYou: number }>(nav.counts)).needsYou;
    const feed = await run<
      { _id: string; actor: { name: string }; choices?: string[] }[]
    >(inbox.needsInput);
    // A yes/no question without choices gets Approve / Decline.
    expect(feed).toEqual([
      expect.objectContaining({ choices: ["Approve", "Decline"] }),
    ]);
    expect(feed[0]?.actor.name).toBeString();
    expect(await needsYou()).toBe(1);
    // Reading it (opening the thread or the inbox row) doesn't answer it:
    // Home keeps showing it, the badge keeps counting it.
    await run(inbox.markRead, { id: feed[0]?._id });
    expect(await run<unknown[]>(inbox.needsInput)).toHaveLength(1);
    expect(await needsYou()).toBe(1);
    // Answering from Home or the Inbox (the choice as a reply) clears both.
    await run(threads.sendMessage, { threadId, body: "Approve" });
    expect(await run<unknown[]>(inbox.needsInput)).toEqual([]);
    expect(await needsYou()).toBe(0);
  });

  test("a request's quick replies show in the inbox detail while it is open", async () => {
    const threadId = await createThread();
    await run(threadAttention.requestHuman, {
      threadId,
      question: "Which region first?",
      user: "@sam",
      choices: ["EU", "US"],
    });
    viewer = SAM;
    const page = await run<{ page: { detail: unknown }[] }>(inbox.list, {
      filter: "open",
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(page.page[0]?.detail).toMatchObject({
      kind: "request",
      question: "Which region first?",
      open: true,
      choices: ["EU", "US"],
    });
  });

  test("a new question from the same agent supersedes its open ask", async () => {
    const threadId = await createThread();
    const first = await run<{ activityId: string }>(
      threadAttention.requestHuman,
      { threadId, question: "Keep the old API?", user: "@sam" }
    );
    const second = await run<{ activityId: string }>(
      threadAttention.requestHuman,
      { threadId, question: "Which region first?", user: "@sam" }
    );
    expect(askRow(first.activityId)?.ask?.state).toBe("superseded");
    expect(askRow(second.activityId)?.ask?.state).toBe("open");
    await run(threadOps.setStatus, { threadId, status: "done" });
    expect(askRow(second.activityId)?.ask?.state).toBe("closed");
  });

  test("a request starts unread even while its recipient views the thread", async () => {
    const threadId = await createThread();
    viewer = SAM;
    await run(threadPresence.viewing, { threadId });
    viewer = DANA;
    await ask(threadId, { user: "@sam" });
    expect(itemsFor(SAM)).toHaveLength(1);
    expect(requests(SAM)[0]?.readAt).toBeUndefined();
  });

  test("a reply wakes the specialist that asked", async () => {
    await seedFullTeam(ctx as never, ORG);
    const threadId = await createThread();
    const { agentKey } = await run<{ agentKey: string }>(threadOps.handOff, {
      threadId,
      orchestratorSlug: "qa",
      summary: "Review PR #19",
      task: "Read PR #19 and say if it is safe to merge.",
      reason: "Needs a QA look",
    });
    await ask(threadId, { user: "@sam", authorKey: agentKey });
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "Ship it." });
    const wakes = (db.rows("orchestratorEvents") as Row[]).filter(
      (row) => row.kind === "human-message"
    );
    expect(wakes.map((row) => row.agentKey)).toContain(agentKey);
  });

  test("nothing flags a Done or Cancelled thread as needing someone", async () => {
    const { addCost } = await import("../convex/threadCore");
    const done = await createThread();
    await run(threadOps.setStatus, { threadId: done, status: "done" });
    expect(await errorText(requestApproval(done))).toContain("closed");
    await db.patch("threads", done, { costUsd: 0 });
    await addCost(
      ctx as never,
      (await db.get("threads", done)) as never,
      5,
      {}
    );
    expect(await attention(done)).toBe("none");
    expect(items().filter((row) => row.resolvedAt === undefined)).toEqual([]);
  });
});

const { stripPersonMentions } = await import("../convex/threadModel");

describe("stripPersonMentions", () => {
  const people = new Map([
    ["dana", "Dana"],
    ["sam", "Sam"],
  ]);

  test("drops addressing, names people elsewhere, keeps agents", () => {
    expect(stripPersonMentions("@dana, PR #12 is open.", people)).toBe(
      "PR #12 is open."
    );
    expect(stripPersonMentions("@dana @sam: CI is green.", people)).toBe(
      "CI is green."
    );
    expect(stripPersonMentions("@sam owns the SDK area.", people)).toBe(
      "Sam owns the SDK area."
    );
    expect(
      stripPersonMentions("@fixer, pick it up; @dana knows why.", people)
    ).toBe("@fixer, pick it up; Dana knows why.");
    expect(stripPersonMentions("Installed `@types/node`.", people)).toBe(
      "Installed `@types/node`."
    );
  });
});

describe("defaultChoices: a yes/no question gets Approve / Decline", () => {
  test("only plain yes/no questions", () => {
    const { defaultChoices } = threadAttention;
    expect(defaultChoices("Should I send the reply to Lee?")).toEqual([
      "Approve",
      "Decline",
    ]);
    expect(defaultChoices("The draft is ready. OK to publish it?")).toEqual([
      "Approve",
      "Decline",
    ]);
    expect(defaultChoices("Can we refund $340?")).toEqual([
      "Approve",
      "Decline",
    ]);
    // A choice between things, an open question, or no question at all.
    expect(defaultChoices("Should it go out today or Monday?")).toBeUndefined();
    expect(
      defaultChoices("What is the customer's order number?")
    ).toBeUndefined();
    expect(defaultChoices("Send me the logo file.")).toBeUndefined();
  });
});
