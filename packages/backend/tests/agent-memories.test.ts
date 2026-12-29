import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// What agents remember (agentMemoryModel.ts, agentMemories.ts): the
// remember / forget tools, the limits, the prompt block every run carries,
// and Undo through the agent's history. Handlers run against the in-memory
// db like agent-files.test.ts.

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => {
    throw new ConvexError("No active workspace.");
  },
  requirePermission: () => {
    throw new ConvexError("No active workspace.");
  },
}));

process.env.CONVEX_SITE_URL = "http://127.0.0.1:3211";
process.env.SITE_URL = "http://localhost:4000";

const memories = await import("../convex/agentMemories");
const agentFiles = await import("../convex/agentFiles");
const model = await import("../convex/agentMemoryModel");
const fileModel = await import("../convex/agentFileModel");
const { ensureTeam } = await import("../convex/teamSeed");
const { buildFileTools } = await import("../convex/agentFileTools");
const { newTurnState } = await import("../convex/orchestratorTools");
const { brainSection } = await import("../convex/orchestratorPrompt");
const { WORKER_TOOL_NAMES } = await import("../convex/handoffTools/worker");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };
interface Result {
  activityId: string | null;
  note: string;
}

const ORG = "org_1";
const ADMIN = "user_admin";
const GYM = "The gym closes at 10pm";

let db: FakeDb;
let inner: Record<string, unknown>;

const handler = (fn: unknown): Handler =>
  (fn as { _handler: Handler })._handler;

const MODULES: Record<string, Record<string, unknown>> = {
  agentFiles,
  agentMemories: memories,
};

const route = (ref: unknown, args: Record<string, unknown>) => {
  const name = getFunctionName(ref as never);
  const [module, fn] = name.split(":");
  const target = module ? MODULES[module] : undefined;
  if (!(target && fn)) {
    throw new Error(`Unexpected call ${name}`);
  }
  return handler(target[fn])(inner, args);
};

const rows = (table: string) => structuredClone(db.rows(table)) as Row[];

let teamId: string;
let roleId: string;
let otherRoleId: string;
let chatId: string;
let taskId: string;

const insertThread = async (fields: Record<string, unknown>) =>
  (await db.insert("threads", {
    organizationId: ORG,
    number: 7,
    title: "Front desk",
    status: "progress",
    attention: "none",
    source: { kind: "manual", label: "Manual" },
    leadOrchestratorId: teamId,
    costUsd: 0,
    orchestrator: { running: false, pendingWakes: 0 },
    humanUserIds: [],
    createdAt: 1,
    updatedAt: 1,
    ...fields,
  })) as string;

/** The role a chat talks to (a persona turn): the agent itself. */
const persona = () => ({
  kind: "orchestrator" as const,
  threadId: chatId,
  actorKey: "front-desk",
});

/** The team's lead on a task thread. */
const lead = () => ({
  kind: "orchestrator" as const,
  threadId: taskId,
  actorKey: "handoff",
});

const remember = (actor: unknown, args: Record<string, unknown>) =>
  handler(memories.rememberForAgent)(inner, {
    actor,
    ...args,
  }) as Promise<Result>;
const forget = (actor: unknown, memory: string) =>
  handler(memories.forgetForAgent)(inner, { actor, memory }) as Promise<Result>;

const live = () => rows("agentMemories").filter((row) => !row.deletedAt);
const memoryChanges = () =>
  rows("agentFileChanges").filter((row) => row.path === model.MEMORY_PATH);
const adminActor = { organizationId: ORG, userId: ADMIN };

