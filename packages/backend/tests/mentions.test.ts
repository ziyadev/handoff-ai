import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { APP_TEMPLATES } from "../convex/appTemplates";
import type { MentionRef, ResolvedMention } from "../convex/mentionModel";
import {
  APP_MENTION_TEXT_MAX,
  assignHandles,
  handleOf,
  MENTIONS_MAX,
  MENTIONS_TEXT_MAX,
  mentionsInBody,
  mentionsPromptText,
  mentionText,
} from "../convex/mentionModel";
import { FakeDb } from "./fake-db";

// @-mentions (mentionModel.ts, mentions.ts): handles and parsing, the
// checks when a person sends a message (only their workspace's own live
// apps, only what's in the text), resolving each app for the agent's turn
// (its id, pages, data and newest records, bounded), a deleted app, and
// update_app accepting the id the agent was given.

const ORG = "org_1";
const OTHER_ORG = "org_2";
const MEMBERS = [
  {
    memberId: "m1",
    userId: "user_dana",
    role: "owner",
    createdAt: 1,
    name: "Dana Lee",
    email: "dana@example.com",
    image: null,
  },
];

const active = () => ({
  userId: "user_dana",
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
const mentions = await import("../convex/mentions");
const apps = await import("../convex/apps");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  mentions,
  apps,
  orchestratorWake,
  orchestratorRuntime,
};

let db: FakeDb;
let ctx: Record<string, unknown>;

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
  if (
    (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
    undefined
  ) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  const keys = Object.keys((args ?? {}) as object);
  if (keys.length === 1 && keys[0] === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  return handlerOf(getFunctionName(ref as never))(ctx, args);
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];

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

const template = (id: string) => {
  const found = APP_TEMPLATES.find((each) => each.id === id);
  if (!found) {
    throw new Error(`no template ${id}`);
  }
  return found.app;
};

/** An app as create_app stores it: the artifact and its first version. */
const storeApp = async (
  templateId: string,
  threadId: string,
  organizationId = ORG
): Promise<string> => {
  const app = template(templateId);
  const id = await db.insert("artifacts", {
    organizationId,
    threadId,
    title: app.name,
    kind: "app",
    createdBy: "user:user_dana",
    createdAt: 1,
    updatedAt: 1,
    latestVersion: 1,
    rowCount: 0,
    app: {
      kind: "spec",
      description: app.description,
      icon: app.icon,
      accent: app.accent,
    },
  });
  await db.insert("artifactVersions", {
    artifactId: id,
    organizationId,
    version: 1,
    content: { kind: "app", definition: JSON.stringify(app) },
    authorKey: "user:user_dana",
    createdAt: 1,
  });
  return id;
};

const addRecord = async (
  artifactId: string,
  values: Record<string, unknown>
) => {
  await db.insert("artifactRows", {
    artifactId,
    organizationId: ORG,
    collection: "expenses",
    values,
    createdBy: "user:user_dana",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const artifact = (await db.get("artifacts", artifactId)) as unknown as Row;
  await db.patch("artifacts", artifactId, {
    rowCount: Number(artifact.rowCount ?? 0) + 1,
  });
};

const createThread = () =>
  run<{ key: string; threadId: string }>(threads.create, {
    title: "Apps",
    brief: "Let's work on my apps.",
  });

beforeEach(() => {
  db = new FakeDb();
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: { runAfter: () => Promise.resolve("job") },
  };
});

describe("handles", () => {
  test("a name becomes a plain @handle", () => {
    expect(handleOf("Gym members")).toBe("gym-members");
    expect(handleOf("Café  Orders!")).toBe("cafe-orders");
    expect(handleOf("  --Team tasks--  ")).toBe("team-tasks");
    // No Latin letters: the type, so it is still typeable.
    expect(handleOf("حجوزات")).toBe("app");
    expect(handleOf("x".repeat(80))).toHaveLength(40);
  });

  test("taken handles get -2, -3, and agents' handles are never reused", () => {
    const assigned = assignHandles(
      [{ label: "Expenses" }, { label: "Expenses" }, { label: "Research" }],
      ["research"]
    ).map((each) => each.handle);
    expect(assigned).toEqual(["expenses", "expenses-2", "research-2"]);
  });
});

describe("parsing", () => {
  const expenses = {
    type: "app" as const,
    id: "artifacts:1",
    handle: "expenses",
  };
  const tasks = {
    type: "app" as const,
    id: "artifacts:2",
    handle: "team-tasks",
  };

  test("only the mentions still in the text are kept, once each", () => {
    expect(
      mentionsInBody("Make @team-tasks use @expenses, thanks", [
        expenses,
        tasks,
        { ...expenses },
        { ...tasks, id: "artifacts:3" },
      ])
    ).toEqual([expenses, tasks]);
    // Deleted from the text before sending: dropped.
    expect(mentionsInBody("Make it use the expenses", [expenses])).toEqual([]);
    // Glued to a word (an email) is no mention; trailing punctuation is fine.
    expect(mentionsInBody("mail me@expenses", [expenses])).toEqual([]);
    expect(mentionsInBody("Look at @expenses.", [expenses])).toEqual([
      expenses,
    ]);
    // A handle that isn't one is ignored.
    expect(
      mentionsInBody("@Bad Handle", [{ ...expenses, handle: "Bad Handle" }])
    ).toEqual([]);
  });

  test("too many mentions are refused", () => {
    const many = Array.from({ length: MENTIONS_MAX + 1 }, (_, n) => ({
      type: "app" as const,
      id: `artifacts:${n}`,
      handle: `app-${n}`,
    }));
    const body = many.map((each) => `@${each.handle}`).join(" ");
    expect(() => mentionsInBody(body, many)).toThrow(
      `Mention at most ${MENTIONS_MAX} apps`
    );
  });
});

describe("what the agent is told", () => {
  test("a deleted app is named, with what to tell the person", () => {
    const text = mentionText({
      status: "deleted",
      handle: "expenses",
      id: "artifacts:1",
      label: "Expenses",
    });
    expect(text).toContain('"Expenses" (id artifacts:1) was deleted');
    expect(text).toContain("Tell the person in your reply");
  });

  test("each app is bounded, and so is the whole section", () => {
    const app = template("gym_members");
    const big: ResolvedMention = {
      status: "app",
      handle: "gym",
      id: "artifacts:1",
      title: "Gym",
      archived: false,
      app,
      records: 10,
      samples: { members: "x".repeat(10_000) },
      links: {},
    };
    expect(mentionText(big).length).toBeLessThanOrEqual(APP_MENTION_TEXT_MAX);
    const section = mentionsPromptText(
      Array.from({ length: MENTIONS_MAX }, (_, n) => ({
        ...big,
        handle: `gym-${n}`,
        id: `artifacts:${n}`,
      }))
    );
    expect(section.length).toBeLessThan(MENTIONS_TEXT_MAX + 2000);
    expect(section).toContain("not shown, the mentions are too long");
    expect(mentionsPromptText([])).toBe("");
  });
});

describe("sending and resolving", () => {
  test("a message stores its mentions by type and id, with the app's name", async () => {
    const { threadId } = await createThread();
    const expenses = await storeApp("expenses", threadId);
    const tasks = await storeApp("team_tasks", threadId);
    await run(threads.sendMessage, {
      threadId,
      body: "Make @team-tasks show the spending from @expenses",
      mentions: [
        { type: "app", id: tasks, handle: "team-tasks" },
        { type: "app", id: expenses, handle: "expenses" },
        // Not in the text any more: not stored.
        { type: "app", id: expenses, handle: "old-name" },
      ],
    });
    const message = rows("threadActivities").find(
      (row) => row.type === "message" && String(row.body).includes("@expenses")
    );
    expect(message?.mentions).toEqual([
      { type: "app", id: tasks, handle: "team-tasks", label: "Team tasks" },
      { type: "app", id: expenses, handle: "expenses", label: "Expenses" },
    ]);
    // The turn knows the message mentions apps.
    const pending = await run<{
      events: { mentions: boolean; payload?: { activityId?: string } }[];
    }>(orchestratorRuntime.pendingEvents, { threadId });
    const event = pending.events.find(
      (each) => each.payload?.activityId === message?._id
    );
    expect(event?.mentions).toBe(true);
  });

  test("a task handed straight to a specialist gets the apps it mentions too", async () => {
    const { threadId: first } = await createThread();
    const expenses = await storeApp("expenses", first);
    const lead = rows("orchestrators").find((row) => row.isLead);
    if (!lead) {
      throw new Error("no lead");
    }
    const { _id, _creationTime, ...fields } = lead;
    const specialist = await db.insert("orchestrators", {
      ...fields,
      slug: "books",
      name: "Books",
      isLead: false,
      acceptsHandoffs: true,
      position: 1,
    });
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "Spending",
      brief: "Sum up the spending in @expenses",
      orchestratorId: specialist,
      mentions: [{ type: "app", id: expenses, handle: "expenses" }],
    });
    const agent = rows("threadAgents").find(
      (row) => row.threadId === threadId && row.orchestratorId === specialist
    );
    const pending = await run<{
      events: {
        kind: string;
        mentions: boolean;
        payload?: Record<string, unknown>;
      }[];
    }>(orchestratorRuntime.pendingEvents, {
      threadId,
      agentKey: agent?.key,
    });
    const handoff = pending.events.find((each) => each.kind === "handoff");
    expect(handoff?.mentions).toBe(true);
    const text = await run<string>(mentions.forActivities, {
      threadId,
      activityIds: [String(handoff?.payload?.mentionsActivityId)],
    });
    expect(text).toContain(`@expenses: the app "Expenses", id ${expenses}.`);
    // The brief's files aren't attached to the hand-off twice.
    expect(handoff?.payload?.activityId).toBeUndefined();
  });

  test("another workspace's app, a deleted app or an unknown id is refused", async () => {
    const { threadId } = await createThread();
    const foreign = await storeApp("expenses", threadId, OTHER_ORG);
    const gone = await storeApp("team_tasks", threadId);
    await db.patch("artifacts", gone, { deletingAt: Date.now() });
    for (const id of [foreign, gone, "artifacts:nope", "not-an-id"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time.
      const message = await errorText(
        run(threads.sendMessage, {
          threadId,
          body: "Change @expenses",
          mentions: [{ type: "app", id, handle: "expenses" }],
        })
      );
      expect(message).toContain("@expenses isn't one of your apps any more");
    }
  });

  test("the turn gets each app resolved: id, pages, data, newest records", async () => {
    const { threadId } = await createThread();
    const expenses = await storeApp("expenses", threadId);
    const tasks = await storeApp("team_tasks", threadId);
    await addRecord(expenses, {
      day: "2026-12-01",
      item: "Shop rent",
      category: "Rent",
      amount: 1200,
    });
    const refs: MentionRef[] = [
      {
        type: "app",
        id: tasks as never,
        handle: "team-tasks",
        label: "Team tasks",
      },
      {
        type: "app",
        id: expenses as never,
        handle: "expenses",
        label: "Expenses",
      },
      // The same app twice: once.
      {
        type: "app",
        id: expenses as never,
        handle: "expenses",
        label: "Expenses",
      },
    ];
    const resolved = await mentions.resolveMentions(
      ctx as never,
      { organizationId: ORG },
      refs
    );
    expect(resolved.map((each) => each.status)).toEqual(["app", "app"]);
    const text = mentionsPromptText(resolved);
    expect(text).toContain(`@team-tasks: the app "Team tasks", id ${tasks}`);
    expect(text).toContain(`@expenses: the app "Expenses", id ${expenses}`);
    expect(text).toContain("Pages: Overview [overview], Add an expense [add]");
    expect(text).toContain('expenses "Expenses": day (date, "Date")');
    expect(text).toContain("amount (money: USD");
    expect(text).toContain("Shop rent");
    expect(text).toContain("update_app (app_id)");
  });

  test("an app deleted after the message is told as deleted", async () => {
    const { threadId } = await createThread();
    const expenses = await storeApp("expenses", threadId);
    await run(threads.sendMessage, {
      threadId,
      body: "Add a receipts page to @expenses",
      mentions: [{ type: "app", id: expenses, handle: "expenses" }],
    });
    const message = rows("threadActivities").find((row) =>
      String(row.body).includes("receipts page")
    );
    await db.patch("artifacts", expenses, { deletingAt: Date.now() });
    const section = await run<string>(mentions.forActivities, {
      threadId,
      activityIds: [message?._id],
    });
    expect(section).toContain(
      `@expenses: the app "Expenses" (id ${expenses}) was deleted`
    );
    // Gone altogether (its row removed): still deleted, by its stored name.
    await db.delete("artifacts", expenses);
    expect(
      await run<string>(mentions.forActivities, {
        threadId,
        activityIds: [message?._id],
      })
    ).toContain('the app "Expenses"');
  });

  test("only the thread's own messages are read", async () => {
    const first = await createThread();
    const second = await createThread();
    const expenses = await storeApp("expenses", first.threadId);
    await run(threads.sendMessage, {
      threadId: first.threadId,
      body: "Look at @expenses",
      mentions: [{ type: "app", id: expenses, handle: "expenses" }],
    });
    const message = rows("threadActivities").find((row) =>
      String(row.body).includes("Look at @expenses")
    );
    expect(
      await run<string>(mentions.forActivities, {
        threadId: second.threadId,
        activityIds: [message?._id],
      })
    ).toBe("");
  });

  test("update_app takes the id the agent was given, from any thread of the workspace", async () => {
    const { threadId } = await createThread();
    const other = await createThread();
    const expenses = await storeApp("expenses", other.threadId);
    const tasks = await storeApp("team_tasks", other.threadId);
    const expenseFields = template("expenses").collections?.expenses?.fields;
    await run(apps.updateAppForAgent, {
      actor: { threadId },
      artifactId: tasks,
      patch: JSON.stringify([
        {
          op: "add",
          path: "/collections/spending",
          value: {
            label: "Spending",
            fields: expenseFields,
            link: { app: expenses, collection: "expenses" },
          },
        },
      ]),
      note: "Uses Expenses' records",
    });
    const latest = rows("artifactVersions").find(
      (row) => row.artifactId === tasks && row.version === 2
    );
    const definition = JSON.parse(
      (latest?.content as { definition?: string } | undefined)?.definition ??
        "{}"
    );
    expect(definition.collections.spending.link).toEqual({
      app: expenses,
      collection: "expenses",
    });
  });
});
