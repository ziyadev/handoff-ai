import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { buildArtifactTools } from "../convex/artifactTools";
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
const { buildTaskTools, CHAT_MESSAGE_WAKE } = await import(
  "../convex/orchestratorTasks"
);
const { checkChatMessage, CHAT_MESSAGE_MAX } = await import(
  "../convex/orchestratorChat"
);
const { effectivePermissionMode } = await import("../convex/threadPermissions");
const { newTurnState, runTool, toolNamesFor } = await import(
  "../convex/orchestratorTools"
);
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
    ...Object.keys(buildArtifactTools({} as never, { turn: {} } as never)),
    "create_task",
    "message_task",
    "stop_task",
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
    // Several facts or a decision: a form, not a numbered list in text.
    expect(CHAT_INSTRUCTIONS).toContain("request_human questions");
    expect(CHAT_DROPPED_TOOLS.has("request_human")).toBe(false);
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

  test("post_message in a chat takes the whole answer, as a reply does", async () => {
    const chatId = await openChat();
    const answer = `## What the log says\n- Most requests were fast.\n- None failed.\n\n${"The slowest were the order lookups. ".repeat(40)}`;
    const post = (threadId: string, chat: boolean, text: string) =>
      runTool(
        "post_message",
        ctx as never,
        {
          threadId,
          turn: newTurnState(),
          describeState: () => Promise.resolve(""),
          ...(chat ? { chat: true } : {}),
        } as never,
        { text } as never
      );
    expect(await post(chatId, true, answer)).toMatchObject({
      ok: true,
      posted: true,
    });
    const posted = rows("threadActivities").findLast(
      (row) => row.threadId === chatId && row.type === "message"
    );
    expect(String(posted?.body)).toContain("## What the log says");
    expect(String(posted?.body).length).toBeGreaterThan(1000);
    // A task's line stays short.
    const { threadId: taskId } = await run<{ threadId: string }>(
      threads.create,
      { title: "Task", brief: "Do it." }
    );
    const refused = await post(taskId, false, answer);
    expect(refused).toMatchObject({ ok: false });
    expect(String((refused as { error: string }).error)).toContain(
      "the limit is 280"
    );
  });

  test("chats default to asking before big steps; tasks keep the lead's default", () => {
    expect(effectivePermissionMode({ kind: "chat" }, null)).toBe("acceptEdits");
    expect(effectivePermissionMode({}, null)).toBe("acceptEdits");
    expect(
      effectivePermissionMode({ kind: "chat", permissionMode: "plan" }, null)
    ).toBe("plan");
  });

  test("the chat prompt keeps replies short, plain and in documents", () => {
    expect(CHAT_INSTRUCTIONS).toContain("Keep replies to about 5 short lines");
    expect(CHAT_INSTRUCTIONS).toContain("it is a document");
    expect(CHAT_INSTRUCTIONS).toContain("ask everything you need at once");
    expect(CHAT_INSTRUCTIONS).toContain(
      "Never re-ask what they already told you"
    );
    // Setup problems are a field on request_human now, not a prompt rule.
    expect(CHAT_INSTRUCTIONS).not.toContain("Setup problems");
    expect(CHAT_INSTRUCTIONS).toContain("Where things stand");
  });
});