beforeEach(async () => {
  db = new FakeDb();
  inner = {
    db,
    runQuery: route,
    runMutation: route,
    scheduler: { runAfter: () => Promise.resolve("scheduled") },
  };
  await ensureTeam(inner as never, ORG, ADMIN);
  const team = rows("orchestrators").find((row) => row.isLead) as Row;
  teamId = team._id;
  const template = rows("agentRoles")[0] as Row;
  const { _id, _creationTime, ...fields } = template;
  roleId = (await db.insert("agentRoles", {
    ...fields,
    slug: "front-desk",
    name: "Front Desk",
    orchestratorId: teamId,
  })) as string;
  otherRoleId = (await db.insert("agentRoles", {
    ...fields,
    slug: "trainer",
    name: "Trainer",
    orchestratorId: teamId,
  })) as string;
  chatId = await insertThread({ kind: "chat", chatRoleId: roleId });
  taskId = await insertThread({ number: 8 });
});

describe("memory text and the prompt block", () => {
  test("text is one trimmed line within the limit", () => {
    expect(model.checkMemoryText("  The gym\n closes at 10pm  ")).toBe(GYM);
    expect(() => model.checkMemoryText("   ")).toThrow("Write what");
    expect(() =>
      model.checkMemoryText("x".repeat(model.MEMORY_TEXT_MAX + 1))
    ).toThrow("too long");
    expect(
      model.checkMemoryText("x".repeat(model.MEMORY_TEXT_MAX))
    ).toHaveLength(model.MEMORY_TEXT_MAX);
  });

  test("findMemory: id, exact text, a unique part; refuses none or several", () => {
    const entries = [
      { _id: "m1", text: GYM },
      { _id: "m2", text: "Invoices go in /Accounting" },
      { _id: "m3", text: "Invoices are due on the 5th" },
    ];
    expect(model.findMemory(entries, "m2")._id).toBe("m2");
    expect(model.findMemory(entries, "the GYM closes at 10pm.")._id).toBe("m1");
    expect(model.findMemory(entries, "/accounting")._id).toBe("m2");
    expect(() => model.findMemory(entries, "invoices")).toThrow(
      "Several memories match"
    );
    expect(() => model.findMemory(entries, "parking")).toThrow("Nothing");
  });

  test("the block lists its own entries first, marks the team's, and stays within its budget", () => {
    expect(model.buildMemoryBlock([])).toBe("");
    const block = model.buildMemoryBlock([
      { scope: "team", text: "Members get a friendly tone" },
      { scope: "agent", text: GYM },
    ]);
    const lines = block.split("\n");
    expect(lines[0]).toStartWith("What you remember");
    expect(lines[1]).toBe(`- ${GYM}`);
    expect(lines[2]).toBe("- Members get a friendly tone (team)");

    const many = Array.from({ length: 40 }, (_, index) => ({
      scope: "agent" as const,
      text: `Fact number ${index}: ${"detail ".repeat(30)}`,
    }));
    const bounded = model.buildMemoryBlock(many);
    expect(bounded.length).toBeLessThanOrEqual(model.MEMORY_PROMPT_MAX);
    expect(bounded).toContain("more not shown");
    const tight = model.buildMemoryBlock(many, 600);
    expect(tight.length).toBeLessThanOrEqual(600);
  });
});

