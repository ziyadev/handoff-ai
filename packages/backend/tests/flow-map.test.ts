import { beforeEach, describe, expect, mock, test } from "bun:test";
import type {
  FlowAgentInput,
  FlowGraph,
  ThreadFlowInput,
} from "../convex/flowMapModel";
import {
  buildPlanFlow,
  buildThreadFlow,
  classifyTool,
  clipFlow,
  helperStatus,
  roleTools,
  withLiveWork,
} from "../convex/flowMapModel";
import { createTurnProgress } from "../convex/orchestratorProgress";
import { FakeDb } from "./fake-db";

// The flow map (flowMapModel.ts, flowMap.ts): who handed what to whom in a
// task, built only from its records; the live step merged in; a routine's
// and a team's planned flow from their setup. The model on its own, then
// the real queries on a fake db.

const ORG = "org_1";
const JARGON = /orchestrat/iu;
const USER = "user_dana";

const active = () => ({
  userId: USER,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"], agent: ["manage"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const flowMap = await import("../convex/flowMap");
const { ensureTeam } = await import("../convex/teamSeed");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = (fn: unknown, args: Record<string, unknown>) =>
  (fn as { _handler: Handler })._handler(
    ctx,
    args
  ) as Promise<FlowGraph | null>;

const lead: FlowAgentInput = {
  key: "handoff",
  kind: "orchestrator",
  name: "Handoff",
  roleLabel: "Lead",
  status: "working",
};
const helper = (key: string, extra: Partial<FlowAgentInput> = {}) =>
  ({
    key,
    kind: "worker",
    name: key === "writer" ? "Writer" : "Researcher",
    roleLabel: key === "writer" ? "Writes posts" : "Finds facts",
    status: "working",
    delegatedByKey: "handoff",
    sessionId: `sessions:${key}`,
    harnessId: "claude-code",
    ...extra,
  }) satisfies FlowAgentInput;

const baseInput = (over: Partial<ThreadFlowInput> = {}): ThreadFlowInput => ({
  agents: [lead],
  activities: [],
  sessions: [],
  turns: [],
  browserAgents: [],
  outgoing: [],
  request: { at: 1, text: "Post our spring menu" },
  ...over,
});

const ids = (graph: FlowGraph) => graph.nodes.map((item) => item.id);
const edgePairs = (graph: FlowGraph) =>
  graph.edges.map((edge) => `${edge.from} -> ${edge.to}`);
const node = (graph: FlowGraph, id: string) => {
  const found = graph.nodes.find((item) => item.id === id);
  if (!found) {
    throw new Error(`no node ${id}`);
  }
  return found;
};

describe("tools", () => {
  test("calls are named the way people know them", () => {
    expect(classifyTool("browser_navigate")?.kind).toBe("browser");
    expect(classifyTool("mcp__browser__browser_click")?.kind).toBe("browser");
    expect(classifyTool("mcp__stripe__list_charges")).toEqual({
      kind: "service",
      label: "Stripe",
    });
    expect(classifyTool("mcp__my-crm__find")?.label).toBe("My crm");
    expect(classifyTool("create_app")?.label).toBe("Apps");
    expect(classifyTool("Edit")?.kind).toBe("files");
    expect(classifyTool("Bash")?.label).toBe("Commands");
    expect(classifyTool("mcp__desktop__click")?.kind).toBe("computer");
    // Handing work out, waiting and writing to you are not tools.
    expect(classifyTool("delegate")).toBeUndefined();
    expect(classifyTool("post_message")).toBeUndefined();
    expect(classifyTool("mcp__handoff__report_result")).toBeUndefined();
  });

  test("a turn's steps keep the tool each ran", () => {
    const progress = createTurnProgress({ labelFor: (name) => name });
    progress.toolStart("a", "browser_navigate", {});
    progress.toolEnd("a", false);
    progress.toolStart("b", "create_app", {});
    progress.toolEnd("b", false);
    progress.finish();
    expect(progress.snapshot().steps.map((step) => step.tool)).toEqual([
      "browser_navigate",
      "create_app",
    ]);
  });

  test("a helper's planned tools come from its setup", () => {
    const tools = roleTools(
      {
        id: "r",
        name: "Fixer",
        purpose: "Fixes bugs",
        harnessId: "claude-code",
        integrationIds: ["sentry"],
        permission: "open-prs",
        desktopApps: true,
      },
      true
    );
    expect(tools.map((tool) => tool.label)).toEqual([
      "Browser",
      "Sentry",
      "Apps on your computer",
      "Code",
    ]);
  });
});

describe("a task's flow", () => {
  test("no helpers: You → Handoff → the tools it used", () => {
    const graph = buildThreadFlow(
      baseInput({
        agents: [{ ...lead, status: "done" }],
        turns: [
          { agentKey: "handoff", tools: ["browser_navigate", "create_app"] },
          { agentKey: "handoff", tools: ["write_app_records", "post_message"] },
        ],
      })
    );
    expect(ids(graph)).toEqual([
      "you",
      "agent:handoff",
      "tool:browser:Browser",
      "tool:app:Apps",
    ]);
    expect(edgePairs(graph)).toEqual([
      "you -> agent:handoff",
      "agent:handoff -> tool:browser:Browser",
      "agent:handoff -> tool:app:Apps",
    ]);
    expect(graph.edges[0]?.label).toBe("Post our spring menu");
    expect(graph.edges[2]?.label).toBe("Used 2 times");
    expect(node(graph, "agent:handoff").job).not.toMatch(JARGON);
  });

  test("helpers: arrows from who handed the work, statuses, tools and results", () => {
    const graph = buildThreadFlow(
      baseInput({
        agents: [
          lead,
          helper("researcher", { status: "done" }),
          helper("writer"),
        ],
        activities: [
          {
            type: "delegation",
            at: 10,
            fromId: "handoff",
            toId: "researcher",
            task: "Find this season's prices in full detail",
            summary: "Find the prices",
          },
          {
            type: "delegation",
            at: 11,
            fromId: "handoff",
            toId: "writer",
            task: "Write the post",
          },
          {
            type: "update",
            at: 20,
            authorId: "researcher",
            summary: "Prices are on the site: $5.40, $5.10.",
          },
          {
            type: "approval",
            at: 30,
            authorId: "writer",
            question: "Post it on Instagram?",
            state: "pending",
          },
        ],
        sessions: [
          {
            _id: "sessions:researcher",
            agentKey: "researcher",
            state: "finished",
            startedAt: 10,
            endedAt: 19,
            browserSites: ["fern.coffee"],
            toolCalls: ["mcp__browser__browser_navigate", "Read"],
          },
          {
            _id: "sessions:writer",
            agentKey: "writer",
            state: "running",
            startedAt: 11,
            toolCalls: ["mcp__notion__create_page"],
          },
        ],
      })
    );
    expect(edgePairs(graph)).toEqual([
      "you -> agent:handoff",
      "agent:handoff -> agent:researcher",
      "agent:handoff -> agent:writer",
    ]);
    const researcher = node(graph, "agent:researcher");
    expect(researcher.status).toBe("done");
    expect(researcher.handedBack).toBe("Prices are on the site: $5.40, $5.10.");
    expect(researcher.tools.map((tool) => tool.label)).toEqual([
      "Browser",
      "Files",
    ]);
    expect(researcher.tools[0]?.detail).toBe("Opened fern.coffee");
    expect(researcher.sessionId).toBe("sessions:researcher");
    const writer = node(graph, "agent:writer");
    expect(writer.status).toBe("working");
    expect(writer.waitingOn).toBe("Post it on Instagram?");
    expect(writer.tools.map((tool) => tool.label)).toEqual(["Notion"]);
    expect(graph.edges[1]).toMatchObject({
      label: "Find the prices",
      status: "done",
    });
    expect(graph.edges[2]?.status).toBe("active");
    // No tool nodes once helpers did the work.
    expect(graph.nodes.some((item) => item.kind === "tool")).toBe(false);
  });

  test("a team under the lead hands work to its own helper", () => {
    const graph = buildThreadFlow(
      baseInput({
        agents: [
          lead,
          {
            key: "ops",
            kind: "orchestrator",
            name: "Ops",
            roleLabel: "Team lead",
            charter: "Ships orders",
            status: "working",
            delegatedByKey: "handoff",
          },
          helper("researcher", { delegatedByKey: "ops" }),
        ],
        browserAgents: ["", "ops"],
      })
    );
    expect(edgePairs(graph)).toContain("agent:ops -> agent:researcher");
    expect(node(graph, "agent:ops")).toMatchObject({
      kind: "team",
      job: "Ships orders",
    });
    expect(node(graph, "agent:ops").tools[0]?.kind).toBe("browser");
    // The shared tab ("") is anyone's: the lead shows the browser only from
    // its own browser steps, so a helper's browsing isn't put on it.
    expect(node(graph, "agent:handoff").tools).toEqual([]);
  });

  test("Markdown links read as their label", () => {
    expect(clipFlow("Done. Screenshot: [menu.png](/tmp/a/menu.png)", 90)).toBe(
      "Done. Screenshot: menu.png"
    );
    // Cut off upstream before the link closed.
    expect(clipFlow("Done. Screenshot: [menu.png](/tmp/a/scr…", 90)).toBe(
      "Done. Screenshot: menu.png"
    );
  });

  test("a lead between turns waits on the helpers still working", () => {
    const graph = buildThreadFlow(
      baseInput({
        agents: [
          { ...lead, status: "done" },
          helper("researcher"),
          helper("writer", { status: "done" }),
        ],
      })
    );
    expect(node(graph, "agent:handoff")).toMatchObject({
      status: "waiting",
      activity: "Waiting on Researcher",
    });
    expect(graph.edges[0]).toMatchObject({
      from: "you",
      status: "active",
      label: "Post our spring menu",
    });
  });

  test("work handed into other teams' tasks, and work that came from one", () => {
    const graph = buildThreadFlow(
      baseInput({
        incoming: {
          id: "h0",
          teamName: "Sales",
          task: "Ship order #12",
          createdAt: 1,
          threadKey: "HND-3",
        },
        outgoing: [
          {
            id: "h1",
            fromAgentKey: "handoff",
            teamName: "Billing",
            task: "Invoice order #12",
            status: "done",
            result: "Invoice sent",
            createdAt: 5,
            threadKey: "HND-9",
          },
        ],
      })
    );
    expect(ids(graph)).toEqual(["task:h0", "agent:handoff", "task:h1"]);
    expect(node(graph, "task:h1")).toMatchObject({
      handedBack: "Invoice sent",
      status: "done",
      threadKey: "HND-9",
    });
  });

  test("a queued helper is waiting; a failed run failed", () => {
    expect(helperStatus("working", { state: "starting", queuedAt: 3 })).toBe(
      "waiting"
    );
    expect(helperStatus("working", { state: "failed" })).toBe("failed");
    expect(helperStatus("needs-you", { state: "running" })).toBe("needs-you");
    expect(helperStatus("done", { state: "waiting" })).toBe("done");
  });

  test("the live step lights an agent up with the tools it is using", () => {
    const graph = buildThreadFlow(
      baseInput({ agents: [{ ...lead, status: "done" }, helper("writer")] })
    );
    const live = withLiveWork(graph, [
      {
        agentKey: "handoff",
        live: { label: "Opening the browser" },
        work: { steps: [{ tool: "browser_navigate" }, {}] },
      },
    ]);
    expect(node(live, "agent:handoff")).toMatchObject({
      status: "working",
      activity: "Opening the browser",
    });
    expect(node(live, "agent:handoff").tools[0]?.label).toBe("Browser");
    expect(live.edges[0]?.status).toBe("active");
    expect(withLiveWork(graph, [])).toBe(graph);
  });
});

describe("a plan", () => {
  test("trigger → team → helpers and the teams it hands to", () => {
    const graph = buildPlanFlow({
      desktop: false,
      start: { name: "On a schedule", job: "Every Monday at 9:00" },
      team: {
        id: "t1",
        name: "Handoff",
        charter: "",
        isLead: true,
        roles: [
          {
            id: "r1",
            name: "Builder",
            purpose: "Builds and fixes code",
            harnessId: "claude-code",
            integrationIds: [],
            permission: "edit-code",
          },
        ],
      },
      handsTo: [
        {
          id: "t2",
          name: "Ops",
          charter: "Ships orders",
          isLead: false,
          roles: [],
        },
      ],
    });
    expect(graph.mode).toBe("plan");
    expect(edgePairs(graph)).toEqual([
      "start -> team:t1",
      "team:t1 -> role:r1",
      "team:t1 -> team:t2",
    ]);
    expect(graph.nodes.every((item) => item.status === "planned")).toBe(true);
    expect(node(graph, "role:r1").tools[0]?.label).toBe("Files");
  });
});

// ---- The queries on a fake db -------------------------------------------------

let db: FakeDb;
let ctx: Record<string, unknown>;

beforeEach(() => {
  db = new FakeDb();
  ctx = { db };
});

const seedThread = async () => {
  const threadId = await db.insert("threads", {
    organizationId: ORG,
    number: 7,
    title: "Post our spring menu",
    status: "in_progress",
  });
  await db.insert("threadActivities", {
    threadId,
    organizationId: ORG,
    at: 1,
    type: "message",
    authorId: `user:${USER}`,
    authorKey: `user:${USER}`,
    body: "Post our spring menu",
  });
  return threadId;
};

describe("flowMap.forThread", () => {
  test("derives the map from agents, delegations, runs and turns", async () => {
    const threadId = await seedThread();
    const base = {
      threadId,
      organizationId: ORG,
      orchestratorId: "orchestrators:x",
      modelId: "m",
      costUsd: 0,
    };
    await db.insert("threadAgents", {
      ...base,
      key: "handoff",
      kind: "orchestrator",
      name: "Handoff",
      roleLabel: "Lead",
      status: "working",
    });
    const sessionId = await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "writer",
      roleId: "agentRoles:1",
      harnessId: "claude-code",
      modelId: "m",
      task: "Write the post",
      state: "running",
      driver: { kind: "agent" },
      costUsd: 0,
      startedAt: 5,
      updatedAt: 5,
    });
    await db.insert("threadAgents", {
      ...base,
      key: "writer",
      kind: "worker",
      name: "Writer",
      roleLabel: "Writes posts",
      status: "working",
      delegatedByKey: "handoff",
      sessionId,
    });
    await db.insert("sessionItems", {
      sessionId,
      organizationId: ORG,
      seq: 1,
      at: 6,
      type: "tool-call",
      tool: "mcp__browser__browser_navigate",
      command: "https://fern.coffee",
    });
    await db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      at: 4,
      type: "delegation",
      fromId: "handoff",
      toId: "writer",
      task: "Write the post",
    });
    await db.insert("turnWork", {
      threadId,
      agentKey: "handoff",
      startedAt: 2,
      endedAt: 3,
      total: 1,
      steps: [
        {
          label: "Designing the app",
          phase: "tool",
          startedAt: 2,
          endedAt: 3,
          tool: "create_app",
        },
      ],
    });
    const graph = await run(flowMap.forThread, { threadId });
    expect(graph && edgePairs(graph)).toEqual([
      "you -> agent:handoff",
      "agent:handoff -> agent:writer",
    ]);
    expect(graph?.edges[0]?.label).toBe("Post our spring menu");
    expect(graph && node(graph, "agent:handoff").tools[0]?.label).toBe("Apps");
    expect(graph && node(graph, "agent:writer")).toMatchObject({
      status: "working",
      sessionId,
    });
    expect(graph && node(graph, "agent:writer").tools[0]?.label).toBe(
      "Browser"
    );
  });

  test("another workspace's task reads as null", async () => {
    const threadId = await db.insert("threads", { organizationId: "org_2" });
    await db.insert("threadActivities", {
      threadId,
      organizationId: "org_2",
      at: 1,
      type: "message",
      authorId: "user:x",
      body: "hi",
    });
    expect(await run(flowMap.forThread, { threadId })).toBeNull();
  });
});

