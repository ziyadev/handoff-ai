import { beforeEach, expect, mock, test } from "bun:test";
import { FakeDb } from "./fake-db";

// orchestratorDecisions.recent: an orchestrator's decisions merged from
// signal routing, its timeline rows and noted thread decisions, newest
// first, scoped to the viewer's workspace.

const ORG = "org_1";
const OTHER_ORG = "org_2";

let viewerOrg: string | null = ORG;

const active = () =>
  viewerOrg
    ? {
        userId: "user_1",
        access: { organization: { id: viewerOrg } },
        permissions: {},
        isFallback: false,
      }
    : null;
const noAccess = () => Promise.reject(new Error("not used by these tests"));

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: noAccess,
  requirePermission: noAccess,
}));

const { recent } = await import("../convex/orchestratorDecisions");

interface DecisionRow {
  at: number;
  detail?: string;
  id: string;
  kind: string;
  outcome?: { label: string; tone: string };
  prUrl?: string;
  signalId?: string;
  summary: string;
  thread?: { key: string; title: string };
}

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
let db: FakeDb;
const run = async (args: Record<string, unknown>) =>
  (await (recent as unknown as { _handler: Handler })._handler(
    { db },
    args
  )) as DecisionRow[];

const orchestrator = (organizationId: string, slug: string) =>
  db.insert("orchestrators", {
    organizationId,
    slug,
    name: slug === "handoff" ? "Handoff" : "Security",
  });

const agent = (
  forThread: string,
  fields: {
    key: string;
    kind: "orchestrator" | "worker";
    name: string;
    orchestratorId: string;
    sessionId?: string;
    status?: string;
  }
) =>
  db.insert("threadAgents", {
    threadId: forThread,
    organizationId: ORG,
    roleLabel: "",
    modelId: "m",
    costUsd: 0,
    status: "working",
    ...fields,
  });

const activity = (forThread: string, fields: Record<string, unknown>) =>
  db.insert("threadActivities", {
    threadId: forThread,
    organizationId: ORG,
    ...fields,
  });

let lead: string;
let security: string;
let thread: string;

beforeEach(async () => {
  db = new FakeDb();
  viewerOrg = ORG;
  lead = await orchestrator(ORG, "handoff");
  security = await orchestrator(ORG, "security");
  thread = await db.insert("threads", {
    organizationId: ORG,
    number: 12,
    title: "Checkout 500s",
    leadOrchestratorId: lead,
    decisions: [
      {
        key: "ci_scope",
        text: "lint is out of scope",
        byKey: "handoff",
        at: 70,
      },
      { key: "other", text: "by a person", byKey: "user:u1", at: 71 },
    ],
  });
  await agent(thread, {
    key: "handoff",
    kind: "orchestrator",
    name: "Handoff",
    orchestratorId: lead,
  });
  await agent(thread, {
    key: "fixer",
    kind: "worker",
    name: "Fixer",
    orchestratorId: lead,
    status: "done",
  });
  await agent(thread, {
    key: "security",
    kind: "orchestrator",
    name: "Security",
    orchestratorId: security,
  });
});

