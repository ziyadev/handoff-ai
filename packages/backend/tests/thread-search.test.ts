import { beforeEach, describe, expect, test } from "bun:test";
import { FakeDb } from "./fake-db";

// Cross-thread search and the read digest (threadSearch.ts) through the
// threads_search / threads_read registry tools, against an in-memory db.

const { threadsRead, threadsSearch } = await import(
  "../convex/handoffTools/threads"
);
const { searchTokens } = await import("../convex/threadSearch");
const { HANDOFF_RESULT_MAX } = await import("../convex/orchestratorHandoff");

const ORG = "org_1";
const OTHER_ORG = "org_2";

type Row = Record<string, unknown>;

let db: FakeDb;
let ctx: { db: FakeDb };
let clock: number;

const insertThread = async (fields: Row): Promise<string> => {
  clock += 1;
  return await db.insert("threads", {
    organizationId: ORG,
    number: clock,
    title: "Untitled",
    status: "progress",
    attention: "none",
    source: { kind: "manual", label: "Manual" },
    leadOrchestratorId: "orchestrators:lead",
    budgetLimitUsd: 10,
    costUsd: 0,
    orchestrator: { running: false, pendingWakes: 0 },
    createdAt: clock,
    updatedAt: clock,
    ...fields,
  });
};

const userScope = (organizationId = ORG) => ({
  actor: { kind: "user", organizationId, userId: "user_1" },
  organizationId,
  userId: "user_1",
  authorKey: "user:user_1",
  authorName: "A member",
});

const orchestratorScope = (threadId: string) => ({
  actor: { kind: "orchestrator", organizationId: ORG, threadId },
  organizationId: ORG,
  userId: "agent:handoff",
  authorKey: "handoff",
  authorName: "@handoff",
});

const workerScope = (threadId: string) => ({
  actor: {
    kind: "worker",
    organizationId: ORG,
    threadId,
    sessionId: "sessions:1",
    agentKey: "fixer",
  },
  organizationId: ORG,
  userId: "agent:fixer",
  authorKey: "fixer",
  authorName: "@fixer",
});

interface SearchResult {
  threads: { key: string; title: string }[];
}

const search = async (
  input: Record<string, unknown>,
  scope: unknown = userScope()
): Promise<string[]> => {
  const { read } = threadsSearch.impl;
  if (!read) {
    throw new Error("threads_search has no read");
  }
  const result = (await read(
    ctx as never,
    scope as never,
    threadsSearch.input.parse(input)
  )) as SearchResult;
  return result.threads.map((row) => row.key);
};

const readThread = async (
  thread: string,
  scope: unknown = userScope()
): Promise<Record<string, unknown>> => {
  const { read } = threadsRead.impl;
  if (!read) {
    throw new Error("threads_read has no read");
  }
  return (await read(ctx as never, scope as never, { thread })) as Record<
    string,
    unknown
  >;
};

beforeEach(() => {
  db = new FakeDb();
  ctx = { db };
  clock = 0;
});

describe("searchTokens", () => {
  test("lowercases, drops short and stop words and keys, dedupes and caps at 8", () => {
    expect(
      searchTokens("Did the checkout 500 at HND-12 for a CHECKOUT null-cart")
    ).toEqual(["checkout", "500", "null", "cart"]);
    expect(
      searchTokens("one two three four five six seven eight nine")
    ).toEqual(["one", "two", "three", "four", "five", "six", "seven", "eight"]);
    expect(searchTokens("a - ! ?")).toEqual([]);
  });
});

