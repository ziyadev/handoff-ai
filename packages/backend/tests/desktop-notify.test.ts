import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Desktop notifications (desktopNotify*.ts): an inbox row that needs a person
// (approval, question, connection) queues one OS notification, FYI rows
// never do, notify_user is throttled to one per (person, thread) per minute
// with later events coalesced, the Settings toggle turns it off, and the
// desktop host claims each row once.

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
const desktopNotify = await import("../convex/desktopNotify");
const {
  NOTIFY_STALE_MS,
  NOTIFY_WINDOW_MS,
  notificationPath,
  throttleDecision,
} = await import("../convex/desktopNotifyModel");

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

const notes = () => db.rows("desktopNotifications") as Row[];
const notesFor = (userId: string) =>
  notes().filter((row) => row.userId === userId);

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

let clock = 1_000_000;
const realNow = Date.now;

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = makeCtx(db);
  viewer = DANA;
  clock = 1_000_000;
  Date.now = () => clock;
});

afterEach(() => {
  Date.now = realNow;
});

const threadNumber = (threadId: string): number =>
  (db.rows("threads") as Row[]).find((row) => row._id === threadId)
    ?.number as number;

const notifyAgent = (threadId: string, title: string, body = "Body.") =>
  run<{ message: string; ok: boolean }>(desktopNotify.notifyFromAgent, {
    threadId,
    title,
    body,
  });

describe("throttleDecision", () => {
  test("sends, merges into an unshown one, drops after one was shown", () => {
    expect(throttleDecision(null, 0)).toBe("send");
    expect(throttleDecision({ createdAt: 0 }, 1000)).toBe("merge");
    expect(throttleDecision({ createdAt: 0, deliveredAt: 10 }, 1000)).toBe(
      "drop"
    );
    expect(
      throttleDecision({ createdAt: 0, deliveredAt: 10 }, NOTIFY_WINDOW_MS)
    ).toBe("send");
  });
});

describe("needs you", () => {
  test("an approval notifies each person it reaches, opening the thread", async () => {
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "I can look too." });
    await requestApproval(threadId);
    const key = `HND-${threadNumber(threadId)}`;
    expect(
      notes()
        .map((row) => row.userId)
        .sort()
    ).toEqual([DANA, SAM]);
    const [note] = notesFor(SAM);
    expect(note?.title?.startsWith("Approval needed · ")).toBe(true);
    expect(note?.title).not.toContain(key);
    expect(note?.body).toBe("Open the PR?");
    expect(note?.source).toBe("needs_you");
    expect(note?.path).toBe(`/threads/${key.toLowerCase()}`);
  });

  test("a mention is FYI: inbox row, no notification", async () => {
    const threadId = await createThread();
    await run(threads.sendMessage, {
      threadId,
      body: "@sam can you check?",
    });
    expect(
      (db.rows("inboxItems") as Row[]).some((row) => row.kind === "mention")
    ).toBe(true);
    expect(notes()).toEqual([]);
  });

  test("Desktop notifications off: nothing is queued", async () => {
    await db.insert("userPreferences", {
      userId: SAM,
      notifyDesktop: false,
      updatedAt: 0,
    });
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "I can look too." });
    await requestApproval(threadId);
    expect(notesFor(SAM)).toEqual([]);
    expect(notesFor(DANA)).toHaveLength(1);
  });
});

describe("notify_user rate limit", () => {
  test("one per thread per minute; later ones coalesce", async () => {
    const threadId = await createThread();
    expect((await notifyAgent(threadId, "First")).ok).toBe(true);
    clock += 5000;
    const second = await notifyAgent(threadId, "Second");
    expect(second.message).toContain("Folded");
    expect(notesFor(DANA)).toHaveLength(1);
    // Not shown yet: it carries the newest text.
    expect(notesFor(DANA)[0]?.title).toBe("Second");
    expect(notesFor(DANA)[0]?.coalesced).toBe(1);

    const claimed = await run<{ title: string }[]>(
      desktopNotify.claimForDesktop
    );
    expect(claimed.map((row) => row.title)).toEqual(["Second"]);

    // Shown already: a third inside the window is only counted.
    clock += 5000;
    await notifyAgent(threadId, "Third");
    expect(notesFor(DANA)).toHaveLength(1);
    expect(notesFor(DANA)[0]?.title).toBe("Second");
    expect(notesFor(DANA)[0]?.coalesced).toBe(2);
    expect(await run(desktopNotify.claimForDesktop)).toEqual([]);

    // A minute later a new one goes out.
    clock += NOTIFY_WINDOW_MS;
    await notifyAgent(threadId, "Fourth");
    expect(notesFor(DANA)).toHaveLength(2);
  });

  test("the throttle is per thread", async () => {
    const first = await createThread();
    const second = await createThread();
    await notifyAgent(first, "A");
    await notifyAgent(second, "B");
    expect(notesFor(DANA)).toHaveLength(2);
  });

  test("a Home chat opens the chat", async () => {
    const threadId = await createThread();
    await db.patch("threads", threadId, { kind: "chat" });
    await notifyAgent(threadId, "Done");
    expect(notesFor(DANA)[0]?.path).toBe(`/chat/${threadId}`);
    expect(
      notificationPath({ _id: threadId as never, kind: "chat", number: 3 })
    ).toBe(`/chat/${threadId}`);
  });

  test("the host never shows a stale row", async () => {
    const threadId = await createThread();
    await notifyAgent(threadId, "Old");
    clock += NOTIFY_STALE_MS + 1;
    expect(await run(desktopNotify.claimForDesktop)).toEqual([]);
    expect(notesFor(DANA)[0]?.deliveredAt).toBe(clock);
  });
});
