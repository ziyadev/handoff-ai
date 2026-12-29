import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { fileSummary, isUndoable, serviceEntry } from "../convex/activityModel";
import { FakeDb } from "./fake-db";

// The Activity timeline (activityModel.ts, activity.ts): every acting
// tool's entry, the timeline by agent and day, and Undo with its conflict
// checks (app records here; files on the host, mocked as its answer).

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";
let viewer = DANA;
let managers = new Set<string>();

const active = () =>
  Promise.resolve({
    userId: viewer,
    access: { organization: { id: ORG } },
    permissions: managers.has(viewer) ? { agent: ["manage"] } : {},
  });
mock.module("../convex/workspaces", () => ({
  resolveActive: active,
  requireActive: active,
  requirePermission: active,
}));

/** What the host got (`/local/file-actions/undo`) and answers. */
const undos: Record<string, unknown>[] = [];
let hostAnswer: Record<string, unknown> = { ok: true, path: "/x" };
const realWorker = await import("../convex/harnessWorker");
mock.module("../convex/harnessWorker", () => ({
  ...realWorker,
  workerConfigured: () => true,
  undoFileActionRequest: (body: Record<string, unknown>) => {
    undos.push(body);
    return Promise.resolve(hostAnswer);
  },
}));
process.env.HANDOFF_DESKTOP = "1";

let db: FakeDb;

// App records without the app machinery: a record is just its values.
mock.module("../convex/artifacts", () => ({
  insertRecord: async (
    _ctx: unknown,
    input: {
      artifact: { _id: string };
      collection?: string;
      createdBy: string;
      values: Record<string, unknown>;
    }
  ) =>
    await db.insert("artifactRows", {
      artifactId: input.artifact._id,
      organizationId: ORG,
      collection: input.collection,
      values: input.values,
      createdBy: input.createdBy,
      createdAt: 1,
      updatedAt: 1,
    }),
  patchRecord: async (
    _ctx: unknown,
    _artifact: unknown,
    row: { _id: string; values: Record<string, unknown> },
    changes: Record<string, unknown>
  ) => {
    await db.patch("artifactRows", row._id, {
      values: { ...row.values, ...changes },
    });
  },
  removeRecord: async (
    _ctx: unknown,
    _artifact: unknown,
    row: { _id: string }
  ) => {
    await db.delete("artifactRows", row._id);
  },
}));

const activity = await import("../convex/activity");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const handler = (fn: unknown): Handler =>
  (fn as { _handler: Handler })._handler;

const inner = () => ({ db, scheduler: { runAfter: () => Promise.resolve() } });
const route = (ref: unknown, args: unknown) => {
  const [module, fn] = getFunctionName(ref as never).split(":");
  if (module !== "activity" || !fn) {
    throw new Error(`Unexpected call ${module}:${fn}`);
  }
  return handler((activity as Record<string, unknown>)[fn])(inner(), args);
};
const actionCtx = () => ({
  runQuery: (ref: unknown, args: unknown) => route(ref, args),
  runMutation: (ref: unknown, args: unknown) => route(ref, args),
});

interface UndoResult {
  conflict?: boolean;
  forceable?: boolean;
  message?: string;
  ok: boolean;
}
const undo = async (actionId: string, force = false): Promise<UndoResult> =>
  (await handler(activity.undo)(actionCtx(), {
    actionId,
    force,
  })) as UndoResult;

const thread = async (createdBy = DANA) =>
  await db.insert("threads", {
    organizationId: ORG,
    number: 7,
    title: "Tidy the shop folder",
    createdBy,
  });

const fileRow = async (threadId: string, at = 100, agentName = "Handoff") =>
  await db.insert("agentActions", {
    organizationId: ORG,
    at,
    threadId,
    agentKey: "handoff",
    agentName,
    tool: "edit_file",
    kind: "file",
    summary: "Edited prices.txt",
    inverse: {
      kind: "file",
      roots: ["/shop"],
      undo: {
        op: "restore",
        path: "/shop/prices.txt",
        snapshot: "00000000-0000-0000-0000-000000000001",
        expect: "sha256:new",
      },
    },
  });

