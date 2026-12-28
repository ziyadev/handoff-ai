import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FakeDb } from "./fake-db";

// nav.counts: the sidebar's badges, one viewer in one workspace.

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";

let signedIn = true;
mock.module("../convex/workspaces", () => ({
  resolveActive: () =>
    Promise.resolve(
      signedIn
        ? {
            userId: DANA,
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

let db: FakeDb;
const counts = async () =>
  await (
    nav.counts as unknown as {
      _handler: (ctx: unknown, args: object) => Promise<unknown>;
    }
  )._handler({ db }, {});

const ZERO = {
  needsYou: 0,
  inboxUnread: 0,
  pendingApprovals: 0,
  myOpenThreads: 0,
  workingNow: 0,
  openSignals: 0,
  needsReconnect: false,
};

const add = async (
  table: string,
  rows: readonly Record<string, unknown>[]
): Promise<void> => {
  await Promise.all(
    rows.map((row) => db.insert(table, { organizationId: ORG, ...row }))
  );
};

beforeEach(() => {
  db = new FakeDb();
  signedIn = true;
});

describe("nav.counts", () => {
  test("zeros in an empty workspace and when signed out", async () => {
    expect(await counts()).toEqual(ZERO);
    await add("signals", [{ status: "open" }]);
    signedIn = false;
    expect(await counts()).toEqual(ZERO);
  });

  test("counts only the viewer's rows in the active workspace", async () => {
    await add("inboxItems", [
      { userId: DANA, kind: "mention" },
      { userId: DANA, kind: "approval" },
      // Read, still pending.
      { userId: DANA, kind: "approval", readAt: 5 },
      { userId: DANA, kind: "approval", readAt: 5, resolvedAt: 6 },
      { userId: DANA, kind: "failure", resolvedAt: 6 },
      { userId: SAM, kind: "approval" },
      { userId: DANA, kind: "approval", organizationId: "org_2" },
    ]);
    await add("threads", [
      // Started and assigned: counted once.
      { createdBy: DANA, assigneeUserId: DANA, status: "progress" },
      { createdBy: SAM, assigneeUserId: DANA, status: "review" },
      { createdBy: DANA, status: "backlog" },
      { createdBy: DANA, status: "done" },
      { createdBy: SAM, status: "todo" },
      { createdBy: DANA, status: "todo", organizationId: "org_2" },
    ]);
    await add("sessions", [
      { state: "starting" },
      { state: "running" },
      { state: "waiting" },
      { state: "paused" },
      { state: "suspended" },
      { state: "finished" },
      { state: "running", organizationId: "org_2" },
    ]);
    await add("signals", [
      { status: "open" },
      { status: "acknowledged" },
      { status: "open", organizationId: "org_2" },
    ]);
    expect(await counts()).toEqual({
      // These rows have no thread: nothing to answer.
      needsYou: 0,
      inboxUnread: 2,
      pendingApprovals: 2,
      myOpenThreads: 3,
      // Starting and running only: waiting, paused and suspended are idle.
      workingNow: 2,
      openSignals: 1,
      needsReconnect: false,
    });
  });

  test("needsYou: open asks and pending approvals, read or not", async () => {
    await add("inboxItems", [
      { userId: DANA, kind: "request", threadId: "t1", readAt: 5 },
      { userId: DANA, kind: "approval", threadId: "t1" },
      { userId: DANA, kind: "request", threadId: "t1", resolvedAt: 6 },
      { userId: DANA, kind: "approval", threadId: "t1", archivedAt: 6 },
      // Informational kinds never count.
      { userId: DANA, kind: "mention", threadId: "t1" },
      { userId: DANA, kind: "failure", threadId: "t1" },
      { userId: SAM, kind: "request", threadId: "t1" },
    ]);
    expect(await counts()).toMatchObject({ needsYou: 2 });
  });

  test("a count stops at the cap", async () => {
    await add(
      "threads",
      Array.from({ length: nav.NAV_COUNT_CAP + 20 }, () => ({
        createdBy: DANA,
        status: "todo",
      }))
    );
    expect(await counts()).toMatchObject({ myOpenThreads: nav.NAV_COUNT_CAP });
  });

  test("needsReconnect: only a dead workspace login", async () => {
    await add("harnessConnections", [
      { userId: "workspace", harnessId: "claude-code", status: "connected" },
      { userId: "workspace", harnessId: "cursor", status: "disconnected" },
      // A member's own old row, and another workspace's.
      { userId: SAM, harnessId: "cursor", status: "error" },
      {
        organizationId: "org_2",
        userId: "workspace",
        harnessId: "cursor",
        status: "error",
      },
    ]);
    expect(await counts()).toEqual(ZERO);
    const [claude] = db.rows("harnessConnections");
    await db.patch("harnessConnections", claude?._id ?? "", {
      needsReconnect: true,
    });
    expect(await counts()).toMatchObject({ needsReconnect: true });
    await db.patch("harnessConnections", claude?._id ?? "", {
      needsReconnect: undefined,
      status: "error",
    });
    expect(await counts()).toMatchObject({ needsReconnect: true });
  });
});
