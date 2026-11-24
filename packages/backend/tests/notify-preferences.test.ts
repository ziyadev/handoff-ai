import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Notification preferences: a muted kind still gets its inbox row, but already
// read (no badge, no digest; approvals stay pending). The daily digest picks
// a user's unread rows since their last digest and skips users with none.
// Same harness as inbox.test.ts.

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

// Digest emails: recorded, or thrown when `failSend` is set.
interface SentDigest {
  idempotencyKey: string;
  lines: { label: string; title: string }[];
  to: string;
  total: number;
}
let sent: SentDigest[] = [];
let failSend = false;
const realEmail = await import("../convex/email");
mock.module("../convex/email", () => ({
  ...realEmail,
  sendDigestEmail: (_ctx: unknown, input: SentDigest) => {
    if (failSend) {
      return Promise.reject(new Error("resend down"));
    }
    sent.push(input);
    return Promise.resolve();
  },
}));

/** Workspaces each user currently belongs to (listUserOrganizations). */
let orgsOf: Record<string, string[]> = {};

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const inbox = await import("../convex/inbox");
const inboxDigest = await import("../convex/inboxDigest");
const { digestSince, DIGEST_MAX_LOOKBACK_MS, selectDigestItems, wantsKind } =
  await import("../convex/inboxModel");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let scheduled: { args: unknown; name: string }[] = [];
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
  if (name.endsWith("listUserOrganizations")) {
    const { userId } = args as { userId: string };
    return Promise.resolve(
      (orgsOf[userId] ?? [ORG]).map((id) => ({ organization: { id } }))
    );
  }
  if (name.endsWith("findOne")) {
    const id = (args as { where: { value: string }[] }).where[0]?.value;
    return Promise.resolve({ _id: id, email: `${id}@example.com` });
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
  scheduler: {
    runAfter: (_delay: number, ref: unknown, args: unknown) => {
      scheduled.push({ name: refName(ref), args });
      return Promise.resolve("job");
    },
  },
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const items = () => db.rows("inboxItems") as Row[];
const itemsFor = (userId: string) =>
  items().filter((row) => row.userId === userId);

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

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = makeCtx(db);
  scheduled = [];
  sent = [];
  failSend = false;
  orgsOf = {};
  viewer = DANA;
});

const setPrefs = async (userId: string, prefs: Record<string, unknown>) =>
  await db.insert("userPreferences", { userId, updatedAt: 0, ...prefs });

const unreadFor = (userId: string) =>
  itemsFor(userId).filter((row) => row.readAt === undefined);

describe("wantsKind", () => {
  test("unset or missing preferences keep every kind on", () => {
    expect(wantsKind(null, "mention")).toBe(true);
    expect(wantsKind({}, "failure")).toBe(true);
    expect(wantsKind({ notifyMentions: true }, "mention")).toBe(true);
  });

  test("each toggle mutes only its kind", () => {
    const prefs = { notifyMentions: false };
    expect(wantsKind(prefs, "mention")).toBe(false);
    expect(wantsKind(prefs, "approval")).toBe(true);
    expect(wantsKind({ notifyAssignments: false }, "review")).toBe(false);
    expect(wantsKind({ notifyAgentQuestions: false }, "approval")).toBe(false);
    expect(wantsKind({ notifyRunFailures: false }, "failure")).toBe(false);
  });

  test("assignments follow notifyAssignments, blocked runs notifyRunFailures", () => {
    expect(wantsKind({ notifyAssignments: false }, "assignment")).toBe(false);
    expect(wantsKind({ notifyAssignments: false }, "connection")).toBe(true);
    expect(wantsKind({ notifyRunFailures: false }, "connection")).toBe(false);
    expect(wantsKind({ notifyRunFailures: false }, "assignment")).toBe(true);
  });
});

