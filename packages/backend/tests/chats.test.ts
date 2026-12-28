import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Home chats (chats.ts): a chat is a `kind: "chat"` thread. It wakes the
// lead like a task thread, takes no HND number, starts in "Work, ask before big steps", is
// private to its creator and stays out of every task list and count.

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
const chatTitles = await import("../convex/chatTitles");
const threads = await import("../convex/threads");
const threadCleanup = await import("../convex/threadCleanup");
const nav = await import("../convex/nav");
const navRecent = await import("../convex/navRecent");
const { searchThreads } = await import("../convex/threadSearch");
const { parseThreadKey } = await import("../convex/threadModel");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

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
  rows("threads").find((row) => row._id === id) as Row;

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
    },
  };
  scheduled = [];
  viewer = DANA;
  spentLimits = new Set();
});

describe("chats", () => {
  test("create opens a chat, posts the message and wakes the lead", async () => {
    const chatId = await createChat();
    const chat = threadRow(chatId);
    expect(chat).toMatchObject({
      kind: "chat",
      number: 0,
      title: "What's the plan for today?",
      // New chats start safe: work, and ask before big steps.
      permissionMode: "acceptEdits",
      createdBy: DANA,
    });
    expect(chat.repositoryId).toBeUndefined();
    const messages = rows("threadActivities").filter(
      (row) => row.type === "message"
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]?.body).toBe("What's the plan for today?");
    expect(
      scheduled.filter((job) => job.name === "orchestratorRuntime:turn")
    ).toHaveLength(1);
    const events = rows("orchestratorEvents");
    expect(events.at(-1)).toMatchObject({ kind: "thread-created" });
    // A chat consumes no task number.
    const task = await run<{ key: string }>(threads.create, {
      title: "Fix login",
      brief: "",
      repositoryId: null,
    });
    expect(task.key).toBe("HND-1");
  });

  test("a started chat can get a folder, and drop it again", async () => {
    const chatId = await createChat();
    const folder = await db.insert("repositories", {
      organizationId: ORG,
      fullName: "local/cvs",
      name: "cvs",
    });
    await run(chats.setRepository, { chatId, repositoryId: folder });
    expect(threadRow(chatId).repositoryId).toBe(folder);
    await run(chats.setRepository, { chatId, repositoryId: null });
    expect(threadRow(chatId).repositoryId).toBeUndefined();
    const elsewhere = await db.insert("repositories", {
      organizationId: "org_other",
      fullName: "local/secret",
      name: "secret",
    });
    expect(
      await errorText(
        run(chats.setRepository, { chatId, repositoryId: elsewhere })
      )
    ).toBe("Repository not found.");
    // Only the person whose chat it is.
    await run(chats.setRepository, { chatId, repositoryId: folder });
    viewer = SAM;
    expect(
      await errorText(run(chats.setRepository, { chatId, repositoryId: null }))
    ).toBe("Chat not found.");
    expect(threadRow(chatId).repositoryId).toBe(folder);
  });

  test("long first messages make a short title", async () => {
    const chatId = await createChat(
      "Can you look into why the checkout page is so slow on mobile devices since last week's deploy?"
    );
    const title = threadRow(chatId).title as string;
    expect(title.length).toBeLessThanOrEqual(61);
    expect(title.endsWith("…")).toBe(true);
    expect(await errorText(run(chats.create, { text: "   " }))).toBe(
      "Write a message first."
    );
  });

  test("the hourly new-thread limit holds on the web, never on the desktop app", async () => {
    spentLimits = new Set(["threadCreate"]);
    expect(await errorText(createChat())).toStartWith("Too many changes.");
    const before = process.env.HANDOFF_DESKTOP;
    process.env.HANDOFF_DESKTOP = "1";
    try {
      const chatId = await createChat();
      expect(threadRow(chatId).kind).toBe("chat");
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_DESKTOP;
      } else {
        process.env.HANDOFF_DESKTOP = before;
      }
    }
  });

  test("messages are throttled per person on the web, never on the desktop app", async () => {
    const chatId = await createChat();
    spentLimits = new Set(["threadWrite"]);
    expect(
      await errorText(run(chats.send, { chatId, text: "One more thing" }))
    ).toStartWith("Too many changes.");
    const before = process.env.HANDOFF_DESKTOP;
    process.env.HANDOFF_DESKTOP = "1";
    try {
      // A company's chats and agents write at once: no shared bucket row.
      await run(chats.send, { chatId, text: "One more thing" });
      await run(chats.send, { chatId, text: "And another" });
      const bodies = rows("threadActivities")
        .filter((row) => row.type === "message")
        .map((row) => row.body);
      expect(bodies).toContain("And another");
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_DESKTOP;
      } else {
        process.env.HANDOFF_DESKTOP = before;
      }
    }
  });

  test("send posts a message and wakes the lead again", async () => {
    const chatId = await createChat();
    const before = rows("orchestratorEvents").length;
    await run(chats.send, { chatId, text: "And tomorrow?" });
    const messages = rows("threadActivities").filter(
      (row) => row.type === "message"
    );
    expect(messages.map((row) => row.body)).toEqual([
      "What's the plan for today?",
      "And tomorrow?",
    ]);
    expect(rows("orchestratorEvents").length).toBe(before + 1);
    expect(rows("orchestratorEvents").at(-1)).toMatchObject({
      kind: "human-message",
    });
  });

  test("a burst of messages is stored once each, in order, even when a call is retried", async () => {
    const chatId = await createChat("spam 0");
    await run(chats.sendMany, {
      chatId,
      messages: [
        { clientId: "c1", text: "spam 1" },
        { clientId: "c2", text: "spam 2" },
      ],
    });
    // The connection dropped after the backend took c2: the retry carries
    // it again, with the ones typed meanwhile.
    await run(chats.sendMany, {
      chatId,
      messages: [
        { clientId: "c2", text: "spam 2" },
        { clientId: "c3", text: "spam 3" },
      ],
    });
    await run(chats.send, { chatId, text: "spam 3", clientId: "c3" });
    const bodies = rows("threadActivities")
      .filter((row) => row.type === "message")
      .map((row) => row.body);
    expect(bodies).toEqual(["spam 0", "spam 1", "spam 2", "spam 3"]);
    expect(await errorText(run(chats.sendMany, { chatId, messages: [] }))).toBe(
      "Write a message first."
    );
  });

  test("a long paste fits in a chat (up to 32k), not in a task", async () => {
    const paste = "log line\n".repeat(2500).trim();
    expect(paste.length).toBeGreaterThan(20_000);
    const chatId = await createChat(paste);
    await run(chats.send, { chatId, text: paste });
    const bodies = rows("threadActivities")
      .filter((row) => row.type === "message")
      .map((row) => (row.body as string).length);
    expect(bodies).toEqual([paste.length, paste.length]);
    expect(
      await errorText(run(chats.send, { chatId, text: "x".repeat(32_001) }))
    ).toBe("Message is too long (max 32000).");
    expect(
      await errorText(
        run(threads.create, { title: "Big", brief: paste, repositoryId: null })
      )
    ).toBe("Brief is too long (max 8000).");
  });

  test("list and get show only the viewer's chats, newest first", async () => {
    const first = await createChat("First chat");
    const second = await createChat("Second chat");
    await db.patch("threads", first, { updatedAt: Date.now() + 1000 });
    viewer = SAM;
    await createChat("Sam's chat");
    expect(await run(chats.list)).toHaveLength(1);
    expect(await run(chats.get, { chatId: first })).toBeNull();
    expect(
      await errorText(run(chats.send, { chatId: first, text: "hi" }))
    ).toBe("Chat not found.");
    viewer = DANA;
    const list = await run<{ _id: string; preview: string | null }[]>(
      chats.list
    );
    expect(list.map((row) => row._id)).toEqual([first, second]);
    expect(list[0]?.preview).toBe("First chat");
    // A task thread isn't a chat.
    const task = await run<{ threadId: string }>(threads.create, {
      title: "Fix login",
      brief: "",
      repositoryId: null,
    });
    expect(await run(chats.get, { chatId: task.threadId })).toBeNull();
    expect(
      await errorText(run(chats.send, { chatId: task.threadId, text: "x" }))
    ).toBe("Chat not found.");
  });

  test("get lists the tasks started from the chat", async () => {
    const chatId = await createChat();
    const { createManualThread } = threads;
    await createManualThread(
      ctx as never,
      { organizationId: ORG, userId: DANA },
      {
        title: "Fix login",
        brief: "",
        repositoryId: null,
        parentChatId: chatId as never,
      }
    );
    const got = await run<{ tasks: { key: string; title: string }[] }>(
      chats.get,
      { chatId }
    );
    expect(got.tasks).toEqual([
      expect.objectContaining({ key: "HND-1", title: "Fix login" }),
    ]);
  });

  test("rename and remove", async () => {
    const chatId = await createChat();
    await run(chats.rename, { chatId, title: "  Daily plan " });
    expect(threadRow(chatId).title).toBe("Daily plan");
    expect(await errorText(run(chats.rename, { chatId, title: " " }))).toBe(
      "Give the chat a title."
    );
    viewer = SAM;
    expect(await errorText(run(chats.remove, { chatId }))).toBe(
      "Chat not found."
    );
    viewer = DANA;
    await run(chats.remove, { chatId });
    expect(threadRow(chatId)).toBeUndefined();
    const job = scheduled.findLast(
      (row) => row.name === "threadCleanup:deleteThreadBatch"
    );
    expect(job).toBeDefined();
    // The batch deletes its rows until none are left.
    for (let i = 0; i < 5; i += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: batches run in order.
      await run(threadCleanup.deleteThreadBatch, { threadId: chatId });
    }
    expect(
      rows("threadActivities").filter((row) => row.threadId === chatId)
    ).toHaveLength(0);
    expect(await run(chats.list)).toHaveLength(0);
  });

  test("chats stay out of task lists, counts and search", async () => {
    await createChat("Checkout question");
    const task = await run<{ threadId: string }>(threads.create, {
      title: "Checkout fails",
      brief: "",
      repositoryId: null,
    });
    const listed = await run<{ _id: string }[]>(threads.list, {});
    expect(listed.map((row) => row._id)).toEqual([task.threadId]);
    const todo = await run<{ _id: string }[]>(threads.list, {
      status: "todo",
    });
    expect(todo.map((row) => row._id)).toEqual([task.threadId]);
    const counts = await run<{ myOpenThreads: number }>(nav.counts);
    expect(counts.myOpenThreads).toBe(1);
    const hits = await searchThreads(ctx as never, {
      organizationId: ORG,
      query: "checkout",
    });
    expect(hits.map((row) => row._id)).toEqual([task.threadId]);
    const found = await navRecent.findThreadsByTitle(
      ctx as never,
      ORG,
      "checkout"
    );
    expect(found.map((row) => row.key)).toEqual(["HND-1"]);
    expect(rows("inboxItems")).toHaveLength(0);
    expect(parseThreadKey("HND-0")).toBeNull();
  });

  test("a mention in a chat reaches nobody's inbox", async () => {
    const chatId = await createChat();
    await run(chats.send, { chatId, text: "@sam have a look" });
    expect(rows("inboxItems")).toHaveLength(0);
  });
  test("the composer picks the mode and model; setModel pins and unpins", async () => {
    const defaults = await run<{ permissionMode: string }>(
      chats.composerDefaults
    );
    expect(defaults.permissionMode).toBe("acceptEdits");
    const { chatId } = await run<{ chatId: string }>(chats.create, {
      text: "Plan only please",
      permissionMode: "plan",
      modelId: "anthropic/claude-opus-5.5",
    });
    interface Got {
      modelId: string | null;
      modelPinned: boolean;
      permissionMode: string;
    }
    let got = await run<Got>(chats.get, { chatId });
    expect(got).toMatchObject({
      permissionMode: "plan",
      modelId: "anthropic/claude-opus-5.5",
      modelPinned: true,
    });
    expect(
      await errorText(run(chats.create, { text: "x", modelId: "not-a-model" }))
    ).toContain("Unknown orchestrator model");
    await run(chats.setModel, {
      chatId,
      modelId: "anthropic/claude-haiku-5.5",
    });
    got = await run<Got>(chats.get, { chatId });
    expect(got).toMatchObject({
      modelId: "anthropic/claude-haiku-5.5",
      modelPinned: true,
    });
    await run(chats.setModel, { chatId, modelId: null });
    got = await run<Got>(chats.get, { chatId });
    expect(got.modelPinned).toBe(false);
    expect(got.modelId).not.toBe("anthropic/claude-haiku-5.5");
    viewer = SAM;
    expect(
      await errorText(run(chats.setModel, { chatId, modelId: null }))
    ).toBe("Chat not found.");
  });
});

