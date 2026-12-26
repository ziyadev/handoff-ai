import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb, setLeadTurnRow } from "./fake-db";

// Who a Home chat talks to (chatTargets.ts, chats.setOrchestrator,
// orchestratorChatSwitch.ts): the lead by default, an @mentioned
// orchestrator or agent role for one message, or one picked for the chat.

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";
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
  {
    memberId: "m2",
    userId: SAM,
    role: "member",
    createdAt: 2,
    name: "Sam Ortiz",
    email: "sam@example.com",
    image: null,
  },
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

const chats = await import("../convex/chats");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

const argKeys = (args: unknown) => Object.keys((args ?? {}) as object).sort();

const callRef = (ref: unknown, args: unknown) => {
  if (
    (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
    undefined
  ) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  const keys = argKeys(args).join(",");
  if (keys === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  if (keys === "organizationId,userId") {
    const member = MEMBERS.find(
      (row) => row.userId === (args as { userId: string }).userId
    );
    return Promise.resolve(
      member
        ? { memberId: member.memberId, role: member.role, dynamicRoles: [] }
        : null
    );
  }
  throw new Error(`unexpected call ${getFunctionName(ref as never)}`);
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];
const threadRow = (id: string) =>
  rows("threads").find((row) => row._id === id) as Row;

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

const createChat = async (text = "What's the plan for today?") =>
  (await run<{ chatId: string }>(chats.create, { text })).chatId;

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
    },
  };
  scheduled = [];
  viewer = DANA;
});

const chatSwitch = await import("../convex/orchestratorChatSwitch");
const { chatIntro, CHAT_INSTRUCTIONS } = await import(
  "../convex/orchestratorPrompt"
);
const { isLeadAgent, isSpecialistOf } = await import("../convex/threadModel");

interface Answering {
  agentKey: string | null;
  orchestratorId: string;
  roleId: string | null;
}
interface Got {
  answering: Answering;
  chatWith: unknown;
  replyKey: string | null;
}

const NOW = 1_700_000_000_000;
const lead = () =>
  rows("orchestrators").find((row) => row.isLead === true) as Row;

/** A second orchestrator and an agent role (owned by the lead), plus another workspace's. */
const seedTeam = async () => {
  await createChat("warm up");
  const base = { ...lead() } as Record<string, unknown>;
  base._id = undefined;
  base._creationTime = undefined;
  const scoutOrch = await db.insert("orchestrators", {
    ...base,
    slug: "research",
    name: "Research Lead",
    charter: "Finds things out.",
    isLead: false,
    position: 5,
  });
  const scout = await db.insert("agentRoles", {
    organizationId: ORG,
    slug: "trend-scout",
    name: "Trend Scout",
    purpose: "Spots trends early.",
    instructions: "Always cite sources.",
    orchestratorId: lead()._id,
    harnessId: "claude-code",
    modelId: "sonnet",
    integrationIds: [],
    permission: "read",
    approvals: [],
    createdAt: NOW,
    createdBy: DANA,
    updatedAt: NOW,
    updatedBy: DANA,
  });
  const foreign = await db.insert("orchestrators", {
    ...base,
    organizationId: "org_2",
    slug: "other",
    name: "Other Org",
    isLead: false,
  });
  return { research: scoutOrch, scout, foreign };
};

const lastAgentMessage = () =>
  rows("threadActivities")
    .filter((row) => row.type === "message")
    .at(-1) as Row;