beforeEach(() => {
  db = new FakeDb();
  undos.length = 0;
  viewer = DANA;
  managers = new Set();
  hostAnswer = { ok: true, path: "/shop/prices.txt" };
});

describe("entries", () => {
  test("file lines say what happened in plain words", () => {
    expect(
      fileSummary("move", "/a/invoice.pdf", "/a/Invoices/invoice.pdf")
    ).toBe("Moved invoice.pdf to Invoices");
    expect(fileSummary("move", "/a/x.txt", "/a/y.txt")).toBe(
      "Renamed x.txt to y.txt"
    );
    expect(fileSummary("write", "/a/n.txt", undefined, true)).toBe(
      "Created n.txt"
    );
    expect(fileSummary("delete", "/a/n.txt")).toBe("Deleted n.txt");
  });

  test("a message sent through a service says it can't be undone", () => {
    const sent = serviceEntry("Gmail", "send_message");
    expect(sent.kind).toBe("message");
    expect(isUndoable(sent.inverse)).toBe(false);
    expect(sent.inverse).toMatchObject({
      kind: "none",
      reason: expect.stringContaining("can't be taken back"),
    });
    expect(serviceEntry("Linear", "create_issue").kind).toBe("service");
  });

  test("record names the agent from its thread", async () => {
    const threadId = await thread();
    await db.insert("threadAgents", {
      threadId,
      organizationId: ORG,
      key: "fixer",
      name: "Fixer",
    });
    await handler(activity.record)(inner(), {
      threadId,
      agentKey: "fixer",
      tool: "write_file",
      kind: "file",
      summary: "Created notes.txt",
      inverse: { kind: "none", reason: "too big" },
    });
    expect(db.rows("agentActions")[0]).toMatchObject({
      agentName: "Fixer",
      organizationId: ORG,
    });
  });
});

describe("the timeline", () => {
  test("newest first, filtered by agent and by day", async () => {
    const threadId = await thread();
    await fileRow(threadId, 100, "Handoff");
    await fileRow(threadId, 200, "Bookkeeper");
    await fileRow(threadId, 300, "Handoff");
    const list = async (args: Record<string, unknown>) =>
      (
        (await handler(activity.timeline)(inner(), {
          paginationOpts: { numItems: 10, cursor: null },
          ...args,
        })) as { page: { agentName: string; at: number; canUndo: boolean }[] }
      ).page;
    expect((await list({})).map((row) => row.at)).toEqual([300, 200, 100]);
    expect((await list({ agent: "Handoff" })).map((row) => row.at)).toEqual([
      300, 100,
    ]);
    expect(
      (await list({ day: { start: 150, end: 250 } })).map((row) => row.at)
    ).toEqual([200]);
    expect((await list({}))[0]?.canUndo).toBe(true);
    viewer = SAM;
    expect((await list({}))[0]?.canUndo).toBe(false);
  });
});

