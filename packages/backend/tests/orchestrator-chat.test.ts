import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// The Home chat (orchestratorChat.ts, orchestratorTasks.ts): the lead's chat
// prompt and toolset, create_task (a task thread linked to the chat, Never
// ask, its lead woken), and the task reporting back into the chat when it
// ends or needs the person, without waking the chat (no ping-pong).

const ORG = "org_1";
const DANA = "user_dana";

const active = () => ({
  userId: DANA,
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
const orchestratorTasks = await import("../convex/orchestratorTasks");
const orchestratorWake = await import("../convex/orchestratorWake");
const threadAttention = await import("../convex/threadAttention");
const { CHAT_DROPPED_TOOLS, chatToolset } = await import(
  "../convex/orchestratorAgent"
);
const { CHAT_INSTRUCTIONS, DESKTOP_CHAT_GUIDANCE } = await import(
  "../convex/orchestratorPrompt"
);
const { checkChatMessage, taskUpdateText, CHAT_MESSAGE_MAX } = await import(
  "../convex/orchestratorChat"
);
const { effectivePermissionMode } = await import("../convex/threadPermissions");
const { toolNamesFor } = await import("../convex/orchestratorTools");
const { buildInspectTools } = await import(
  "../convex/orchestratorInspectTools"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  orchestratorTasks,
  orchestratorWake,
  threadAttention,
};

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
];

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

const handlerOf = (name: string): Handler => {
  const [module = "", fn = ""] = name.split(":");
  const registered = MODULES[module]?.[fn] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

const callRef = (ref: unknown, args: unknown) => {
  const keys = Object.keys((args ?? {}) as object);
  if (
    (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
    undefined
  ) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  if (keys.length === 1 && keys[0] === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  return handlerOf(getFunctionName(ref as never))(ctx, args);
};

const makeCtx = (fakeDb: FakeDb) => {
  Object.assign(fakeDb, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  return {
    db: fakeDb,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
      runAt: (_at: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
    },
  };
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];
const threadRow = (id: string) => {
  const row = rows("threads").find((thread) => thread._id === id);
  if (!row) {
    throw new Error(`missing thread ${id}`);
  }
  return row;
};
const messagesOf = (threadId: string) =>
  rows("threadActivities").filter(
    (row) => row.threadId === threadId && row.type === "message"
  );
const eventsOf = (threadId: string) =>
  rows("orchestratorEvents").filter((row) => row.threadId === threadId);

/** A Home chat: a thread of kind "chat" (chats.ts makes them for real). */
const openChat = async () => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Chat",
    brief: "Hi!",
  });
  db.patch("threads", threadId, { kind: "chat" });
  return threadId;
};

const startTask = (chatId: string) =>
  run<{ link: string; path: string; ref: string; threadId: string }>(
    orchestratorTasks.createTaskFromChat,
    {
      chatId,
      title: "Fix the login loop",
      brief: 'Dana asked: "the login page redirects forever". Fix it.',
    }
  );

beforeEach(() => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
});

describe("chat prompt and tools", () => {
  const SNAKE_WORD = /\b[a-z]+(?:_[a-z]+)+\b/gu;
  const chatTools = new Set<string>([
    ...toolNamesFor(false),
    ...Object.keys(buildInspectTools({} as never, {} as never)),
    "create_task",
    "add_folder",
    "find_folder",
    "update_thread",
    "switch_chat_to",
  ]);

  test("every tool the chat prompt names exists and isn't dropped in a chat", () => {
    for (const text of [CHAT_INSTRUCTIONS, DESKTOP_CHAT_GUIDANCE]) {
      for (const word of text.match(SNAKE_WORD) ?? []) {
        expect([
          word,
          chatTools.has(word) && !CHAT_DROPPED_TOOLS.has(word),
        ]).toEqual([word, true]);
      }
    }
  });

  test("no task ceremony, real work goes through create_task", () => {
    expect(CHAT_INSTRUCTIONS).toContain("create_task");
    expect(CHAT_INSTRUCTIONS).not.toContain("set_status");
    expect(CHAT_INSTRUCTIONS).not.toContain("request_human");
    expect(DESKTOP_CHAT_GUIDANCE).toContain("There is no GitHub here");
    expect(DESKTOP_CHAT_GUIDANCE).toContain(
      "Never ask the person for a folder"
    );
  });

  test("the chat toolset drops status, approvals and PR work", () => {
    const tools = Object.fromEntries(
      [
        "post_message",
        "delegate",
        "set_status",
        "request_approval",
        "merge_local_branch",
        "create_task",
      ].map((name) => [name, {}])
    );
    expect(Object.keys(chatToolset(tools as never)).sort()).toEqual([
      "create_task",
      "delegate",
      "post_message",
    ]);
  });

  test("a chat reply may be long markdown; a task line stays short", () => {
    const answer = `## Steps\n- one\n- two\n\n\`\`\`ts\nconst a = 1;\n\`\`\`\n${"x".repeat(1000)}`;
    expect(checkChatMessage(answer)).toBe(answer.trim());
    expect(() => checkChatMessage(" ")).toThrow();
    expect(() => checkChatMessage("y".repeat(CHAT_MESSAGE_MAX + 1))).toThrow();
  });

  test("chats default to Never ask; tasks keep the lead's default", () => {
    expect(effectivePermissionMode({ kind: "chat" }, null)).toBe(
      "bypassPermissions"
    );
    expect(effectivePermissionMode({}, null)).toBe("acceptEdits");
    expect(
      effectivePermissionMode({ kind: "chat", permissionMode: "plan" }, null)
    ).toBe("plan");
  });

  test("the back-report line links the task", () => {
    expect(
      taskUpdateText({ number: 12, title: "Fix login" }, "done", "Merged.")
    ).toBe('[HND-12](/threads/hnd-12) "Fix login" is done: Merged.');
    expect(taskUpdateText({ number: 3, title: "X" }, "needs-person")).toBe(
      '[HND-3](/threads/hnd-3) "X" needs your input.'
    );
  });
});

describe("create_task", () => {
  test("creates a linked task in Never ask mode and wakes its lead", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const task = threadRow(created.threadId);
    expect(created.ref).toBe(`HND-${task.number}`);
    expect(created.path).toBe(`/threads/hnd-${task.number}`);
    expect(created.link).toBe(`[${created.ref}](${created.path})`);
    // Unset kind = a task (threadModel.ts).
    expect(task.kind ?? "task").toBe("task");
    expect(task.parentChatId).toBe(chatId);
    expect(task.permissionMode).toBe("bypassPermissions");
    expect(task.createdBy).toBe(DANA);
    const [brief] = messagesOf(created.threadId);
    expect(brief?.body).toContain("redirects forever");
    // Attributed to the orchestrator that wrote it, not to Dana.
    expect(brief?.authorKey).not.toBe(`user:${DANA}`);
    expect(
      eventsOf(created.threadId).some((row) => row.kind === "thread-created")
    ).toBe(true);
  });

  test("is refused outside a chat", async () => {
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "A task",
      brief: "Do it.",
    });
    await expect(startTask(threadId)).rejects.toThrow();
  });
});

