import { beforeEach, describe, expect, test } from "bun:test";
import * as browserTabs from "../convex/browserTabs";
import type { BrowserTabView } from "../convex/browserTabsModel";
import {
  MAX_THREAD_TABS,
  NOW_ON_MS,
  nowOnTab,
  orchestratorAgentOf,
  parseBrowserReport,
} from "../convex/browserTabsModel";
import { FakeDb } from "./fake-db";

// The Browser in a thread: what the runtime reports (its tab group, a call
// refused for no Browser) becomes the thread's Tabs strip and one card.

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
const run = async (fn: unknown, args: unknown) =>
  await (fn as { _handler: Handler })._handler(
    { db, runQuery: () => Promise.resolve(null) },
    args
  );

const report = (body: unknown) =>
  run(browserTabs.report, { report: parseBrowserReport(body) });

const seedThread = async () =>
  await db.insert("threads", {
    organizationId: "org_1",
    title: "Post on X",
    updatedAt: 0,
  });

const tabs = () =>
  (db.rows("browserTabs") as Row[]).toSorted(
    (a, b) => Number(a.tabId) - Number(b.tabId)
  );
const cards = () =>
  (db.rows("threadActivities") as Row[]).filter(
    (row) => row.kind === "browser-connect"
  );

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
});

describe("the runtime's report", () => {
  test("is validated: no script icons, tabs bounded, a key needed", () => {
    expect(parseBrowserReport({ kind: "tabs", tabs: [] })).toBeUndefined();
    expect(parseBrowserReport({ kind: "other", key: "k" })).toBeUndefined();
    const parsed = parseBrowserReport({
      kind: "tabs",
      key: "threads:1",
      tabs: [
        {
          tabId: 4,
          title: "X",
          url: "https://x.com",
          favIconUrl: "javascript:alert(1)",
        },
        { tabId: -1, title: "bad", url: "" },
        {
          tabId: 5,
          title: "Y",
          url: "https://y.com",
          favIconUrl: "https://y.com/i.png",
        },
      ],
      acted: { tabId: 5, at: 10 },
    });
    expect(parsed).toEqual({
      kind: "tabs",
      key: "threads:1",
      tabs: [
        { tabId: 4, title: "X", url: "https://x.com" },
        {
          tabId: 5,
          title: "Y",
          url: "https://y.com",
          favIconUrl: "https://y.com/i.png",
        },
      ],
      acted: { tabId: 5, at: 10 },
    });
    expect(orchestratorAgentOf("orchestrator:k57thread:marketing")).toBe(
      "marketing"
    );
    expect(orchestratorAgentOf("sessions:4")).toBeUndefined();
  });

  test("keeps the group's tabs: new ones open, gone ones closed, the acted one marked", async () => {
    const threadId = await seedThread();
    await report({
      kind: "tabs",
      key: threadId,
      tabs: [
        { tabId: 1, title: "Home", url: "https://a.com" },
        { tabId: 2, title: "Docs", url: "https://b.com" },
      ],
      acted: { tabId: 2, at: 100 },
    });
    expect(tabs().map((row) => [row.tabId, row.state, row.actedAt])).toEqual([
      [1, "open", undefined],
      [2, "open", 100],
    ]);
    await report({
      kind: "tabs",
      key: threadId,
      tabs: [{ tabId: 1, title: "Home 2", url: "https://a.com/2" }],
      acted: { tabId: 1, at: 200 },
    });
    expect(
      tabs().map((row) => [row.tabId, row.state, row.title, row.actedAt])
    ).toEqual([
      [1, "open", "Home 2", 200],
      [2, "closed", "Docs", 100],
    ]);
    // Another workspace's key, or none: nothing.
    await report({ kind: "tabs", key: "threads:999", tabs: [] });
    expect(tabs()).toHaveLength(2);
  });

  test("a thread keeps at most MAX_THREAD_TABS tabs, closed ones going first", async () => {
    const threadId = await seedThread();
    for (let index = 0; index < MAX_THREAD_TABS + 5; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one report at a time
      await report({
        kind: "tabs",
        key: threadId,
        tabs: [{ tabId: index, title: `T${index}`, url: "https://a.com" }],
      });
    }
    expect(tabs().length).toBeLessThanOrEqual(MAX_THREAD_TABS);
    expect(tabs().at(-1)).toMatchObject({
      tabId: MAX_THREAD_TABS + 4,
      state: "open",
    });
  });

  test("a call refused for no Browser posts one card, by the agent, not one per call", async () => {
    const threadId = await seedThread();
    const sessionId = await db.insert("sessions", {
      threadId,
      agentKey: "marketing",
      organizationId: "org_1",
    });
    await report({ kind: "not-connected", key: threadId, session: sessionId });
    await report({ kind: "not-connected", key: threadId, session: sessionId });
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({
      type: "event",
      actorId: "marketing",
      text: "needs the Browser connected",
    });
  });
});

test("a lead's refused call is the lead's card, named like its messages", async () => {
  const threadId = await seedThread();
  await report({
    kind: "not-connected",
    key: threadId,
    // Convex ids have no colon (the fake db's do).
    session: "orchestrator:k57thread:",
  });
  expect(cards()[0]?.actorId).toBe("handoff");
});

describe("the strip's now-on marker", () => {
  const tab = (over: Partial<BrowserTabView>): BrowserTabView => ({
    id: "browserTabs:1" as BrowserTabView["id"],
    tabId: 1,
    title: "A",
    url: "https://a.com",
    state: "open",
    openedAt: 0,
    ...over,
  });

  test("is the open tab acted on last, and only while recent", () => {
    const list = [
      tab({ tabId: 1, actedAt: 1000 }),
      tab({ tabId: 2, actedAt: 2000 }),
      tab({ tabId: 3, actedAt: 3000, state: "closed" }),
    ];
    expect(nowOnTab(list, 2500)?.tabId).toBe(2);
    expect(nowOnTab(list, 2000 + NOW_ON_MS + 1)).toBeUndefined();
    expect(nowOnTab([tab({})], 0)).toBeUndefined();
  });
});