describe("undo", () => {
  test("a file change goes back through the host, once", async () => {
    const id = await fileRow(await thread());
    expect(await undo(id)).toEqual({ ok: true });
    expect(undos[0]).toMatchObject({
      roots: ["/shop"],
      force: false,
      undo: { op: "restore", path: "/shop/prices.txt" },
    });
    expect((await db.get("agentActions", id))?.undoneAt).toBeNumber();
    expect(await undo(id)).toMatchObject({
      ok: false,
      message: "It was already undone.",
    });
  });

  test("a file changed since is a conflict the person can override", async () => {
    const id = await fileRow(await thread());
    hostAnswer = {
      ok: false,
      code: "conflict",
      forceable: true,
      message: "prices.txt was changed again since.",
    };
    expect(await undo(id)).toEqual({
      ok: false,
      message: "prices.txt was changed again since.",
      conflict: true,
      forceable: true,
    });
    expect((await db.get("agentActions", id))?.undoneAt).toBeUndefined();
    hostAnswer = { ok: true, path: "/shop/prices.txt" };
    expect(await undo(id, true)).toEqual({ ok: true });
    expect(undos[1]).toMatchObject({ force: true });
  });

  test("only the task's starter or an agent manager may undo", async () => {
    const id = await fileRow(await thread(DANA));
    viewer = SAM;
    expect(await undo(id)).toMatchObject({ ok: false, conflict: false });
    expect(undos).toHaveLength(0);
    managers.add(SAM);
    expect(await undo(id)).toEqual({ ok: true });
  });

  test("what can't be undone says why", async () => {
    const threadId = await thread();
    const id = await db.insert("agentActions", {
      organizationId: ORG,
      at: 1,
      threadId,
      agentKey: "handoff",
      agentName: "Handoff",
      tool: "gmail_send",
      ...serviceEntry("Gmail", "send_message"),
    });
    expect(await undo(id)).toMatchObject({
      ok: false,
      message: expect.stringContaining("Sent through Gmail"),
    });
  });

  test("app records: added removed, changed restored, removed added back", async () => {
    const threadId = await thread();
    const artifactId = await db.insert("artifacts", {
      organizationId: ORG,
      title: "Daily sales",
    });
    const added = await db.insert("artifactRows", {
      artifactId,
      values: { item: "Latte", total: 4 },
    });
    const changed = await db.insert("artifactRows", {
      artifactId,
      values: { item: "Tea", total: 3 },
    });
    const id = await db.insert("agentActions", {
      organizationId: ORG,
      at: 1,
      threadId,
      agentKey: "handoff",
      agentName: "Handoff",
      tool: "write_app_records",
      kind: "app_records",
      summary: "Added 1 record, changed 1 record in Daily sales",
      inverse: {
        kind: "app_records",
        artifactId,
        added: [added],
        changed: [{ id: changed, before: { total: 2 }, after: { total: 3 } }],
        removed: [
          { values: { item: "Scone", total: 5 }, createdBy: "handoff" },
        ],
      },
    });
    expect(await undo(id)).toEqual({ ok: true });
    const rows = db.rows("artifactRows");
    expect(rows.map((row) => row.values)).toEqual([
      { item: "Tea", total: 2 },
      { item: "Scone", total: 5 },
    ]);
  });

  test("app records changed again since are a conflict", async () => {
    const threadId = await thread();
    const artifactId = await db.insert("artifacts", {
      organizationId: ORG,
      title: "Stock",
    });
    const row = await db.insert("artifactRows", {
      artifactId,
      values: { item: "Milk", count: 9 },
    });
    const id = await db.insert("agentActions", {
      organizationId: ORG,
      at: 1,
      threadId,
      agentKey: "handoff",
      agentName: "Handoff",
      tool: "write_app_records",
      kind: "app_records",
      summary: "Changed 1 record in Stock",
      inverse: {
        kind: "app_records",
        artifactId,
        added: [],
        changed: [{ id: row, before: { count: 4 }, after: { count: 6 } }],
        removed: [],
      },
    });
    expect(await undo(id)).toMatchObject({
      ok: false,
      conflict: true,
      forceable: true,
    });
    expect((await db.get("artifactRows", row))?.values).toEqual({
      item: "Milk",
      count: 9,
    });
    expect(await undo(id, true)).toEqual({ ok: true });
    expect((await db.get("artifactRows", row))?.values).toEqual({
      item: "Milk",
      count: 4,
    });
  });

  test("changedSince compares only the fields the agent wrote", () => {
    expect(activity.changedSince({ a: 1, b: 2, c: 9 }, { a: 1, b: 2 })).toEqual(
      []
    );
    expect(activity.changedSince({ a: 1, b: 3 }, { a: 1, b: 2 })).toEqual([
      "b",
    ]);
  });
});
