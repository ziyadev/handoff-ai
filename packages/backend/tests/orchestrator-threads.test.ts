import { beforeEach, expect, mock, test } from "bun:test";
import { FakeDb } from "./fake-db";

// orchestratorThreads.threadIds: the threads a specialist joined (its
// "orchestrator" threadAgents rows), scoped to the viewer's workspace.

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

const { threadIds } = await import("../convex/orchestratorThreads");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
let db: FakeDb;
const run = async (orchestratorId: string) =>
  (await (threadIds as unknown as { _handler: Handler })._handler(
    { db },
    { orchestratorId }
  )) as string[];

let lead: string;
let specialist: string;
let joined: string;
let leadOnly: string;

const thread = (title: string, leadOrchestratorId: string) =>
  db.insert("threads", {
    organizationId: ORG,
    title,
    leadOrchestratorId,
  });

const join = (threadId: string, orchestratorId: string) =>
  db.insert("threadAgents", {
    threadId,
    organizationId: ORG,
    kind: "orchestrator",
    key: `orch:${orchestratorId}`,
    name: "Orchestrator",
    roleLabel: "",
    modelId: "m",
    costUsd: 0,
    status: "idle",
    orchestratorId,
  });

beforeEach(async () => {
  viewerOrg = ORG;
  db = new FakeDb();
  lead = await db.insert("orchestrators", {
    organizationId: ORG,
    slug: "handoff",
    name: "Handoff",
  });
  specialist = await db.insert("orchestrators", {
    organizationId: ORG,
    slug: "security",
    name: "Security",
  });
  joined = await thread("Joined", lead);
  leadOnly = await thread("Lead only", lead);
  await join(joined, lead);
  await join(leadOnly, lead);
  await join(joined, specialist);
  // A second membership on the same thread is listed once.
  await join(joined, specialist);
});

test("a specialist sees only the threads it joined", async () => {
  const ids = await run(specialist);
  expect(ids).toEqual([joined]);
  expect(ids).not.toContain(leadOnly);
});

test("worker rows don't count as the orchestrator joining", async () => {
  const other = await thread("Worker only", lead);
  await db.insert("threadAgents", {
    threadId: other,
    organizationId: ORG,
    kind: "worker",
    key: "worker:1",
    name: "Fixer",
    roleLabel: "Fixer",
    modelId: "m",
    costUsd: 0,
    status: "idle",
    orchestratorId: specialist,
  });
  expect(await run(specialist)).toEqual([joined]);
});

test("another workspace gets nothing", async () => {
  viewerOrg = OTHER_ORG;
  expect(await run(specialist)).toEqual([]);
});

test("no active workspace gets nothing", async () => {
  viewerOrg = null;
  expect(await run(specialist)).toEqual([]);
});