describe("gating", () => {
  test("no prefs row: mentions arrive unread as before", async () => {
    const threadId = await createThread();
    await run(threads.sendMessage, { threadId, body: "@sam take a look" });
    expect(unreadFor(SAM).map((row) => row.kind)).toEqual(["mention"]);
  });

  test("muted mentions are recorded already read", async () => {
    await setPrefs(SAM, { notifyMentions: false });
    const threadId = await createThread();
    await run(threads.sendMessage, { threadId, body: "@sam take a look" });
    const [row] = itemsFor(SAM);
    expect(row?.kind).toBe("mention");
    expect(row?.readAt).toBeNumber();
    viewer = SAM;
    expect(
      await run<{ open: number; unread: number }>(inbox.counts)
    ).toMatchObject({ unread: 0, open: 0 });
  });

  test("approvers get agent questions unread even when muted", async () => {
    await setPrefs(DANA, { notifyAgentQuestions: false });
    const threadId = await createThread();
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "Following." });
    await requestApproval(threadId);
    // Dana (owner) can answer it, so muting doesn't hide it (inboxNotify.ts).
    expect(unreadFor(DANA).map((row) => row.kind)).toEqual(["approval"]);
    viewer = DANA;
    expect(
      await run<{ approvalsPending: number; unread: number }>(inbox.counts)
    ).toMatchObject({ approvalsPending: 1, unread: 1 });
  });

  test("muted run failures stay read when the open row is refreshed", async () => {
    await setPrefs(DANA, { notifyRunFailures: false });
    const threadId = await createThread();
    // Only the "Repeated failures" on-call gets failure rows now.
    for (const row of db.rows("orchestrators") as Row[]) {
      // biome-ignore lint/performance/noAwaitInLoops: a handful of seeded rows.
      await db.patch("orchestrators", row._id, { onCallUserId: DANA });
    }
    await db.insert("sessions", {
      threadId,
      organizationId: ORG,
      agentKey: "claude-0",
      state: "failed",
      error: "exit 1",
      updatedAt: 1,
      endedAt: 1,
    });
    const { notifySessionFailed, notifyThreadStatus } = await import(
      "../convex/inboxNotify"
    );
    const sessionId = await db.insert("sessions", {
      threadId,
      organizationId: ORG,
      agentKey: "claude",
      state: "failed",
      error: "exit 1",
      updatedAt: 2,
      endedAt: 2,
    });
    const session = (await db.get("sessions", sessionId)) as Row;
    await notifySessionFailed(ctx as never, session as never, "Crashed");
    await notifySessionFailed(ctx as never, session as never, "Crashed");
    await notifyThreadStatus(
      ctx as never,
      threadId as never,
      "failed",
      "handoff"
    );
    const failures = itemsFor(DANA).filter((row) => row.kind === "failure");
    expect(failures).toHaveLength(1);
    expect(failures[0]?.readAt).toBeNumber();
  });
});

describe("gating new kinds", () => {
  test("muted assignments arrive read but stay in the To-do view", async () => {
    await setPrefs(SAM, { notifyAssignments: false });
    const threadId = await createThread();
    const { notifyAssigned } = await import("../convex/inboxNotify");
    await notifyAssigned(ctx as never, { _id: threadId } as never, {
      assigneeUserId: SAM,
      actorKey: `user:${DANA}`,
      reason: "owns checkout",
    });
    const [row] = itemsFor(SAM);
    expect(row?.kind).toBe("assignment");
    expect(row?.readAt).toBeNumber();
    viewer = SAM;
    expect(
      await run<{ open: number; unread: number }>(inbox.counts)
    ).toMatchObject({ unread: 0, open: 1 });
  });

  test("muted run failures mute blocked-run rows too", async () => {
    await setPrefs(SAM, { notifyRunFailures: false });
    const threadId = await createThread();
    const { notifyConnectionNeeded } = await import("../convex/inboxNotify");
    const sessionId = await db.insert("sessions", {
      threadId,
      organizationId: ORG,
      agentKey: "fixer",
      harnessId: "claude-code",
      state: "failed",
      errorCode: "needs_connection",
      error: "Sam hasn't connected Claude Agent.",
    });
    await notifyConnectionNeeded(ctx as never, { _id: threadId } as never, {
      session: (await db.get("sessions", sessionId)) as never,
      recipients: [SAM],
      harnessId: "claude-code",
    });
    const [row] = itemsFor(SAM);
    expect(row?.kind).toBe("connection");
    expect(row?.readAt).toBeNumber();
  });
});