describe("remember and forget", () => {
  test("an agent remembers for itself: a record, a history row and a Remembered line", async () => {
    const result = await remember(persona(), { text: `  ${GYM} ` });
    expect(result.note).toContain(`Remembered: ${GYM}`);
    expect(live()).toMatchObject([
      {
        scope: "agent",
        roleId,
        teamId,
        text: GYM,
        sourceThreadId: chatId,
        createdBy: "agent:front-desk",
        revision: 1,
      },
    ]);
    expect(memoryChanges()).toMatchObject([
      {
        ownerKind: "role",
        ownerId: roleId,
        self: true,
        op: "write",
        before: "",
        after: GYM,
        label: `Remembered: ${GYM}`,
      },
    ]);
    const line = rows("threadActivities").find((row) => row.kind === "memory");
    expect(line).toMatchObject({
      threadId: chatId,
      text: `Remembered: ${GYM}`,
      actorId: "front-desk",
    });
    expect(result.activityId).toBe(line?._id as string);
  });

  test("the same fact twice is one entry; shared goes to the team; the lead writes the team's", async () => {
    await remember(persona(), { text: GYM });
    const again = await remember(persona(), {
      text: "the gym closes at 10PM.",
    });
    expect(again.note).toContain("already remember");
    await remember(persona(), {
      text: "Reply to members in a friendly tone",
      shared: true,
    });
    await remember(lead(), { text: "Invoices go in /Accounting" });
    expect(
      live().map((row) => [row.scope, row.text, row.roleId ?? null])
    ).toEqual([
      ["agent", GYM, roleId],
      ["team", "Reply to members in a friendly tone", null],
      ["team", "Invoices go in /Accounting", null],
    ]);
  });

  test("replaces corrects an entry in place; forget drops one", async () => {
    await remember(persona(), { text: GYM });
    const fixed = await remember(persona(), {
      text: "The gym closes at 11pm",
      replaces: "gym closes",
    });
    expect(fixed.note).toContain("Updated memory: The gym closes at 11pm");
    expect(live()).toMatchObject([
      { text: "The gym closes at 11pm", revision: 2 },
    ]);
    const gone = await forget(persona(), "The gym closes at 11pm");
    expect(gone.note).toContain("Forgot: The gym closes at 11pm");
    expect(live()).toHaveLength(0);
    expect(memoryChanges().map((row) => row.op)).toEqual([
      "write",
      "edit",
      "delete",
    ]);
    await expect(forget(persona(), "parking")).rejects.toThrow("Nothing");
  });

  test("an agent sees its team's entries but never another agent's own", async () => {
    await remember(persona(), { text: GYM });
    const trainerChat = await insertThread({
      kind: "chat",
      chatRoleId: otherRoleId,
      number: 9,
    });
    const trainer = {
      ...persona(),
      threadId: trainerChat,
      actorKey: "trainer",
    };
    await expect(forget(trainer, GYM)).rejects.toThrow("Nothing");
    await expect(forget(lead(), GYM)).rejects.toThrow("Nothing");
  });

  test("each agent and team holds at most its cap", async () => {
    for (let index = 0; index < model.AGENT_MEMORY_CAP; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: fills the cap in order.
      await remember(persona(), { text: `Fact ${index}` });
    }
    await expect(remember(persona(), { text: "One more" })).rejects.toThrow(
      "Memory is full"
    );
    // The team's memory has its own room.
    await remember(persona(), { text: "One more", shared: true });
    expect(live()).toHaveLength(model.AGENT_MEMORY_CAP + 1);
  });

  test("Undo puts each change back, and the line says so", async () => {
    await remember(persona(), { text: GYM });
    await remember(persona(), {
      text: "The gym closes at 11pm",
      replaces: GYM,
    });
    const [added, edited] = memoryChanges();
    // The edit is newer: undoing the add first is refused.
    await expect(
      agentFiles.undoChange(inner as never, adminActor, added as never)
    ).rejects.toThrow("changed again since");
    await agentFiles.undoChange(inner as never, adminActor, edited as never);
    expect(live()).toMatchObject([{ text: GYM }]);
    await agentFiles.undoChange(inner as never, adminActor, added as never);
    expect(live()).toHaveLength(0);
    const firstLine = rows("threadActivities").find(
      (row) => row._id === added?.activityId
    );
    expect(firstLine?.text).toBe(`Remembered: ${GYM} (undone)`);

    await remember(persona(), { text: "Towels are at the front desk" });
    await forget(persona(), "towels");
    const removal = memoryChanges().at(-1);
    await agentFiles.undoChange(inner as never, adminActor, removal as never);
    expect(live()).toMatchObject([{ text: "Towels are at the front desk" }]);
  });

  test("a person's change is kept in the history without a thread line", async () => {
    const role = rows("agentRoles").find((row) => row._id === roleId);
    const editor = agentFiles.personEditor(adminActor);
    const { entry } = await memories.addMemory(
      inner as never,
      editor,
      { kind: "role", doc: role } as never,
      { text: GYM, scope: "agent" }
    );
    await memories.editMemory(
      inner as never,
      editor,
      entry,
      "The gym closes at 11pm",
      1
    );
    const fresh = live()[0] as never;
    expect(live()).toMatchObject([
      {
        text: "The gym closes at 11pm",
        revision: 2,
        createdBy: `user:${ADMIN}`,
      },
    ]);
    await expect(
      memories.editMemory(inner as never, editor, fresh, "Older edit", 1)
    ).rejects.toThrow("changed in the meantime");
    expect(
      rows("threadActivities").filter((row) => row.kind === "memory")
    ).toHaveLength(0);
    expect(memoryChanges()).toHaveLength(2);
  });
});

