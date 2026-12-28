import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { RecentThread } from "../convex/navRecent";
import { FakeDb } from "./fake-db";

// nav.recentThreads / searchThreads / markRead / setPinned: the sidebar's
// threads for one viewer in one workspace.

const ORG = "org_1";
const OTHER_ORG = "org_2";
const DANA = "user_dana";
const SAM = "user_sam";

let viewer: string | null = DANA;
mock.module("../convex/workspaces", () => ({
  resolveActive: () =>
    Promise.resolve(
      viewer
        ? {
            userId: viewer,
            access: { organization: { id: ORG } },
            permissions: {},
            isFallback: false,
          }
        : null
    ),
  requireActive: () => Promise.reject(new Error("unused")),
  requirePermission: () => Promise.reject(new Error("unused")),
}));

const nav = await import("../convex/nav");
const limits = await import("../convex/navRecent");

let db: FakeDb;
let nextNumber = 0;
/** Tables queried, and `get`s by table, since the last reset. */
let queried: string[] = [];
let gets = 0;

const call = async <T>(fn: unknown, args: object = {}): Promise<T> =>
  await (
    fn as { _handler: (ctx: unknown, args: object) => Promise<T> }
  )._handler({ db }, args);

const recent = () => call<RecentThread[]>(nav.recentThreads);
const titles = async () => (await recent()).map((row) => row.title);

const addThread = async (
  title: string,
  fields: Record<string, unknown> = {}
): Promise<string> => {
  nextNumber += 1;
  return await db.insert("threads", {
    organizationId: ORG,
    number: nextNumber,
    title,
    status: "progress",
    attention: "none",
    orchestrator: { running: false, pendingWakes: 0 },
    createdBy: DANA,
    updatedAt: nextNumber,
    ...fields,
  });
};

beforeEach(() => {
  db = new FakeDb();
  viewer = DANA;
  nextNumber = 0;
  queried = [];
  gets = 0;
  const query = db.query.bind(db);
  const get = db.get.bind(db);
  db.query = (table) => {
    queried.push(table);
    return query(table);
  };
  db.get = (table, id) => {
    gets += 1;
    return get(table, id);
  };
});