describe("chat targets", () => {
  test("a new chat talks to the lead", async () => {
    const chatId = await createChat();
    const got = await run<Got>(chats.get, { chatId });
    expect(got.chatWith).toBeNull();
    expect(got.answering.orchestratorId).toBe(lead()._id);
    expect(got.answering.roleId).toBeNull();
    expect(got.answering.agentKey).toBe(lead().slug as string);
  });

  test("an @mention answers that message only, then the default is back", async () => {
    const { research } = await seedTeam();
    const chatId = await createChat();
    await run(chats.send, { chatId, text: "@research what's new?" });
    let got = await run<Got>(chats.get, { chatId });
    expect(got.answering.orchestratorId).toBe(research);
    expect(got.answering.agentKey).toBe("research");
    // The wake goes to the chat's lead (now Research Lead), no agent key.
    const wake = rows("orchestratorEvents").at(-1) as Row;
    expect(wake.kind).toBe("human-message");
    expect(wake.agentKey).toBeUndefined();
    const agent = rows("threadAgents").find(
      (row) => row.threadId === chatId && row.key === "research"
    ) as Row;
    expect(agent).toMatchObject({
      kind: "orchestrator",
      orchestratorId: research,
      name: "Research Lead",
      status: "done",
    });
    // Its reply carries its own key (threadOps.postAgentMessage → leadKey).
    const { leadKey } = await import("../convex/threadCore");
    expect(await leadKey(ctx as never, threadRow(chatId) as never)).toBe(
      "research"
    );
    // Who a plain next message reaches (the composer's thinking row): the lead.
    expect(got.replyKey).toBe(lead().slug as string);
    await run(chats.send, { chatId, text: "thanks" });
    got = await run<Got>(chats.get, { chatId });
    expect(got.answering.orchestratorId).toBe(lead()._id);
    expect(got.chatWith).toBeNull();
  });

  test("a turn's replies stay credited to the one it started as", async () => {
    const { research } = await seedTeam();
    const chatId = await createChat();
    await run(chats.send, { chatId, text: "@research what's new?" });
    expect(
      (await run<Got>(chats.get, { chatId })).answering.orchestratorId
    ).toBe(research);
    // The person writes again mid-turn: the chat goes back to Handoff...
    await run(chats.send, { chatId, text: "and also" });
    // ...but Research Lead's turn (scope.speakerKey) still posts as itself.
    const { postAuthorOf } = await import("../convex/orchestratorTools");
    const scope = { speakerKey: "research" } as never;
    expect(postAuthorOf(scope)).toBe("research");
    const { postAgentMessage } = await import("../convex/threadOps");
    await postAgentMessage(
      ctx as never,
      chatId as never,
      "Here's what's new.",
      postAuthorOf(scope)
    );
    expect(lastAgentMessage()).toMatchObject({
      authorKey: "research",
      body: "Here's what's new.",
    });
    // A specialist's own key still wins.
    expect(
      postAuthorOf({ agentKey: "fixer", speakerKey: "research" } as never)
    ).toBe("fixer");
  });

  test("a mention of an agent role makes it answer as a persona of its orchestrator", async () => {
    const { scout } = await seedTeam();
    const chatId = await createChat("@trend-scout what's hot?");
    const chat = threadRow(chatId);
    expect(chat.chatRoleId).toBe(scout);
    expect(chat.leadOrchestratorId).toBe(lead()._id);
    const persona = rows("threadAgents").find(
      (row) => row.threadId === chatId && row.roleId === scout
    ) as Row;
    expect(persona).toMatchObject({
      kind: "orchestrator",
      key: "trend-scout",
      name: "Trend Scout",
      roleLabel: "Agent",
    });
    const handoffRow = rows("threadAgents").find(
      (row) => row.threadId === chatId && row.key === lead().slug
    ) as Row;
    // The persona is the lead row now; Handoff's own row rests (no specialist).
    expect(isLeadAgent(persona as never, chat as never)).toBe(true);
    expect(isLeadAgent(handoffRow as never, chat as never)).toBe(false);
    expect(isSpecialistOf(handoffRow as never, chat as never)).toBe(false);
  });

  test("setOrchestrator switches the whole chat; null goes back to the lead", async () => {
    const { research, scout } = await seedTeam();
    const chatId = await createChat();
    await run(chats.setOrchestrator, {
      chatId,
      target: { kind: "role", roleId: scout },
    });
    let got = await run<Got>(chats.get, { chatId });
    expect(got.chatWith).toEqual({ kind: "role", roleId: scout });
    expect(got.answering.roleId).toBe(scout);
    await run(chats.send, { chatId, text: "and then?" });
    got = await run<Got>(chats.get, { chatId });
    expect(got.answering.roleId).toBe(scout);
    // A one-off mention, then back to the chat's pick (not the lead).
    await run(chats.send, { chatId, text: "@research thoughts?" });
    expect(threadRow(chatId).leadOrchestratorId).toBe(research);
    expect(threadRow(chatId).chatRoleId).toBeUndefined();
    await run(chats.send, { chatId, text: "ok" });
    expect(threadRow(chatId).chatRoleId).toBe(scout);
    // Picking the lead stores no target.
    await run(chats.setOrchestrator, {
      chatId,
      target: { kind: "orchestrator", orchestratorId: lead()._id },
    });
    expect(threadRow(chatId).chatWith).toBeUndefined();
    await run(chats.setOrchestrator, {
      chatId,
      target: { kind: "orchestrator", orchestratorId: research },
    });
    await run(chats.setOrchestrator, { chatId, target: null });
    got = await run<Got>(chats.get, { chatId });
    expect(got.chatWith).toBeNull();
    expect(got.answering.orchestratorId).toBe(lead()._id);
    expect(got.answering.agentKey).toBe(lead().slug as string);
  });

  test("create can start a chat with an agent", async () => {
    const { scout } = await seedTeam();
    const { chatId } = await run<{ chatId: string }>(chats.create, {
      text: "hello",
      talkTo: { kind: "role", roleId: scout },
    });
    const got = await run<Got>(chats.get, { chatId });
    expect(got.chatWith).toEqual({ kind: "role", roleId: scout });
    expect(got.answering.agentKey).toBe("trend-scout");
    expect(rows("orchestratorEvents").at(-1)).toMatchObject({
      kind: "thread-created",
      threadId: chatId,
    });
  });

  test("only the member's own chat and own workspace's orchestrators", async () => {
    const { research, foreign } = await seedTeam();
    const chatId = await createChat();
    expect(
      await errorText(
        run(chats.setOrchestrator, {
          chatId,
          target: { kind: "orchestrator", orchestratorId: foreign },
        })
      )
    ).toBe("That orchestrator isn't available.");
    await db.patch("orchestrators", research, { archivedAt: NOW });
    expect(
      await errorText(
        run(chats.setOrchestrator, {
          chatId,
          target: { kind: "orchestrator", orchestratorId: research },
        })
      )
    ).toBe("That orchestrator isn't available.");
    viewer = SAM;
    expect(
      await errorText(run(chats.setOrchestrator, { chatId, target: null }))
    ).toBe("Chat not found.");
    // Archived ones aren't reached by a mention either.
    viewer = DANA;
    await run(chats.send, { chatId, text: "@research hi" });
    expect(threadRow(chatId).leadOrchestratorId).toBe(lead()._id);
  });

  test("switch_chat_to posts the handover line as the one answering, then switches", async () => {
    await seedTeam();
    const chatId = await createChat();
    const result = await run<{ name: string }>(chatSwitch.switchChatTo, {
      chatId,
      to: "@Trend-Scout",
    });
    expect(result.name).toBe("Trend Scout");
    expect(lastAgentMessage()).toMatchObject({
      body: "Here's Trend Scout.",
      authorKey: lead().slug,
    });
    const got = await run<Got>(chats.get, { chatId });
    expect(got.answering.agentKey).toBe("trend-scout");
    expect(got.chatWith).toMatchObject({ kind: "role" });
    await run(chatSwitch.switchChatTo, {
      chatId,
      to: lead().slug,
      message: "Back to Handoff.",
    });
    expect(lastAgentMessage()).toMatchObject({
      body: "Back to Handoff.",
      authorKey: "trend-scout",
    });
    expect(threadRow(chatId).chatWith).toBeUndefined();
    expect(
      await errorText(run(chatSwitch.switchChatTo, { chatId, to: "nobody" }))
    ).toContain('no orchestrator or agent "nobody"');
    expect(
      await errorText(run(chatSwitch.switchChatTo, { chatId, to: lead().slug }))
    ).toContain("already talks to you");
  });

  test("the handover ends the former speaker's live state; its late steps are dropped", async () => {
    await seedTeam();
    const chatId = await createChat();
    const threadOps = await import("../convex/threadOps");
    const agentRow = (key: string) =>
      rows("threadAgents").find(
        (row) => row.threadId === chatId && row.key === key
      ) as Row;
    const liveRows = () =>
      rows("agentLive").filter((row) => row.threadId === chatId);
    const handoff = lead().slug as string;
    const step = (label: string) => ({
      phase: "tool" as const,
      label,
      at: NOW,
      step: 1,
    });
    // Handoff mid-turn: working, its live step showing.
    await run(threadOps.setLive, {
      threadId: chatId,
      agentKey: handoff,
      live: step("Using switch_chat_to"),
      visible: true,
    });
    expect(agentRow(handoff).status).toBe("working");
    expect(liveRows()).toHaveLength(1);
    await run(chatSwitch.switchChatTo, { chatId, to: "trend-scout" });
    // Same mutation: Handoff rests and its live row is gone.
    expect(agentRow(handoff)).toMatchObject({ status: "done" });
    expect(agentRow(handoff).activity).toBeUndefined();
    expect(liveRows()).toHaveLength(0);
    // Its turn wrapping up afterwards writes nothing, visible or not.
    await run(threadOps.setLive, {
      threadId: chatId,
      agentKey: handoff,
      live: step("Looking up the chat"),
    });
    await run(threadOps.setLive, {
      threadId: chatId,
      agentKey: handoff,
      live: step("Thinking"),
      visible: true,
    });
    await run(threadOps.setDraft, {
      threadId: chatId,
      agentKey: handoff,
      draft: "one more thing",
    });
    expect(liveRows()).toHaveLength(0);
    expect(agentRow(handoff).status).toBe("done");
    // The one answering now still shows its steps.
    await run(threadOps.setLive, {
      threadId: chatId,
      agentKey: "trend-scout",
      live: step("Thinking"),
      visible: true,
    });
    expect(liveRows().map((row) => row.agentKey)).toEqual(["trend-scout"]);
    expect(agentRow("trend-scout").status).toBe("working");
  });

  test("a throttled draft or step landing after the handover or after the turn shows nobody", async () => {
    await seedTeam();
    const chatId = await createChat();
    const threadOps = await import("../convex/threadOps");
    const agentRow = (key: string) =>
      rows("threadAgents").find(
        (row) => row.threadId === chatId && row.key === key
      ) as Row;
    const liveRows = () =>
      rows("agentLive").filter((row) => row.threadId === chatId);
    const handoff = lead().slug as string;
    const turnSeq = 7;
    const running = { running: true, pendingWakes: 0, turnSeq };
    await setLeadTurnRow(db, chatId, running);
    const step = (label: string) => ({
      phase: "thinking" as const,
      label,
      at: NOW,
      step: 1,
    });
    // Handoff's turn reads the thread ("Looking things up" on the web).
    await run(threadOps.setLive, {
      threadId: chatId,
      agentKey: handoff,
      live: step("Reading the thread"),
      visible: true,
      turnSeq,
    });
    expect(liveRows().map((row) => row.agentKey)).toEqual([handoff]);
    await run(chatSwitch.switchChatTo, { chatId, to: "trend-scout" });
    expect(liveRows()).toHaveLength(0);
    // Its throttled writes land after the handover, its turn still running.
    await run(threadOps.setDraft, {
      threadId: chatId,
      agentKey: handoff,
      draft: "Here's Trend",
      turnSeq,
    });
    await run(threadOps.setLive, {
      threadId: chatId,
      agentKey: handoff,
      live: step("Reading the thread"),
      visible: true,
      turnSeq,
    });
    expect(liveRows()).toHaveLength(0);
    expect(agentRow(handoff).status).toBe("done");
    // Its turn ends; Trend Scout's turn (the next message) starts.
    await run(threadOps.setLive, { threadId: chatId, agentKey: handoff });
    await setLeadTurnRow(db, chatId, { ...running, turnSeq: turnSeq + 1 });
    await run(threadOps.setLive, {
      threadId: chatId,
      agentKey: "trend-scout",
      live: step("Reading the thread"),
      visible: true,
      turnSeq: turnSeq + 1,
    });
    // A late write of the ended turn, even from the one answering now,
    // never brings a row back next to the new turn's.
    await run(threadOps.setDraft, {
      threadId: chatId,
      agentKey: handoff,
      draft: "one more thing",
      turnSeq,
    });
    expect(liveRows().map((row) => row.agentKey)).toEqual(["trend-scout"]);
    expect(agentRow(handoff).status).toBe("done");
    expect(agentRow("trend-scout").status).toBe("working");
  });

  test("a step or draft written after its turn ended creates no live row", async () => {
    await seedTeam();
    const chatId = await createChat();
    const threadOps = await import("../convex/threadOps");
    const handoff = lead().slug as string;
    const agentRow = () =>
      rows("threadAgents").find(
        (row) => row.threadId === chatId && row.key === handoff
      ) as Row;
    const liveRows = () =>
      rows("agentLive").filter((row) => row.threadId === chatId);
    await setLeadTurnRow(db, chatId, {
      running: false,
      pendingWakes: 0,
      turnSeq: 3,
    });
    const statusBefore = agentRow().status;
    await run(threadOps.setDraft, {
      threadId: chatId,
      agentKey: handoff,
      draft: "late words",
      turnSeq: 3,
    });
    await run(threadOps.setLive, {
      threadId: chatId,
      agentKey: handoff,
      live: { phase: "tool", label: "Using a tool", at: NOW, step: 4 },
      visible: true,
      turnSeq: 3,
    });
    expect(liveRows()).toHaveLength(0);
    expect(agentRow().status).toBe(statusBefore);
    // The same writes from a turn that runs still show.
    await setLeadTurnRow(db, chatId, {
      running: true,
      pendingWakes: 0,
      turnSeq: 4,
    });
    await run(threadOps.setDraft, {
      threadId: chatId,
      agentKey: handoff,
      draft: "on time",
      turnSeq: 4,
    });
    expect(liveRows()).toHaveLength(1);
    expect(agentRow().status).toBe("working");
  });
});

describe("chat prompt", () => {
  const base = {
    lead: { key: "handoff", name: "Handoff", charter: "Leads.", scope: [] },
  };
  test("Handoff, another orchestrator, or an agent with its instructions", () => {
    expect(chatIntro(base as never)).toContain("You are Handoff");
    expect(
      chatIntro({
        lead: { ...base.lead, name: "Research Lead" },
        chat: { as: "orchestrator", peers: [] },
      } as never)
    ).toContain("You are Research Lead");
    const persona = chatIntro({
      ...base,
      chat: {
        as: "role",
        peers: [],
        persona: {
          name: "Trend Scout",
          purpose: "Spots trends.",
          instructions: "Always cite sources.",
        },
      },
    } as never);
    expect(persona).toContain("You are Trend Scout");
    expect(persona).toContain("Always cite sources.");
    expect(persona).not.toContain("You are Handoff");
    expect(CHAT_INSTRUCTIONS).toContain("switch_chat_to");
    expect(CHAT_INSTRUCTIONS).toContain("Never say you can't connect them");
  });
});