describe("memory in every run", () => {
  test("the prompt's files carry the agent's own and its team's entries; the lead only the team's", async () => {
    await remember(persona(), { text: GYM });
    await remember(lead(), { text: "Invoices go in /Accounting" });
    const role = rows("agentRoles").find((row) => row._id === roleId);
    const team = rows("orchestrators").find((row) => row._id === teamId);
    const roleBrain = await agentFiles.brainOf(
      inner as never,
      {
        kind: "role",
        doc: role,
      } as never
    );
    expect(roleBrain.remembered).toEqual([
      { scope: "agent", text: GYM },
      { scope: "team", text: "Invoices go in /Accounting" },
    ]);
    const leadBrain = await agentFiles.brainOf(
      inner as never,
      {
        kind: "orchestrator",
        doc: team,
      } as never
    );
    expect(leadBrain.remembered).toEqual([
      { scope: "team", text: "Invoices go in /Accounting" },
    ]);
    const prompt = brainSection({
      brain: roleBrain,
      chat: { as: "role" },
    } as never);
    expect(prompt).toContain("What you remember");
    expect(prompt).toContain(`- ${GYM}\n- Invoices go in /Accounting (team)`);
    expect(prompt).toContain("save it right away with remember");
  });

  test("a worker's instructions carry what it remembers", async () => {
    await remember(persona(), { text: GYM });
    const role = rows("agentRoles").find((row) => row._id === roleId);
    const notes = await agentFiles.roleNoteFiles(inner as never, role as never);
    const text = fileModel.workerInstructions("You are Front Desk.", notes);
    expect(text).toContain("What you remember");
    expect(text).toContain(`- ${GYM}`);
    expect(text).toContain("Handoff tool remember");
  });

  test("a worker remembers through its own tool, tied to its run", async () => {
    const sessionId = await db.insert("sessions", {
      organizationId: ORG,
      threadId: taskId,
      roleId,
      agentKey: "front-desk",
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      task: "Answer members",
      state: "running",
      driver: { kind: "agent" },
      costUsd: 0,
      startedAt: 1,
      updatedAt: 1,
    });
    await remember(
      { kind: "worker", threadId: taskId, sessionId, agentKey: "front-desk" },
      { text: GYM }
    );
    expect(live()).toMatchObject([
      { scope: "agent", roleId, sourceSessionId: sessionId },
    ]);
    expect(WORKER_TOOL_NAMES).toContain("remember");
    expect(WORKER_TOOL_NAMES).toContain("forget");
  });

  test("the turn tools offer remember and forget", async () => {
    const turn = newTurnState();
    const tools = buildFileTools(
      { runMutation: route, runQuery: route } as never,
      {
        threadId: chatId,
        turn,
        selfKey: "front-desk",
        describeState: () => Promise.resolve(""),
      } as never
    );
    expect(Object.keys(tools)).toEqual(
      expect.arrayContaining(["remember", "forget"])
    );
    const { execute } = tools.remember as unknown as {
      execute: (input: unknown) => Promise<string>;
    };
    const note = await execute({ text: GYM });
    expect(note).toContain(`Remembered: ${GYM}`);
    expect(turn.toolCalls).toContain("remember");
    // A memory line never becomes the turn's file-change line.
    expect(turn.selfUpdateLineId).toBeUndefined();
  });
});