describe("chat titles", () => {
  const realFetch = globalThis.fetch;
  const savedGateway = process.env.LLM_GATEWAY_URL;
  let requests: { model: string; system: string; user: string }[];

  /** The gateway answers `answer` (or fails with `status`). */
  const gateway = (answer: string, status = 200) => {
    process.env.LLM_GATEWAY_URL = "http://127.0.0.1:14337/llm/v1";
    globalThis.fetch = ((_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        messages: { content: string }[];
        model: string;
      };
      requests.push({
        model: body.model,
        system: body.messages[0]?.content ?? "",
        user: body.messages[1]?.content ?? "",
      });
      return Promise.resolve(
        status === 200
          ? Response.json({
              choices: [{ message: { role: "assistant", content: answer } }],
            })
          : new Response("no login", { status })
      );
    }) as unknown as typeof fetch;
  };

  /** Runs the scheduled title job, its mutation against the fake db. */
  const runTitleJob = async (chatId: string) => {
    const job = scheduled.findLast((row) => row.name === "chatTitles:generate");
    expect(job?.args.chatId).toBe(chatId);
    const actionCtx = {
      runMutation: (_ref: unknown, args: unknown) =>
        run(chatTitles.apply, args),
    };
    await (chatTitles.generate as unknown as { _handler: Handler })._handler(
      actionCtx,
      job?.args
    );
  };

  beforeEach(() => {
    requests = [];
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env.LLM_GATEWAY_URL = savedGateway ?? "";
  });

  test("the fast model names a new chat", async () => {
    gateway('"Planning today\'s work."');
    const chatId = await createChat("What's the plan for today?");
    // The first message stands in until the model answers.
    expect(threadRow(chatId).title).toBe("What's the plan for today?");
    await runTitleJob(chatId);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.system).toBe(chatTitles.TITLE_SYSTEM_PROMPT);
    expect(requests[0]?.user).toBe("What's the plan for today?");
    expect(threadRow(chatId)).toMatchObject({
      title: "Planning today's work",
      titleSource: "ai",
    });
  });

  test("a chat the person renamed keeps their title", async () => {
    gateway("Planning the day");
    const chatId = await createChat();
    await run(chats.rename, { chatId, title: "My day" });
    await runTitleJob(chatId);
    expect(threadRow(chatId)).toMatchObject({
      title: "My day",
      titleSource: "user",
    });
  });

  test("a failed or unusable answer keeps the first message", async () => {
    gateway("", 401);
    const chatId = await createChat("What's the plan for today?");
    await runTitleJob(chatId);
    expect(threadRow(chatId).title).toBe("What's the plan for today?");
    expect(threadRow(chatId).titleSource).toBeUndefined();
    gateway(
      "Here is a title that is far too long to be a chat title at all, sorry"
    );
    await runTitleJob(chatId);
    expect(threadRow(chatId).title).toBe("What's the plan for today?");
  });

  test("the title model follows the lead's login", () => {
    expect(chatTitles.titleModelFor("anthropic/claude-opus-5-6", true)).toBe(
      "anthropic/claude-haiku-5-5"
    );
    expect(chatTitles.titleModelFor("openai-codex/gpt-6.2-sol", true)).toBe(
      "openai-codex/gpt-6-luna"
    );
    expect(
      chatTitles.titleModelFor("google-antigravity/gemini-4-neon", true)
    ).toBe("google-antigravity/gemini-helium");
    expect(
      chatTitles.titleModelFor("google-gemini-cli/gemini-3.1-pro-preview", true)
    ).toBe("google-gemini-cli/gemini-3.8-flash");
    expect(chatTitles.titleModelFor(undefined, true)).toBe(
      "anthropic/claude-haiku-5-5"
    );
    expect(chatTitles.titleModelFor("z-ai/glm-5.3", false)).toBe(
      "z-ai/glm-5.3-flash"
    );
    expect(chatTitles.cleanTitle("Title: Fix the login bug!")).toBe(
      "Fix the login bug"
    );
  });
});
