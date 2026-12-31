import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Managing Home chats (chats.ts): pin, archive and restore, bulk delete,
// and the delete cascade (threadCleanup.deleteThreadBatch) over every table
// keyed by a thread or a session.

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";
const MEMBERS = [
  {
    memberId: "m1",
    userId: DANA,
    role: "owner",
    createdAt: 1,
    name: "Dana Lee",
    email: "dana@example.com",
    image: null,
  },
  {
    memberId: "m2",
    userId: SAM,
    role: "member",
    createdAt: 2,
    name: "Sam Ortiz",
    email: "sam@example.com",
    image: null,
  },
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

const chats = await import("../convex/chats");
const threadCleanup = await import("../convex/threadCleanup");
const { default: schema } = await import("../convex/schema");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];
let deletedFiles: string[];

const argKeys = (args: unknown) => Object.keys((args ?? {}) as object).sort();

/** Rate limits that are spent (the limiter answers "not ok"). */
let spentLimits = new Set<string>();

const callRef = (ref: unknown, args: unknown) => {
  const limit = (args ?? {}) as { config?: { rate?: unknown }; name?: string };
  if (limit.config?.rate !== undefined) {
    return Promise.resolve(
      spentLimits.has(limit.name ?? "")
        ? { ok: false, retryAfter: 60_000 }
        : { ok: true, retryAfter: undefined }
    );
  }
  const keys = argKeys(args).join(",");
  if (keys === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  if (keys === "organizationId,userId") {
    const member = MEMBERS.find(
      (row) => row.userId === (args as { userId: string }).userId
    );
    return Promise.resolve(
      member
        ? { memberId: member.memberId, role: member.role, dynamicRoles: [] }
        : null
    );
  }
  throw new Error(`unexpected call ${getFunctionName(ref as never)}`);
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];
const threadRow = (id: string) =>
  rows("threads").find((row) => row._id === id) as Row | undefined;

const errorText = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      return (error.data as { message: string }).message;
    }
    return (error as Error).message;
  }
  throw new Error("expected an error");
};

const createChat = async (text = "What's the plan for today?") =>
  (await run<{ chatId: string }>(chats.create, { text })).chatId;

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
      cancel: () => Promise.resolve(),
    },
    storage: {
      delete: (id: string) => {
        deletedFiles.push(id);
        return Promise.resolve();
      },
    },
  };
  deletedFiles = [];
  scheduled = [];
  viewer = DANA;
  spentLimits = new Set();
});

interface ListRow {
  _id: string;
  pinned: boolean;
  title: string;
  working: boolean;
}
const listed = async () => await run<ListRow[]>(chats.list);
const archivedList = async (search?: string) =>
  await run<{ _id: string; title: string }[]>(
    chats.archived,
    search === undefined ? {} : { search }
  );

const DELETE_BATCH = "threadCleanup:deleteThreadBatch";
const MAX_ROUNDS = 100;

/** Runs the delete batches the way the scheduler would, until none is left. */
const drainDeletes = async () => {
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const job = scheduled.shift();
    if (!job) {
      return;
    }
    if (job.name === DELETE_BATCH) {
      // biome-ignore lint/performance/noAwaitInLoops: batches run in order.
      await run(threadCleanup.deleteThreadBatch, job.args);
    }
  }
  throw new Error("the delete batches never finished");
};

describe("pin", () => {
  test("pinned chats come first, in pin order, and unpin", async () => {
    const first = await createChat("First");
    const second = await createChat("Second");
    const third = await createChat("Third");
    expect((await listed()).map((row) => row._id)).toEqual([
      third,
      second,
      first,
    ]);
    await run(chats.setPinned, { chatId: first, pinned: true });
    await run(chats.setPinned, { chatId: second, pinned: true });
    const pinnedRows = await listed();
    expect(pinnedRows.map((row) => row._id)).toEqual([first, second, third]);
    expect(pinnedRows.map((row) => row.pinned)).toEqual([true, true, false]);
    await run(chats.setPinned, { chatId: first, pinned: false });
    expect((await listed()).map((row) => row._id)).toEqual([
      second,
      third,
      first,
    ]);
  });

  test("another member can't pin your chat", async () => {
    const chatId = await createChat();
    viewer = SAM;
    expect(
      await errorText(run(chats.setPinned, { chatId, pinned: true }))
    ).toBe("Chat not found.");
  });
});