describe("digest selection", () => {
  const NOW = 10 * DIGEST_MAX_LOOKBACK_MS;

  test("window starts at the last digest, capped by the lookback", () => {
    expect(digestSince(NOW - 1000, NOW)).toBe(NOW - 1000);
    expect(digestSince(undefined, NOW)).toBe(NOW - DIGEST_MAX_LOOKBACK_MS);
    expect(digestSince(1, NOW)).toBe(NOW - DIGEST_MAX_LOOKBACK_MS);
  });

  test("keeps unread, open rows after the window start, newest first", () => {
    const rows = [
      { createdAt: 5 },
      { createdAt: 9 },
      { createdAt: 7, readAt: 8 },
      { createdAt: 8, archivedAt: 8 },
      { createdAt: 6, resolvedAt: 7 },
      { createdAt: 3 },
    ];
    const { items: picked, total } = selectDigestItems(rows, 4);
    expect(total).toBe(2);
    expect(picked.map((row) => row.createdAt)).toEqual([9, 5]);
  });
});

describe("digest cron", () => {
  /** Runs the cron, then each per-user job it scheduled; returns failures. */
  const sendAll = async (): Promise<string[]> => {
    scheduled = [];
    await run(inboxDigest.sendDigests, { cursor: null });
    const jobs = scheduled.filter((job) => job.name.endsWith("sendDigestTo"));
    const failures: string[] = [];
    for (const job of jobs) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: jobs run one at a time, like transactions.
        await run(inboxDigest.sendDigestTo, job.args);
      } catch (error) {
        failures.push((error as Error).message);
      }
    }
    return failures;
  };
  const lastSent = () =>
    db.rows("inboxDigests").map((row) => [row.userId, row.lastSentAt]);

  test("emails opted-in users with something new, once", async () => {
    await setPrefs(SAM, { notifyDigest: true });
    await setPrefs(DANA, { notifyDigest: true });
    await setPrefs(OLA, { notifyDigest: false });
    const threadId = await createThread();
    await run(threads.sendMessage, {
      threadId,
      body: "@sam @ola have a look",
    });
    await sendAll();
    // Dana has nothing; Ola opted out.
    expect(sent.map((mail) => [mail.to, mail.total])).toEqual([
      [`${SAM}@example.com`, 1],
    ]);
    expect(sent[0]?.lines[0]).toMatchObject({
      label: "Mention",
      title: "@sam @ola have a look",
    });
    expect(db.rows("inboxDigests").map((row) => row.userId)).toEqual([SAM]);

    sent = [];
    await sendAll();
    expect(sent).toEqual([]);
  });

  test("read rows and muted kinds are left out", async () => {
    await setPrefs(SAM, { notifyDigest: true, notifyMentions: false });
    const threadId = await createThread();
    await run(threads.sendMessage, { threadId, body: "@sam have a look" });
    await sendAll();
    expect(sent).toEqual([]);
    expect(db.rows("inboxDigests")).toHaveLength(0);
  });

  test("a failed send keeps the window; the retry sends the same rows once", async () => {
    await setPrefs(SAM, { notifyDigest: true });
    const threadId = await createThread();
    await run(threads.sendMessage, { threadId, body: "@sam have a look" });
    failSend = true;
    expect(await sendAll()).toEqual(["resend down"]);
    expect(lastSent()).toEqual([]);

    failSend = false;
    await sendAll();
    expect(sent.map((mail) => mail.total)).toEqual([1]);
    expect(lastSent()).toHaveLength(1);
    await sendAll();
    expect(sent).toHaveLength(1);
  });

  test("rows from workspaces the user left are dropped", async () => {
    await setPrefs(SAM, { notifyDigest: true });
    const threadId = await createThread();
    await run(threads.sendMessage, { threadId, body: "@sam have a look" });
    orgsOf = { [SAM]: ["org_other"] };
    await sendAll();
    expect(sent).toEqual([]);
    expect(lastSent()).toEqual([]);
  });
});