describe("nav.recentThreads", () => {
  test("open threads the viewer started, owns or took part in, newest first", async () => {
    await addThread("started");
    await addThread("assigned", { createdBy: SAM, assigneeUserId: DANA });
    await addThread("took part", {
      createdBy: SAM,
      humanUserIds: [SAM, DANA],
      status: "review",
    });
    await addThread("someone else's", { createdBy: SAM, humanUserIds: [SAM] });
    await addThread("closed", { status: "done" });
    await addThread("other workspace", { organizationId: OTHER_ORG });
    expect(await titles()).toEqual(["took part", "assigned", "started"]);
  });

  test("nothing when signed out", async () => {
    await addThread("started");
    viewer = null;
    expect(await recent()).toEqual([]);
    expect(await call(nav.searchThreads, { text: "started" })).toEqual([]);
  });

  test("needs-you first, then pins in pin order, then the rest", async () => {
    const old = await addThread("old pin", { status: "done" });
    const waiting = await addThread("waiting", { attention: "needs-you" });
    await addThread("plain");
    const pin = await addThread("new pin");
    await call(nav.setPinned, { threadId: old, pinned: true });
    await call(nav.setPinned, { threadId: pin, pinned: true });
    await call(nav.setPinned, { threadId: waiting, pinned: true });
    const rows = await recent();
    expect(rows.map((row) => row.title)).toEqual([
      "waiting",
      "old pin",
      "new pin",
      "plain",
    ]);
    expect(rows.map((row) => row.needsYou)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    // A pin is the viewer's own.
    viewer = SAM;
    expect(await recent()).toEqual([]);
  });

  test("working: the lead's turn or a running session, never when closed", async () => {
    await addThread("turn", { orchestrator: { running: true } });
    const session = await addThread("session");
    const idle = await addThread("idle");
    await db.insert("sessions", {
      organizationId: ORG,
      threadId: session,
      state: "running",
    });
    await db.insert("sessions", {
      organizationId: ORG,
      threadId: idle,
      state: "suspended",
    });
    const working = (await recent()).filter((row) => row.working);
    expect(working.map((row) => row.title)).toEqual(["session", "turn"]);
  });

  test("bounded reads: a capped list, no read per row, no agent rows", async () => {
    await Promise.all(
      Array.from({ length: 80 }, (_, index) =>
        addThread(`t${index}`, {
          attention: index % 4 === 0 ? "needs-you" : "none",
        })
      )
    );
    queried = [];
    const rows = await recent();
    expect(rows.filter((row) => row.needsYou)).toHaveLength(
      limits.NEEDS_YOU_MAX
    );
    expect(rows).toHaveLength(limits.NEEDS_YOU_MAX + limits.RECENT_MAX);
    const many = queried.length;
    expect(gets).toBe(0);
    // Worker progress rewrites these; reading them would re-run the list.
    expect(queried).not.toContain("threadAgents");
    expect(queried).not.toContain("agentLive");
    db = new FakeDb();
    const query = db.query.bind(db);
    queried = [];
    db.query = (table) => {
      queried.push(table);
      return query(table);
    };
    await recent();
    expect(queried.length).toBe(many);
  });
});

describe("read marks", () => {
  const wrote = (authorKey: string, at: number) => ({
    lastUpdate: { authorKey, text: "hi", at },
  });

  test("unread once someone else writes after the viewer read it", async () => {
    const id = await addThread("a", wrote("handoff", 5));
    // Threads from before the first mark aren't all unread.
    expect((await recent())[0]?.unread).toBe(false);
    await call(nav.markRead, { key: "HND-1" });
    expect((await recent())[0]?.unread).toBe(false);
    const later = Date.now() + 1000;
    await db.patch("threads", id, wrote(`user:${DANA}`, later));
    expect((await recent())[0]?.unread).toBe(false);
    await db.patch("threads", id, wrote("handoff", later));
    expect((await recent())[0]?.unread).toBe(true);
  });

  test("reading a quiet thread again writes nothing", async () => {
    await addThread("a", wrote("handoff", 5));
    await call(nav.markRead, { key: "HND-1" });
    const [first] = db.rows("threadMarks");
    await call(nav.markRead, { key: "HND-1" });
    expect(db.rows("threadMarks")).toEqual(first ? [first] : []);
  });

  test("marks and pins stay inside the active workspace", async () => {
    const id = await addThread("a", { organizationId: OTHER_ORG });
    await call(nav.markRead, { key: "HND-1" });
    await expect(
      call(nav.setPinned, { threadId: id, pinned: true })
    ).rejects.toThrow();
    expect(db.rows("threadMarks")).toEqual([]);
  });

  test("pins stop at the cap and can be removed", async () => {
    const ids: string[] = [];
    for (let index = 0; index <= limits.PINS_MAX; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: in pin order.
      ids.push(await addThread(`t${index}`));
    }
    const pin = (threadId: string | undefined, pinned: boolean) =>
      call(nav.setPinned, { threadId, pinned });
    for (const id of ids.slice(0, limits.PINS_MAX)) {
      // biome-ignore lint/performance/noAwaitInLoops: in pin order.
      await pin(id, true);
    }
    await expect(pin(ids.at(-1), true)).rejects.toThrow();
    await pin(ids[0], false);
    await pin(ids.at(-1), true);
    const kept = (await recent()).filter((row) => row.pinned);
    expect(kept).toHaveLength(limits.PINS_MAX);
  });
});

describe("nav.searchThreads", () => {
  test("titles and exact keys of the active workspace only", async () => {
    await addThread("Fix checkout", { createdBy: SAM, status: "done" });
    await addThread("Write docs");
    await addThread("Fix login", { organizationId: OTHER_ORG });
    const search = (text: string) =>
      call<{ key: string }[]>(nav.searchThreads, { text });
    expect((await search("fix")).map((row) => row.key)).toEqual(["HND-1"]);
    expect((await search("hnd-2")).map((row) => row.key)).toEqual(["HND-2"]);
    expect(await search("hnd-3")).toEqual([]);
    expect(await search("  ")).toEqual([]);
  });

  const say = async (
    threadId: string,
    row: Record<string, unknown>,
    organizationId = ORG
  ) =>
    await db.insert("threadActivities", {
      organizationId,
      threadId,
      at: 1,
      ...row,
    });

  test("finds what was said: messages, then reports, with the matching line", async () => {
    const help = await addThread("Update the help center");
    const refund = await addThread("Customer email from Lee");
    const report = await addThread("Weekly numbers");
    const chat = await addThread("My chat", { kind: "chat" });
    const other = await addThread("Elsewhere", { organizationId: OTHER_ORG });
    await say(refund, {
      type: "message",
      authorKey: "triage",
      authorId: "triage",
      body: "Lee wants their money back.\nApprove the **$340 refund**?",
    });
    await say(help, {
      type: "message",
      authorKey: "user:dana",
      authorId: "user:dana",
      body: "Add the refund policy page",
    });
    await say(report, {
      type: "report",
      authorKey: "analyst",
      authorId: "analyst",
      toId: "handoff",
      cost: 0,
      findings: [],
      verdict: "clear",
      summary: "Refunds went down 12% this week",
    });
    await say(chat, {
      type: "message",
      authorKey: "handoff",
      authorId: "handoff",
      body: "refund talk in a private chat",
    });
    await say(
      other,
      {
        type: "message",
        authorKey: "x",
        authorId: "x",
        body: "refund in another workspace",
      },
      OTHER_ORG
    );
    const hits = await call<{ key: string; line?: string; title: string }[]>(
      nav.searchThreads,
      { text: "refund" }
    );
    expect(hits).toEqual([
      {
        key: "HND-2",
        title: "Customer email from Lee",
        status: "progress",
        line: "Approve the $340 refund?",
      },
      {
        key: "HND-1",
        title: "Update the help center",
        status: "progress",
        line: "Add the refund policy page",
      },
      {
        key: "HND-3",
        title: "Weekly numbers",
        status: "progress",
        line: "Refunds went down 12% this week",
      },
    ]);
  });

  test("a title hit comes first, once, without a line", async () => {
    const id = await addThread("Refund for Lee");
    await say(id, {
      type: "message",
      authorKey: "triage",
      authorId: "triage",
      body: "the refund is approved",
    });
    expect(
      await call<unknown[]>(nav.searchThreads, { text: "refund" })
    ).toEqual([{ key: "HND-1", title: "Refund for Lee", status: "progress" }]);
  });
});

describe("matchingLine", () => {
  test("the line with the word, cut around it", async () => {
    const { matchingLine } = await import("../convex/threadSearch");
    expect(matchingLine("one\ntwo refund\nthree", "refund")).toBe("two refund");
    expect(matchingLine("no match here", "refund")).toBe("no match here");
    const long = `${"a ".repeat(100)}the refund ${"b ".repeat(100)}`;
    const line = matchingLine(long, "refund");
    expect(line.startsWith("…")).toBe(true);
    expect(line.endsWith("…")).toBe(true);
    expect(line).toContain("the refund");
    expect(line.length).toBeLessThanOrEqual(142);
  });
});
