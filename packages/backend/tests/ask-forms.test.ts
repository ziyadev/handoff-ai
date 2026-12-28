import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Ask forms (askFormModel.ts, threadAttention.requestHuman, askForms.ts):
// an agent asks 1-6 questions in one "Needs your input" ask; a person
// answers them in one go; the agent wakes with "Q: … A: …" text and JSON;
// one inbox row per form; a new ask supersedes it; old single-question asks
// keep working. Same in-memory setup as inbox.test.ts.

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
const _threadOps = await import("../convex/threadOps");
const inbox = await import("../convex/inbox");

const threadAttention = await import("../convex/threadAttention");
const askForms = await import("../convex/askForms");
const chats = await import("../convex/chats");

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

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = makeCtx(db);
  viewer = DANA;
});

const SHOP_QUESTIONS = [
  {
    header: "Shop",
    question: "What's your shop called, and which city is it in?",
    type: "text",
    placeholder: "e.g. Tech Corner, Lyon",
  },
  {
    header: "Language",
    question: "Which language should your marketing be in?",
    type: "single",
    choices: [
      { label: "English" },
      { label: "French", description: "Most of your customers" },
    ],
  },
  {
    header: "Channels",
    question: "Where do you want to reach customers?",
    type: "multi",
    choices: [
      { label: "Instagram" },
      { label: "Facebook" },
      { label: "WhatsApp" },
    ],
  },
  {
    header: "Budget",
    question: "What monthly budget can you spend on ads?",
    type: "number",
    optional: true,
  },
];

interface Result {
  activityId?: string;
  error?: string;
  ok: boolean;
}

const askForm = async (threadId: string, extra: Record<string, unknown> = {}) =>
  await run<Result>(threadAttention.requestHuman, {
    threadId,
    question: "A few questions so I can set up your marketing team.",
    questions: SHOP_QUESTIONS,
    ...extra,
  });

const activity = (id: string | undefined) =>
  (db.rows("threadActivities") as Row[]).find((row) => row._id === id);
const askOf = (id: string | undefined): Row => (activity(id)?.ask ?? {}) as Row;
const wakes = () => db.rows("orchestratorEvents") as Row[];
const requests = (userId: string) =>
  itemsFor(userId).filter((row) => row.kind === "request");

const SHOP_ANSWERS = [
  { id: "q1", values: ["Tech Corner, Lyon"] },
  { id: "q2", values: ["French"] },
  { id: "q3", values: ["Instagram", "WhatsApp"] },
  { id: "q4", values: [], skipped: true },
];

