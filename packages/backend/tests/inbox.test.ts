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

  test("agent mentions of people notify them", async () => {
    const threadId = await createThread();
    await run(threadOps.postMessage, {
      threadId,
      text: "@dana should the receipt be per order?",
    });
    expect(itemsFor(DANA).map((row) => row.kind)).toEqual(["mention"]);
  });

  test("messages without people mentions create nothing", async () => {
    const threadId = await createThread();
    await run(threads.sendMessage, { threadId, body: "@handoff go ahead" });
    expect(items()).toHaveLength(0);
  });

  test("failed threads notify their humans except whoever failed them", async () => {
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "Following." });
    await run(threads.setStatus, { threadId, status: "failed" });
    expect(items().map((row) => [row.userId, row.kind])).toEqual([
      [DANA, "failure"],
    ]);
    await run(threads.setStatus, { threadId, status: "progress" });
    expect(items()[0]?.resolvedAt).toBeNumber();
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
    await run(threadOps.postMessage, { threadId, text: "@dana @sam check?" });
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
    await run(threadOps.postMessage, { threadId, text: "@dana look" });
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
  test("a session failure and the thread moving to Failed make one row", async () => {
    const threadId = await createThread();
    const thread = (await db.get("threads", threadId)) as Row;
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
      thread._id as never,
      "failed",
      "handoff"
    );
    const failures = itemsFor(DANA).filter((row) => row.kind === "failure");
    expect(failures).toHaveLength(1);
    expect(failures[0]?.title).toBe("The run crashed");
    expect(failures[0]?.sessionId).toBe(sessionId);
    await notifyThreadStatus(
      ctx as never,
      thread._id as never,
      "progress",
      "handoff"
    );
    const [resolved] = itemsFor(DANA);
    expect(resolved?.resolvedAt).toBeNumber();
    expect(resolved?.readAt).toBeNumber();
  });

  test("a PR card and its ready-for-review make one review row", async () => {
    const threadId = await createThread();
    const { notifyActivity, notifyPrReady } = await import(
      "../convex/inboxNotify"
    );
    const sessionId = await db.insert("sessions", {
      threadId,
      organizationId: ORG,
      agentKey: "claude",
      prNumber: 7,
      branch: "fix/checkout",
    });
    const card = {
      type: "pr",
      authorKey: "claude",
      sessionId,
      number: 7,
      title: "Fix saved cards",
      branch: "fix/checkout",
      state: "draft",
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
    const [first] = itemsFor(DANA);
    await run(inbox.markRead, { id: first?._id });
    const session = (await db.get("sessions", sessionId)) as Row;
    await notifyPrReady(ctx as never, session as never);
    const reviews = itemsFor(DANA).filter((row) => row.kind === "review");
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.preview).toStartWith("Ready for review");
    expect(reviews[0]?.readAt).toBeUndefined();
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

  test("only the requester hears, once per thread", async () => {
    const threadId = await createThread();
    const sessionId = await blockedSession(threadId, 1);
    await connectionNeeded(sessionId, [SAM]);
    await connectionNeeded(await blockedSession(threadId, 2), [SAM]);
    expect(connections(SAM)).toHaveLength(1);
    expect(connections(SAM)[0]?.title).toBe(
      "Connect Claude Code so @fixer-2 can run"
    );
    expect(connections(SAM)[0]?.preview).toStartWith("Sam hasn't connected");
    expect(items().filter((row) => row.userId !== SAM)).toHaveLength(0);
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
    // The blocked run before it doesn't make this a second failure in a row.
    expect(itemsFor(SAM)).toHaveLength(0);
    expect(itemsFor(DANA).map((row) => row.kind)).toEqual(["failure"]);
  });

  test("no requester: assignee, then on-call, then owners", async () => {
    const threadId = await signalThread();
    const sessionId = await blockedSession(threadId);
    await db.patch("threads", threadId, { assigneeUserId: OLA });
    await connectionNeeded(sessionId, []);
    expect(connections(OLA)).toHaveLength(1);
    expect(items()).toHaveLength(1);

    const second = await signalThread();
    await db.patch("orchestrators", leadOrchestrator()._id, {
      onCallUserId: SAM,
    });
    await connectionNeeded(await blockedSession(second), ["user_gone"]);
    expect(itemsFor(SAM).map((row) => row.threadId)).toEqual([second]);

    const third = await signalThread();
    await connectionNeeded(await blockedSession(third), []);
    // Owners only (Dana); nobody else.
    expect(
      items()
        .filter((row) => row.threadId === third)
        .map((row) => row.userId)
    ).toEqual([DANA]);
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