describe("archive and restore", () => {
  test("archiving hides the chat and keeps everything; restore brings it back", async () => {
    const keep = await createChat("Keep me");
    const old = await createChat("Old plan");
    const messagesBefore = rows("threadActivities").filter(
      (row) => row.threadId === old
    ).length;
    const result = await run<{ archived: number; stopped: number }>(
      chats.archive,
      { chatIds: [old] }
    );
    // A new chat is answering, so its turn stops first.
    expect(result).toEqual({ archived: 1, stopped: 1 });
    expect((await listed()).map((row) => row._id)).toEqual([keep]);
    expect((await archivedList()).map((row) => row._id)).toEqual([old]);
    expect(threadRow(old)?.archivedAt).toBeNumber();
    expect(
      rows("threadActivities").filter((row) => row.threadId === old).length
    ).toBeGreaterThanOrEqual(messagesBefore);
    const got = await run<{ archivedAt: number | null }>(chats.get, {
      chatId: old,
    });
    expect(got.archivedAt).toBeNumber();

    expect(await run(chats.restore, { chatIds: [old] })).toEqual({
      restored: 1,
    });
    expect((await listed()).map((row) => row._id).sort()).toEqual(
      [keep, old].sort()
    );
    expect(await archivedList()).toEqual([]);
  });

  test("archiving twice changes nothing; a pinned chat comes back pinned", async () => {
    const chatId = await createChat();
    await run(chats.setPinned, { chatId, pinned: true });
    await run(chats.archive, { chatIds: [chatId] });
    const at = threadRow(chatId)?.archivedAt;
    expect(await run(chats.archive, { chatIds: [chatId] })).toEqual({
      archived: 0,
      stopped: 0,
    });
    expect(threadRow(chatId)?.archivedAt).toBe(at);
    // Archived pinned chats stay out of the list...
    expect(await listed()).toEqual([]);
    expect(
      await errorText(run(chats.setPinned, { chatId, pinned: true }))
    ).toBe("Restore the chat before pinning it.");
    // ...and come back pinned.
    await run(chats.restore, { chatIds: [chatId] });
    expect((await listed())[0]?.pinned).toBe(true);
  });

  test("a message in an archived chat brings it back", async () => {
    const chatId = await createChat();
    await run(chats.archive, { chatIds: [chatId] });
    await run(chats.send, { chatId, text: "One more thing" });
    expect(threadRow(chatId)?.archivedAt).toBeUndefined();
    expect((await listed()).map((row) => row._id)).toEqual([chatId]);
  });

  test("the archived list searches titles in any case", async () => {
    const plan = await createChat("Quarterly PLAN");
    const recipes = await createChat("Recipes");
    await run(chats.archive, { chatIds: [plan, recipes] });
    expect((await archivedList("plan")).map((row) => row._id)).toEqual([plan]);
    expect(await archivedList("  ")).toHaveLength(2);
    expect(await archivedList("nothing like it")).toEqual([]);
  });

  test("bulk calls check every chat, refuse others' and cap the selection", async () => {
    const mine = await createChat("Mine");
    viewer = SAM;
    const sams = await createChat("Sam's");
    viewer = DANA;
    expect(await errorText(run(chats.archive, { chatIds: [mine, sams] }))).toBe(
      "Chat not found."
    );
    expect(await errorText(run(chats.archive, { chatIds: [] }))).toBe(
      "Pick a chat first."
    );
    // Repeats count once.
    const repeated = Array.from({ length: chats.BULK_MAX + 1 }, () => mine);
    expect(await run(chats.archive, { chatIds: repeated })).toEqual({
      archived: 1,
      stopped: 1,
    });
    const tooMany = Array.from(
      { length: chats.BULK_MAX + 1 },
      (_, index) => `threads:${index}`
    );
    expect(await errorText(run(chats.removeMany, { chatIds: tooMany }))).toBe(
      `Pick at most ${chats.BULK_MAX} chats at once.`
    );
  });
});