describe("back-reporting", () => {
  test("a task's end posts one line in its chat and wakes nobody", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const before = messagesOf(chatId).length;
    const chatEvents = eventsOf(chatId).length;
    await run(threadOps.postMessage, {
      threadId: created.threadId,
      text: "Fixed the redirect and merged it.",
    });
    await run(threadOps.setStatus, {
      threadId: created.threadId,
      status: "done",
    });
    const after = messagesOf(chatId);
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)?.body).toBe(
      `${created.link} "Fix the login loop" is done: Fixed the redirect and merged it.`
    );
    // No wake for the chat's orchestrator: no ping-pong.
    expect(eventsOf(chatId).length).toBe(chatEvents);
    // Done again is a no-op: no second line.
    await run(threadOps.setStatus, {
      threadId: created.threadId,
      status: "done",
    });
    expect(messagesOf(chatId).length).toBe(before + 1);
  });

  test("a task's question goes to its chat", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    await run(threadAttention.requestHuman, {
      threadId: created.threadId,
      question: "Which login page, the admin one or the customer one?",
    });
    expect(messagesOf(chatId).at(-1)?.body).toContain("needs your input");
  });

  test("a plain task reports nowhere", async () => {
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "A task",
      brief: "Do it.",
    });
    const total = rows("threadActivities").length;
    await run(threadOps.setStatus, { threadId, status: "failed" });
    const added = rows("threadActivities")
      .slice(total)
      .filter((row) => row.type === "message");
    expect(added).toEqual([]);
  });
});