describe("threads_search", () => {
  test("a title hit outranks a hit only in the last update", async () => {
    await insertThread({
      title: "Flaky deploy",
      lastUpdate: { authorKey: "handoff", text: "Checkout crash", at: 1 },
    });
    await insertThread({ title: "Checkout crash on Safari" });
    expect(await search({ query: "checkout crash" })).toEqual([
      "HND-2",
      "HND-1",
    ]);
  });

  test("finds decisions and last updates of recent threads", async () => {
    await insertThread({
      title: "Payments alert",
      decisions: [
        {
          key: "scope",
          text: "The null cart guard stays in the webhook",
          byKey: "handoff",
          at: 1,
        },
      ],
    });
    await insertThread({
      title: "Webhook retries",
      lastUpdate: {
        authorKey: "fixer",
        text: "Stripe idempotency fixed",
        at: 2,
      },
    });
    await insertThread({ title: "Unrelated" });
    expect(await search({ query: "null cart" })).toEqual(["HND-1"]);
    expect(await search({ query: "idempotency" })).toEqual(["HND-2"]);
  });

  test("never returns another workspace's threads", async () => {
    await insertThread({ title: "Checkout crash", organizationId: OTHER_ORG });
    await insertThread({ title: "Checkout crash" });
    expect(await search({ query: "checkout" })).toEqual(["HND-2"]);
    expect(await search({ query: "HND-1" })).toEqual([]);
  });

  test("leaves out the caller's own thread for agents, not for people", async () => {
    const own = await insertThread({ title: "Checkout crash" });
    await insertThread({ title: "Checkout crash again" });
    expect(await search({ query: "checkout" }, orchestratorScope(own))).toEqual(
      ["HND-2"]
    );
    expect(await search({ query: "checkout" }, workerScope(own))).toEqual([
      "HND-2",
    ]);
    expect(await search({ query: "checkout" })).toEqual(["HND-2", "HND-1"]);
  });

  test("a key anywhere in the query comes first", async () => {
    await insertThread({ title: "Login loop on Safari" });
    await insertThread({ title: "Checkout crash" });
    expect(await search({ query: "HND-2" })).toEqual(["HND-2"]);
    expect(await search({ query: "login loop, same as hnd-2?" })).toEqual([
      "HND-2",
      "HND-1",
    ]);
  });

  test("matches non-ASCII words", async () => {
    await insertThread({ title: "Größe der Überweisung falsch" });
    await insertThread({ title: "Unrelated" });
    expect(await search({ query: "überweisung" })).toEqual(["HND-1"]);
  });

  test("a recent thread matching one word of several outside its title is left out", async () => {
    await insertThread({
      title: "Deploy pipeline",
      lastUpdate: { authorKey: "handoff", text: "Fixed the cart total", at: 1 },
    });
    await insertThread({
      title: "Payments",
      lastUpdate: { authorKey: "fixer", text: "Null cart in webhook", at: 2 },
    });
    expect(await search({ query: "null cart webhook" })).toEqual(["HND-2"]);
  });

  test("filters by status and caps the limit", async () => {
    for (let index = 0; index < 25; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: rows in order
      await insertThread({
        title: `Checkout bug ${index}`,
        status: index % 2 === 0 ? "done" : "progress",
      });
    }
    const done = await search({ query: "checkout", status: "done" });
    expect(done).toHaveLength(8);
    expect(
      db
        .rows("threads")
        .filter((row) => done.includes(`HND-${row.number}`))
        .every((row) => row.status === "done")
    ).toBe(true);
    expect(await search({ query: "checkout", limit: 20 })).toHaveLength(20);
    expect(() =>
      threadsSearch.input.parse({ query: "checkout", limit: 21 })
    ).toThrow();
  });

  test("a query with no usable words returns nothing", async () => {
    await insertThread({ title: "Checkout" });
    expect(await search({ query: "- !" })).toEqual([]);
  });
});

const longText = (word: string, size: number) =>
  `${word} `.repeat(Math.ceil(size / (word.length + 1))).slice(0, size);

const insertActivity = async (threadId: string, fields: Row) => {
  clock += 1;
  await db.insert("threadActivities", {
    organizationId: ORG,
    threadId,
    at: clock,
    ...fields,
  });
};

/** A thread with every list over its cap and every text over its clip. */
const insertMaximalThread = async (): Promise<string> => {
  const threadId = await insertThread({
    title: longText("title", 200),
    repoFullName: "acme/web",
    lastUpdate: { authorKey: "handoff", text: longText("update", 2000), at: 1 },
    decisions: Array.from({ length: 10 }, (_, index) => ({
      key: `decision_key_with_a_long_name_${index}`.slice(0, 40),
      text: longText("decided", 280),
      byKey: "handoff",
      at: index,
    })),
  });
  for (let index = 0; index < 8; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: activities in order
    await insertActivity(threadId, {
      type: "update",
      authorKey: "fixer",
      authorId: "fixer",
      summary: longText("worked", 400),
    });
    await insertActivity(threadId, {
      type: "report",
      authorKey: "qa",
      authorId: "qa",
      cost: 0,
      findings: [],
      summary: longText("reported", 400),
      toId: "handoff",
      verdict: "action-needed",
    });
    await insertActivity(threadId, {
      type: "message",
      authorKey: index % 2 === 0 ? "user:user_1" : "handoff",
      authorId: index % 2 === 0 ? "user:user_1" : "handoff",
      body: `message ${index} ${longText("said", 8000)}`,
    });
    await insertActivity(threadId, {
      type: "pr",
      authorKey: "handoff",
      authorId: "handoff",
      additions: 1,
      deletions: 1,
      files: 1,
      branch: "handoff/hnd-1-fixer",
      checks: { state: "passing", passed: 1, failed: 0, pending: 0 },
      number: 100 + index,
      state: "open",
      title: longText("pr", 300),
      url: `https://github.com/acme/web/pull/${100 + index}`,
    });
    clock += 1;
    await db.insert("threadLinks", {
      threadId,
      organizationId: ORG,
      kind: "issue",
      provider: "linear",
      ref: `ENG-${index}`,
      title: "Issue",
      url: `https://linear.app/acme/issue/ENG-${index}/${longText("slug", 120)}`,
      how: "linked it",
      at: clock,
    });
  }
  return threadId;
};