describe("create_task", () => {
  test("creates a linked task in the chat's mode and wakes its lead", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const task = threadRow(created.threadId);
    expect(created.ref).toBe(`HND-${task.number}`);
    expect(created.path).toBe(`/threads/hnd-${task.number}`);
    expect(created.link).toBe(`[${created.ref}](${created.path})`);
    // Unset kind = a task (threadModel.ts).
    expect(task.kind ?? "task").toBe("task");
    expect(task.parentChatId).toBe(chatId);
    expect(task.permissionMode).toBe("acceptEdits");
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

describe("grounding rules", () => {
  test("no claims without a tool, no invented resources, small talk stays small", () => {
    expect(CHAT_INSTRUCTIONS).toContain(
      "Never claim an action you didn't take with a tool"
    );
    expect(CHAT_INSTRUCTIONS).toContain(
      "Never invent agents, roles, orchestrators, tasks"
    );
    expect(CHAT_INSTRUCTIONS).toContain(
      'check "Your team" in your profile: it is the complete, current list'
    );
    expect(CHAT_INSTRUCTIONS).toContain("[new: added after this chat started]");
    expect(CHAT_INSTRUCTIONS).toContain(
      "Thanks, a greeting or other small talk: reply in a sentence, with no tool calls"
    );
    // A running task is changed with the real tool, not by telling the
    // person to go there.
    expect(CHAT_INSTRUCTIONS).toContain("call message_task with its ref");
  });
});

describe("message_task", () => {
  const sendTo = (chatId: string, task: string, message: string) =>
    run<{ link: string; ref: string }>(orchestratorTasks.messageTaskFromChat, {
      chatId,
      task,
      message,
    });

  test("posts in the task as its lead and wakes the lead", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const before = eventsOf(created.threadId).length;
    const sent = await sendTo(
      chatId,
      created.ref.toLowerCase(),
      'Dana adds: "only the customer login page".'
    );
    expect(sent).toEqual({ ref: created.ref, link: created.link });
    const last = messagesOf(created.threadId).at(-1);
    expect(last?.body).toBe('Dana adds: "only the customer login page".');
    expect(last?.authorKey).not.toBe(`user:${DANA}`);
    const wakes = eventsOf(created.threadId).slice(before);
    expect(wakes.map((row) => row.kind)).toEqual([CHAT_MESSAGE_WAKE]);
    expect(String(wakes[0]?.text)).toContain("only the customer login page");
    // The chat itself isn't woken (no ping-pong).
    expect(eventsOf(chatId).some((row) => row.kind === CHAT_MESSAGE_WAKE)).toBe(
      false
    );
  });

  test("reaches only this chat's open tasks", async () => {
    const chatId = await openChat();
    const otherChat = await openChat();
    const created = await startTask(chatId);
    await expect(sendTo(otherChat, created.ref, "hi")).rejects.toThrow(
      "No task"
    );
    await expect(sendTo(chatId, "HND-999", "hi")).rejects.toThrow("No task");
    await expect(sendTo(chatId, "video studio", "hi")).rejects.toThrow(
      "No task"
    );
    await run(threadOps.setStatus, {
      threadId: created.threadId,
      status: "done",
    });
    await expect(sendTo(chatId, created.ref, "one more thing")).rejects.toThrow(
      "is closed"
    );
  });

  test("the tool is a chat lead's only, and records what it did", async () => {
    expect(
      Object.keys(
        buildTaskTools({} as never, { agentKey: "qa" } as never, true)
      )
    ).toEqual([]);
    expect(
      Object.keys(buildTaskTools({} as never, {} as never, false))
    ).toEqual([]);
    const chatId = await openChat();
    const created = await startTask(chatId);
    const turn = { toolCalls: [] as string[], actions: [] as string[] };
    const tools = buildTaskTools(
      ctx as never,
      {
        threadId: chatId,
        turn,
        report: () => undefined,
      } as never,
      true
    );
    expect(Object.keys(tools).sort()).toEqual([
      "create_task",
      "message_task",
      "stop_task",
    ]);
    const { execute } = tools.message_task as unknown as {
      execute: (input: unknown) => Promise<Record<string, unknown>>;
    };
    const ok = await execute({
      task: created.ref,
      message: "Use the blue theme.",
    });
    expect(ok.ok).toBe(true);
    expect(turn.toolCalls).toEqual(["message_task"]);
    expect(turn.actions).toEqual([`Messaged ${created.link}.`]);
    // A refusal is a tool result the model reads, not a thrown error, and
    // records no action.
    const refused = await execute({ task: "HND-404", message: "x" });
    expect(refused.ok).toBe(false);
    expect(turn.actions).toHaveLength(1);
  });
});

describe("stop_task", () => {
  const stop = (chatId: string, task: string) =>
    run<{ link: string; ref: string; stoppedWorkers: number }>(
      orchestratorTasks.stopTaskFromChat,
      { chatId, task }
    );

  test("cancels the chat's own task and drops its queued turn", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const stopped = await stop(chatId, created.ref.toLowerCase());
    expect(stopped).toEqual({
      ref: created.ref,
      link: created.link,
      stoppedWorkers: 0,
    });
    expect(threadRow(created.threadId).status).toBe("cancelled");
    // Stopping twice says it's closed; another chat's task is refused.
    await expect(stop(chatId, created.ref)).rejects.toThrow("nothing to stop");
    const otherChat = await openChat();
    const other = await startTask(otherChat);
    await expect(stop(chatId, other.ref)).rejects.toThrow("No task");
    expect(threadRow(other.threadId).status).not.toBe("cancelled");
  });

  test("the chat prompt says what stop and cancel mean", () => {
    expect(CHAT_INSTRUCTIONS).toContain("call stop_task");
  });
});

describe("chat prompt: everyday people", () => {
  test("no false 'full autonomy' promise; the mode decides", () => {
    expect(CHAT_INSTRUCTIONS).not.toContain("full autonomy");
    expect(CHAT_INSTRUCTIONS).toContain("What agents may do");
  });

  test("their language, secrets, impossible asks and irreversible steps", () => {
    expect(CHAT_INSTRUCTIONS).toContain("language the person writes in");
    expect(CHAT_INSTRUCTIONS).toContain("never repeat it");
    expect(CHAT_INSTRUCTIONS).toContain("Something nobody here can do");
    expect(CHAT_INSTRUCTIONS).toContain("anything that can't be undone");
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
    // The card's plain line, never the lead's own words or a report.
    expect(after.at(-1)?.body).toBe(
      `${created.link} Fix the login loop is finished.`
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
    expect(messagesOf(chatId).at(-1)?.body).toBe(
      `${created.link} Fix the login loop has a question for you.`
    );
  });

  test("a setup question the lead marks as a tool never reaches the person", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const before = messagesOf(chatId).length;
    const result = await run<{ ok: boolean; error?: string }>(
      threadAttention.requestHuman,
      {
        threadId: created.threadId,
        question:
          "A free tool it needs, Bun, is missing on your computer. Should I have a worker install it?",
        says: {
          forPerson: "A free tool is missing.",
          kind: "setup-problem",
          ready: false,
          service: "Bun",
          account: "tool",
        },
      }
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("setup problem");
    expect(messagesOf(chatId).length).toBe(before);
  });

  test("a question about a quota is asked: words never make it a setup problem", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const question = "Your event quota is 50 guests, should I cap it?";
    const result = await run<{ ok: boolean }>(threadAttention.requestHuman, {
      threadId: created.threadId,
      question,
      says: { forPerson: question, kind: "question", ready: false },
    });
    expect(result.ok).toBe(true);
    expect(messagesOf(chatId).at(-1)?.body).toBe(
      `${created.link} Fix the login loop has a question for you.`
    );
    const ask = messagesOf(created.threadId).at(-1);
    expect(ask?.says).toMatchObject({ kind: "question", forPerson: question });
  });

  test("another service's account is asked for in a form", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const shopify = {
      forPerson: "Your Shopify login expired.",
      kind: "setup-problem",
      ready: false,
      service: "Shopify",
      account: "third-party",
    } as const;
    const bare = await run<{ ok: boolean; error?: string }>(
      threadAttention.requestHuman,
      {
        threadId: created.threadId,
        question: "Your Shopify credentials expired.",
        says: shopify,
      }
    );
    expect(bare.ok).toBe(false);
    expect(bare.error).toContain("in a form");
    const form = await run<{ ok: boolean }>(threadAttention.requestHuman, {
      threadId: created.threadId,
      question: "Your Shopify credentials expired.",
      says: shopify,
      questions: [
        {
          header: "Store",
          question: "Your Shopify store address?",
          type: "text",
        },
        {
          header: "Key",
          question: "A new Shopify access key?",
          type: "text",
        },
      ],
    });
    expect(form.ok).toBe(true);
  });

  test("done is refused while a worker hands over steps instead of the result, until it reports ready", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const update = (at: number, says: Record<string, unknown>) =>
      db.insert("threadActivities", {
        threadId: created.threadId,
        organizationId: ORG,
        at,
        type: "update",
        authorKey: "builder",
        authorId: "builder",
        summary: "Option 1: Netlify. 1. Go to netlify.com 2. Sign up.",
        says,
      });
    update(Date.now(), {
      forPerson: "Here is how to put your site online.",
      kind: "steps-for-you",
      ready: false,
    });
    await expect(
      run(threadOps.setStatus, { threadId: created.threadId, status: "done" })
    ).rejects.toThrow("steps instead of the result");
    update(Date.now() + 1, {
      forPerson: "Your site is live.",
      kind: "done",
      ready: true,
    });
    await run(threadOps.setStatus, {
      threadId: created.threadId,
      status: "done",
    });
    expect(messagesOf(chatId).at(-1)?.body).toBe(
      `${created.link} Fix the login loop is finished.`
    );
  });

  test("done is refused while a reviewer's issues are open, and nothing is posted", async () => {
    const chatId = await openChat();
    const created = await startTask(chatId);
    const before = messagesOf(chatId).length;
    db.insert("threadActivities", {
      threadId: created.threadId,
      organizationId: ORG,
      at: Date.now(),
      type: "report",
      authorKey: "reviewer",
      authorId: "reviewer",
      toId: "handoff",
      cost: 0,
      verdict: "clear",
      summary: "Still NOT ready: the money issues stand.",
      findings: [],
      says: {
        forPerson: "Two totals are still wrong.",
        kind: "progress",
        ready: false,
      },
    });
    await expect(
      run(threadOps.setStatus, { threadId: created.threadId, status: "done" })
    ).rejects.toThrow("still reported issues");
    expect(messagesOf(chatId).length).toBe(before);
    // The reviewer checks again and passes: done goes through.
    db.insert("threadActivities", {
      threadId: created.threadId,
      organizationId: ORG,
      at: Date.now() + 1,
      type: "report",
      authorKey: "reviewer",
      authorId: "reviewer",
      toId: "handoff",
      cost: 0,
      verdict: "clear",
      summary: "All good now.",
      findings: [],
      says: { forPerson: "All good now.", kind: "done", ready: true },
    });
    await run(threadOps.setStatus, {
      threadId: created.threadId,
      status: "done",
    });
    expect(messagesOf(chatId).at(-1)?.body).toBe(
      `${created.link} Fix the login loop is finished.`
    );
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