test("merges timeline rows, noted decisions and signal routing, newest first", async () => {
  await activity(thread, {
    type: "delegation",
    at: 10,
    authorKey: "handoff",
    fromId: "handoff",
    toId: "fixer",
    task: "Default the null currency",
  });
  await activity(thread, {
    type: "handoff",
    at: 20,
    authorKey: "handoff",
    fromId: "handoff",
    toId: "security",
    reason: "Touches payments",
    budget: 3,
    scope: [],
    task: "Audit",
  });
  await activity(thread, {
    type: "approval",
    at: 30,
    authorKey: "handoff",
    authorId: "handoff",
    question: "Open the PR?",
    detail: "",
    state: "approved",
  });
  await activity(thread, {
    type: "pr",
    at: 40,
    authorKey: "fixer",
    authorId: "fixer",
    number: 482,
    title: "Default currency",
    url: "https://github.com/acme/shop/pull/482",
    state: "open",
    additions: 1,
    deletions: 0,
    files: 1,
    branch: "b",
    checks: { state: "passing" },
  });
  await activity(thread, {
    type: "event",
    at: 50,
    authorKey: "handoff",
    actorId: "handoff",
    kind: "status",
    text: "merged PR #482",
  });
  await activity(thread, {
    type: "event",
    at: 60,
    kind: "escalated",
    text: "Two worker runs failed in a row",
  });
  // Not decisions: a message, and a report written by the specialist.
  await activity(thread, {
    type: "message",
    at: 65,
    authorKey: "handoff",
    authorId: "handoff",
    body: "hi",
  });
  await activity(thread, {
    type: "report",
    at: 66,
    authorKey: "security",
    authorId: "security",
    toId: "handoff",
    summary: "All clear",
    verdict: "clear",
    cost: 1,
    findings: [],
  });
  const signalId = await db.insert("signals", {
    organizationId: ORG,
    lastSeenAt: 80,
    title: "Staging error",
    dispatch: "none",
    decision: {
      kind: "matched",
      orchestratorId: lead,
      action: "ignore",
      decidedAt: 80,
    },
  });
  await db.insert("signals", {
    organizationId: ORG,
    lastSeenAt: 90,
    title: "Someone else's",
    dispatch: "none",
    decision: {
      kind: "matched",
      orchestratorId: security,
      action: "ignore",
      decidedAt: 90,
    },
  });

  const rows = await run({ orchestratorId: lead });
  expect(rows.map((row) => row.kind)).toEqual([
    "ignored",
    "noted",
    "escalated",
    "merged",
    "pr",
    "approval",
    "handed-off",
    "delegated",
  ]);
  const byKind = new Map(rows.map((row) => [row.kind, row]));
  expect(byKind.get("ignored")?.signalId).toBe(signalId);
  expect(byKind.get("delegated")).toMatchObject({
    summary: "Delegated to Fixer",
    detail: "Default the null currency",
    outcome: { label: "Done", tone: "success" },
    thread: { key: "HND-12", title: "Checkout 500s" },
  });
  expect(byKind.get("handed-off")?.summary).toBe("Handed off to Security");
  expect(byKind.get("approval")?.outcome).toEqual({
    label: "Approved",
    tone: "success",
  });
  expect(byKind.get("pr")?.prUrl).toBe("https://github.com/acme/shop/pull/482");
  expect(byKind.get("merged")?.summary).toBe("Merged PR #482");

  const specialist = await run({ orchestratorId: security });
  expect(specialist.map((row) => [row.kind, row.summary])).toEqual([
    ["ignored", "Ignored a signal"],
    ["reported", "Reported back to Handoff"],
  ]);
});

test("respects the limit", async () => {
  await Promise.all(
    [1, 2, 3, 4].map((at) =>
      activity(thread, {
        type: "delegation",
        at,
        authorKey: "handoff",
        fromId: "handoff",
        toId: "fixer",
        task: `task ${at}`,
      })
    )
  );
  const rows = await run({ orchestratorId: lead, limit: 2 });
  expect(rows.map((row) => row.at)).toEqual([70, 4]);
});

test("a delegation whose worker was stopped before it reported shows Stopped, not Done", async () => {
  const session = (fields: Record<string, unknown>) =>
    db.insert("sessions", {
      organizationId: ORG,
      threadId: thread,
      state: "finished",
      endReason: "stopped",
      ...fields,
    });
  const cut = await session({ agentKey: "cut" });
  const reported = await session({ agentKey: "reported", reportedAt: 5 });
  for (const [key, sessionId] of [
    ["cut", cut],
    ["reported", reported],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: seeding in order.
    await agent(thread, {
      key,
      kind: "worker",
      name: key,
      orchestratorId: lead,
      status: "done",
      sessionId,
    });
    await activity(thread, {
      type: "delegation",
      at: key === "cut" ? 10 : 20,
      authorKey: "handoff",
      fromId: "handoff",
      toId: key,
      task: `task for ${key}`,
    });
  }
  const rows = await run({ orchestratorId: lead });
  const outcomeOf = (summary: string) =>
    rows.find((row) => row.summary === summary)?.outcome;
  expect(outcomeOf("Delegated to cut")).toEqual({
    label: "Stopped",
    tone: "neutral",
  });
  expect(outcomeOf("Delegated to reported")).toEqual({
    label: "Done",
    tone: "success",
  });
});

test("returns nothing outside the viewer's workspace or when signed out", async () => {
  await activity(thread, {
    type: "delegation",
    at: 1,
    authorKey: "handoff",
    fromId: "handoff",
    toId: "fixer",
    task: "t",
  });
  viewerOrg = OTHER_ORG;
  expect(await run({ orchestratorId: lead })).toEqual([]);
  viewerOrg = null;
  expect(await run({ orchestratorId: lead })).toEqual([]);
});