describe("ask forms", () => {
  test("an agent asks a form: one ask, one inbox row, questions cleaned", async () => {
    const threadId = await createThread();
    const result = await askForm(threadId, { user: "@sam" });
    expect(result.ok).toBe(true);
    const ask = activity(result.activityId);
    expect(ask?.body).toBe(
      "A few questions so I can set up your marketing team."
    );
    const stored = ask?.ask as Record<string, unknown>;
    expect(stored.state).toBe("open");
    expect(stored.choices).toBeUndefined();
    const questions = stored.questions as Row[];
    expect(questions.map((question) => question.id)).toEqual([
      "q1",
      "q2",
      "q3",
      "q4",
    ]);
    expect(questions[0]).toMatchObject({
      type: "text",
      placeholder: "e.g. Tech Corner, Lyon",
    });
    expect(questions[3]).toMatchObject({ type: "number", optional: true });
    // One row for the whole form, saying how many questions it asks.
    const rows = requests(SAM);
    expect(rows).toHaveLength(1);
    expect(String(rows[0]?.title)).toContain("4 questions");
    viewer = SAM;
    const [item] = await run<Row[]>(inbox.needsInput);
    expect(item?.questions).toHaveLength(4);
    expect(item?.choices).toBeUndefined();
  });

  test("a choice question with one choice becomes text; too many questions are refused", async () => {
    const threadId = await createThread();
    const result = await run<Result>(threadAttention.requestHuman, {
      threadId,
      question: "Quick one.",
      questions: [
        { question: "Which shop?", type: "single", choices: [{ label: "A" }] },
      ],
    });
    const questions = askOf(result.activityId).questions as Row[];
    expect(questions[0]).toMatchObject({ type: "text", header: "Which shop" });
    expect(questions[0]?.choices).toBeUndefined();
    const tooMany = await run<Result>(threadAttention.requestHuman, {
      threadId,
      question: "Lots.",
      questions: Array.from({ length: 7 }, (_, index) => ({
        question: `Question ${index}?`,
      })),
    });
    expect(tooMany.ok).toBe(false);
    expect(tooMany.error).toContain("1-6 questions");
  });

  test("answering posts Q/A text, wakes the agent with JSON and settles the form", async () => {
    const threadId = await createThread();
    const { activityId } = await askForm(threadId, { user: "@sam" });
    const before = wakes().length;
    viewer = SAM;
    const posted = await run<{ activityId: string }>(askForms.answerAsk, {
      threadId,
      activityId,
      answers: SHOP_ANSWERS,
    });
    const reply = activity(posted.activityId);
    expect(reply?.answersAskId).toBe(activityId);
    expect(reply?.body).toBe(
      [
        "Q: What's your shop called, and which city is it in?\nA: Tech Corner, Lyon",
        "Q: Which language should your marketing be in?\nA: French",
        "Q: Where do you want to reach customers?\nA: Instagram, WhatsApp",
        "Q: What monthly budget can you spend on ads?\nA: (skipped)",
      ].join("\n\n")
    );
    const settled = askOf(activityId);
    expect(settled.state).toBe("answered");
    expect(settled.answeredBy).toBe(`user:${SAM}`);
    expect(settled.answers).toEqual([
      { id: "q1", values: ["Tech Corner, Lyon"] },
      { id: "q2", values: ["French"] },
      { id: "q3", values: ["Instagram", "WhatsApp"] },
      { id: "q4", values: [], skipped: true },
    ]);
    // The inbox row resolves; the agent wakes with text and JSON.
    expect(requests(SAM)[0]?.resolvedAt).toBeNumber();
    const wake = wakes().slice(before).at(-1);
    const text = String(wake?.text);
    expect(text).toContain(
      "Q: Which language should your marketing be in?\nA: French"
    );
    const json = JSON.parse(text.slice(text.indexOf("{")));
    expect(json.answers[2]).toMatchObject({
      header: "Channels",
      answer: ["Instagram", "WhatsApp"],
    });
    expect(json.answers[1].answer).toBe("French");
    expect(json.answers[3]).toMatchObject({ answer: null, skipped: true });
    // A second submit (someone else, a double click) is refused.
    expect(
      await errorText(
        run(askForms.answerAsk, { threadId, activityId, answers: SHOP_ANSWERS })
      )
    ).toContain("already answered");
  });

  test("required questions can't be skipped; answers must fit their type", async () => {
    const threadId = await createThread();
    const { activityId } = await askForm(threadId);
    const answer = (answers: unknown) =>
      errorText(run(askForms.answerAsk, { threadId, activityId, answers }));
    expect(
      await answer([
        { id: "q1", values: [], skipped: true },
        ...SHOP_ANSWERS.slice(1),
      ])
    ).toContain('"Shop" needs an answer');
    expect(
      await answer([
        ...SHOP_ANSWERS.slice(0, 3),
        { id: "q4", values: ["lots"] },
      ])
    ).toContain('"Budget" takes a number');
    expect(
      await answer([
        SHOP_ANSWERS[0],
        { id: "q2", values: ["French", "English"] },
        ...SHOP_ANSWERS.slice(2),
      ])
    ).toContain('"Language" takes one answer');
    expect(
      await answer([...SHOP_ANSWERS, { id: "q9", values: ["x"] }])
    ).toContain("doesn't ask");
    // A skipped optional question with nothing sent at all is fine.
    await run(askForms.answerAsk, {
      threadId,
      activityId,
      answers: SHOP_ANSWERS.slice(0, 3),
    });
    expect(askOf(activityId).state).toBe("answered");
  });

  test("asking again supersedes the open form; the same form again is a no-op", async () => {
    const threadId = await createThread();
    const first = await askForm(threadId, { user: "@sam" });
    const again = await askForm(threadId, { user: "@sam" });
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(again.activityId).toBe(first.activityId);
    const second = await askForm(threadId, {
      user: "@sam",
      questions: SHOP_QUESTIONS.slice(0, 2),
    });
    expect(second.activityId).not.toBe(first.activityId);
    expect(askOf(first.activityId).state).toBe("superseded");
    expect(
      requests(SAM).filter((row) => row.resolvedAt === undefined)
    ).toHaveLength(1);
    viewer = SAM;
    expect(
      await errorText(
        run(askForms.answerAsk, {
          threadId,
          activityId: first.activityId,
          answers: SHOP_ANSWERS,
        })
      )
    ).toContain("no longer open");
  });

  test("a typed reply still answers a form (free text)", async () => {
    const threadId = await createThread();
    const { activityId } = await askForm(threadId, { user: "@sam" });
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "Call me instead." });
    const settled = askOf(activityId);
    expect(settled.state).toBe("answered");
    expect(settled.answer).toBe("Call me instead.");
    expect(settled.answers).toBeUndefined();
  });

  test("an old-format single question still works", async () => {
    const threadId = await createThread();
    const result = await run<Result>(threadAttention.requestHuman, {
      threadId,
      question: "Which region first?",
      choices: ["EU", "US"],
      user: "@sam",
    });
    const ask = askOf(result.activityId);
    expect(ask.choices).toEqual(["EU", "US"]);
    expect(ask.questions).toBeUndefined();
    expect(requests(SAM)[0]?.title).toBe("Which region first?");
    viewer = SAM;
    await run(threads.sendMessage, { threadId, body: "EU" });
    expect(askOf(result.activityId).state).toBe("answered");
    // A form answer can't be sent to it.
    expect(
      await errorText(
        run(askForms.answerAsk, {
          threadId,
          activityId: result.activityId,
          answers: [],
        })
      )
    ).toContain("gone");
  });

  test("a Home chat asks a form too (no inbox row), and only its owner answers", async () => {
    viewer = DANA;
    const { chatId } = await run<{ chatId: string }>(chats.create, {
      text: "I want a marketing team for my shop, take it from there",
    });
    const result = await askForm(chatId);
    expect(result.ok).toBe(true);
    expect(items().filter((row) => row.kind === "request")).toHaveLength(0);
    viewer = SAM;
    expect(
      await errorText(
        run(askForms.answerAsk, {
          threadId: chatId,
          activityId: result.activityId,
          answers: SHOP_ANSWERS,
        })
      )
    ).toContain("Chat not found");
    viewer = DANA;
    const before = wakes().length;
    await run(askForms.answerAsk, {
      threadId: chatId,
      activityId: result.activityId,
      answers: SHOP_ANSWERS,
    });
    expect(askOf(result.activityId).state).toBe("answered");
    expect(String(wakes().slice(before).at(-1)?.text)).toContain(
      "A: Tech Corner, Lyon"
    );
  });
});