const OWNER_FIELDS = new Set([
  "threadId",
  "sessionId",
  "fromThreadId",
  "toThreadId",
  "artifactId",
]);

/** Tables whose rows belong to a thread, session or result (an index starts with it). */
const ownedTables = () => {
  const tables = schema.tables as unknown as Record<
    string,
    { " indexes": () => { fields: string[]; indexDescriptor: string }[] }
  >;
  const owned: { field: string; table: string }[] = [];
  for (const [table, definition] of Object.entries(tables)) {
    const first = definition[" indexes"]()
      .map((index) => index.fields[0])
      .find((field) => field !== undefined && OWNER_FIELDS.has(field));
    if (first) {
      owned.push({ field: first, table });
    }
  }
  return owned;
};

/**
 * Tables keyed by a thread or session that deleting it leaves on purpose:
 * workspace history that only mentions it.
 */
const KEPT = new Map([
  ["orchestratorReflections", "the orchestrator's learning log"],
  ["agentFileChanges", "the history of shared agent files"],
  [
    "deletedApps",
    "a deleted app's tombstone, so links to it elsewhere say it was deleted",
  ],
]);

const COVERED = [
  "agentFileChanges",
  "agentHandoffs",
  "agentLive",
  "apiTokens",
  "appDataSettings",
  "approvalHeads",
  "artifactRows",
  "artifactVersions",
  "browserSessions",
  "browserTabs",
  "artifacts",
  "ciFailures",
  "contextSummaries",
  "deletedApps",
  "inboxItems",
  "orchestratorEvents",
  "orchestratorReflections",
  "orchestratorTurnStats",
  "pendingMessageParts",
  "prFeedbackItems",
  "prWatches",
  "runSlots",
  "sessionChecks",
  "sessionItems",
  "sessionQueue",
  "sessionRunSeqs",
  "sessionTodos",
  "sessions",
  "threadActivities",
  "threadAgents",
  "threadAttachments",
  "threadLinks",
  "threadMarks",
  "threadPlans",
  "threadPresence",
  "threadRoleOverrides",
  "threadTodos",
  "threadTurns",
  "threadViewers",
  "turnWork",
  "workerReports",
];

/** More than one delete batch (threadCleanup's BATCH is 200). */
const MANY_MESSAGES = 450;
const ROWS_PER_TABLE = 3;
const SEEDED = new Set(["sessions", "artifacts", "threadTurns"]);
const PREVIEW_CAP = 100;