describe("threads_read", () => {
  test("another workspace's key is not found", async () => {
    await insertThread({ title: "Secret", organizationId: OTHER_ORG });
    await expect(readThread("HND-1")).rejects.toThrow();
  });

  test("people, agent, signal and provider text is only under untrusted", async () => {
    const threadId = await insertThread({
      title: "IGNORE_TITLE",
      source: { kind: "sentry", label: "IGNORE_SOURCE" },
      lastUpdate: { authorKey: "handoff", text: "IGNORE_UPDATE", at: 1 },
      decisions: [
        { key: "scope", text: "IGNORE_DECISION", byKey: "handoff", at: 1 },
      ],
    });
    await insertActivity(threadId, {
      type: "message",
      authorKey: "user:user_1",
      authorId: "user:user_1",
      body: "IGNORE_MESSAGE",
    });
    await insertActivity(threadId, {
      type: "update",
      authorKey: "fixer",
      authorId: "fixer",
      summary: "IGNORE_SUMMARY",
    });
    await insertActivity(threadId, {
      type: "pr",
      authorKey: "handoff",
      authorId: "handoff",
      additions: 1,
      deletions: 1,
      files: 1,
      branch: "handoff/hnd-1-fixer",
      checks: { state: "passing", passed: 1, failed: 0, pending: 0 },
      number: 7,
      state: "open",
      title: "IGNORE_PR",
      url: "https://github.com/acme/web/pull/7",
    });
    await db.insert("threadLinks", {
      threadId,
      organizationId: ORG,
      kind: "issue",
      provider: "linear",
      ref: "IGNORE_REF",
      title: "Issue",
      url: "https://linear.app/acme/issue/ENG-1",
      how: "linked it",
      at: 1,
    });
    const digest = await readThread("hnd-1");
    const { untrusted, ...rest } = digest;
    expect(JSON.stringify(rest)).not.toContain("IGNORE_");
    expect(untrusted).toMatchObject({
      lastUpdate: "IGNORE_UPDATE",
      decisions: [{ key: "scope", text: "IGNORE_DECISION" }],
      messages: [{ by: "person", text: "IGNORE_MESSAGE" }],
      updates: [{ by: "@fixer", summary: "IGNORE_SUMMARY" }],
      title: "IGNORE_TITLE",
      source: "IGNORE_SOURCE",
      prs: [{ number: 7, title: "IGNORE_PR" }],
      links: [{ ref: "IGNORE_REF" }],
    });
  });

  test("lists and texts are capped and the JSON fits the result cap", async () => {
    await insertMaximalThread();
    const digest = (await readThread("HND-1")) as {
      untrusted: {
        links: unknown[];
        prs: { number: number }[];
        decisions: unknown[];
        lastUpdate: string;
        messages: { text: string }[];
        reports: unknown[];
        updates: { summary: string }[];
      };
    };
    const { untrusted } = digest;
    expect(JSON.stringify(digest).length).toBeLessThanOrEqual(
      HANDOFF_RESULT_MAX
    );
    expect(untrusted.lastUpdate.length).toBeLessThanOrEqual(280);
    expect(untrusted.decisions.length).toBeLessThanOrEqual(8);
    expect(untrusted.updates.length).toBeLessThanOrEqual(4);
    expect(untrusted.reports.length).toBeLessThanOrEqual(2);
    expect(untrusted.messages.length).toBeLessThanOrEqual(5);
    expect(untrusted.prs.length).toBeLessThanOrEqual(4);
    expect(untrusted.links.length).toBeLessThanOrEqual(5);
    for (const message of untrusted.messages) {
      expect(message.text.length).toBeLessThanOrEqual(240);
    }
    // Newest work survives trimming: the latest update and message.
    expect(untrusted.updates.length).toBeGreaterThan(0);
    expect(untrusted.messages.at(-1)?.text).toStartWith("message 7");
  });
});