describe("flowMap.forRoutine / forTeam", () => {
  test("a routine previews its trigger, team and helpers", async () => {
    await ensureTeam(ctx as never, ORG, USER);
    const routineId = await db.insert("routines", {
      organizationId: ORG,
      name: "Weekly post",
      prompt: "Post the menu",
      ownerUserId: USER,
      schedule: { kind: "weekly", days: [1], time: "09:00" },
      when: "Every Monday at 9:00",
      timezone: "UTC",
      status: "active",
      overlap: "skip",
      consecutiveFailures: 0,
      runCount: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    const graph = await run(flowMap.forRoutine, { routineId });
    expect(graph?.mode).toBe("plan");
    expect(graph?.nodes[0]).toMatchObject({
      kind: "start",
      job: "Every Monday at 9:00",
    });
    expect(graph?.nodes[1]?.kind).toBe("lead");
    expect(graph?.nodes.some((item) => item.kind === "helper")).toBe(true);
    expect(graph?.nodes.every((item) => item.status === "planned")).toBe(true);

    const leadTeam = db.rows("orchestrators").find((row) => row.isLead);
    const team = await run(flowMap.forTeam, {
      orchestratorId: leadTeam?._id,
    });
    expect(team?.nodes[0]?.kind).toBe("person");
  });
});