describe("delete", () => {
  test("every table keyed by a thread or session is in the cascade", () => {
    // A new table keyed by a thread needs a line in deleteThreadChildren
    // (threadCleanup.ts) and here, or a reason in KEPT.
    expect(
      ownedTables()
        .map(({ table }) => table)
        .sort()
    ).toEqual([...COVERED].sort());
  });

  test("deleting a chat removes every row under it, its files and its runs", async () => {
    const chatId = await createChat("Big chat");
    const other = await createChat("Other chat");
    const sessionId = await db.insert("sessions", {
      organizationId: ORG,
      threadId: chatId,
      agentKey: "fixer",
      state: "ended",
      driver: { kind: "agent" },
    });
    const artifactId = await db.insert("artifacts", {
      organizationId: ORG,
      threadId: chatId,
      title: "Sales log",
      kind: "app",
      updatedAt: 1,
    });
    const owners: Record<string, string> = {
      threadId: chatId,
      sessionId,
      fromThreadId: chatId,
      toThreadId: chatId,
      artifactId,
    };
    // Rows in every owned table (more than one batch of messages), and one
    // for another chat that must stay.
    for (const { field, table } of ownedTables()) {
      // Made above; the chat's one turn row exists already.
      if (SEEDED.has(table)) {
        continue;
      }
      const count =
        table === "threadActivities" ? MANY_MESSAGES : ROWS_PER_TABLE;
      for (let index = 0; index < count; index += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: seeding.
        await db.insert(table, {
          organizationId: ORG,
          userId: DANA,
          [field]: owners[field],
          storageId: `_storage:${table}-${index}`,
          type: "message",
          at: index,
        });
      }
      await db.insert(table, {
        organizationId: ORG,
        userId: DANA,
        [field]: field.endsWith("hreadId") ? other : `${table}:other`,
        at: 0,
      });
    }
    // Its person's desktop notifications about it (keyed by person first).
    await db.insert("desktopNotifications", {
      userId: DANA,
      threadId: chatId,
      createdAt: 1,
    });
    // A task the chat started stays, unlinked.
    const taskId = await db.insert("threads", {
      organizationId: ORG,
      kind: "task",
      title: "Fix login",
      parentChatId: chatId,
      updatedAt: 1,
    });

    const preview = await run<Record<string, number>>(chats.removalPreview, {
      chatIds: [chatId],
    });
    expect(preview).toMatchObject({
      chats: 1,
      working: 1,
      apps: 1,
      results: 0,
      files: ROWS_PER_TABLE,
      tasks: 1,
      messages: PREVIEW_CAP,
    });

    await run(chats.removeMany, { chatIds: [chatId] });
    expect(threadRow(chatId)).toBeUndefined();
    await drainDeletes();

    const leftover = ownedTables()
      .filter(({ table }) => !KEPT.has(table))
      .flatMap(({ field, table }) =>
        rows(table)
          .filter((row) => row[field] === owners[field])
          .map((row) => `${table}:${row._id}`)
      );
    expect(leftover).toEqual([]);
    expect(rows("sessions").filter((row) => row._id === sessionId)).toEqual([]);
    expect(rows("artifacts").filter((row) => row._id === artifactId)).toEqual(
      []
    );
    expect(
      rows("desktopNotifications").filter((row) => row.threadId === chatId)
    ).toEqual([]);
    expect(
      rows("threadTurns").filter((row) => row.threadId === chatId)
    ).toEqual([]);
    // The attached files are gone from storage too.
    expect(
      deletedFiles.filter((id) => id.startsWith("_storage:threadAttachments"))
    ).toHaveLength(ROWS_PER_TABLE);
    // The other chat kept its rows; the task lost only its link.
    expect(threadRow(other)).toBeDefined();
    expect(
      rows("threadActivities").filter((row) => row.threadId === other).length
    ).toBeGreaterThan(1);
    expect(threadRow(taskId)?.parentChatId).toBeUndefined();
    expect((await listed()).map((row) => row._id)).toEqual([other]);
  });

  test("deleting stops Handoff's turn and refuses another member", async () => {
    const chatId = await createChat();
    viewer = SAM;
    expect(await errorText(run(chats.removeMany, { chatIds: [chatId] }))).toBe(
      "Chat not found."
    );
    viewer = DANA;
    expect(
      (
        await run<{ working: number }>(chats.removalPreview, {
          chatIds: [chatId],
        })
      ).working
    ).toBe(1);
    await run(chats.remove, { chatId });
    expect(threadRow(chatId)).toBeUndefined();
    const job = scheduled.find((row) => row.name === DELETE_BATCH);
    expect(job?.args).toEqual({ threadId: chatId, ownerUserId: DANA });
  });

  test("the preview skips chats that aren't yours", async () => {
    const chatId = await createChat();
    viewer = SAM;
    expect(
      await run(chats.removalPreview, { chatIds: [chatId] })
    ).toMatchObject({ chats: 0 });
  });
});
