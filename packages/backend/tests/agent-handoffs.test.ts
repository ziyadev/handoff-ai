import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Agents hand work to each other (agentHandoffModel.ts, agentHandoffs.ts,
// agentHandoffFinish.ts): the guard on its own, then the real mutations and
// tool handlers on a fake db (the model's tool calls are scripted): Sales
// hands a confirmed order to Ops and waits, Ops reports, Sales is woken with
// the result; loops, depth, archived, missing and paused teams are refused
// with plain words; a target task that fails reports back too.

const ORG = "org_1";
const USER = "user_dana";
const MEMBERS = [
  {
    memberId: "m1",
    userId: USER,
    role: "owner",
    createdAt: 1,
    name: "Dana Lee",
    email: "dana@example.com",
    image: null,
  },
];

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

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorContext = await import("../convex/orchestratorContext");
const agentHandoffs = await import("../convex/agentHandoffs");
const { runTool, newTurnState, toolNamesFor } = await import(
  "../convex/orchestratorTools"
);
const { buildTurnContext } = await import("../convex/orchestratorPrompt");
const { createOrchestrator } = await import("../convex/orchestrators");
const { ensureTeam } = await import("../convex/teamSeed");
const { CHAT_DROPPED_TOOLS } = await import("../convex/orchestratorAgent");
const model = await import("../convex/agentHandoffModel");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  orchestratorWake,
  orchestratorContext,
  agentHandoffs,
};

type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;

const handlerOf = (name: string): Handler => {
  const cut = name.lastIndexOf(":");
  const registered = MODULES[name.slice(0, cut)]?.[name.slice(cut + 1)] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

const callRef = (ref: unknown, args: Record<string, unknown>) => {
  let name: string | null = null;
  try {
    name = getFunctionName(ref as never);
  } catch {
    name = null;
  }
  if (name && Object.keys(MODULES).some((key) => name?.startsWith(`${key}:`))) {
    return handlerOf(name)(ctx, args);
  }
  if ((args as { config?: unknown }).config !== undefined) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  return Promise.resolve(MEMBERS);
};

const rows = (table: string) => db.rows(table) as Row[];
const actor = { organizationId: ORG, userId: USER };

beforeEach(async () => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: { runAfter: () => Promise.resolve("job") },
    meta: {
      getTransactionMetrics: () =>
        Promise.resolve({ bytesRead: { remaining: 1e9 } }),
    },
  };
  await ensureTeam(ctx as never, ORG, USER);
});

const makeTeam = async (name: string, charter = `${name} work.`) =>
  await createOrchestrator(ctx as never, actor, {
    name,
    charter,
    icon: "rocket",
    scope: [],
    copyRoleIds: [],
  });

/** A task the team `slug` picks up, the way the composer's pick does. */
const teamTask = async (slug: string, title = "Confirm order #12") => {
  const team = rows("orchestrators").find((row) => row.slug === slug) as Row;
  const created = await threads.createManualThread(ctx as never, actor, {
    title,
    brief: "The customer confirmed order #12: two phone cases.",
    repositoryId: null,
    orchestratorId: team._id as never,
  });
  return created.threadId as string;
};

const scopeFor = (threadId: string, agentKey: string) => ({
  threadId: threadId as never,
  agentKey,
  selfKey: agentKey,
  turn: newTurnState(),
  describeState: () => Promise.resolve(""),
});

const tool = (
  threadId: string,
  agentKey: string,
  name: string,
  input: unknown
) =>
  runTool(
    name as never,
    ctx as never,
    scopeFor(threadId, agentKey) as never,
    input as never
  );

const handOff = (
  threadId: string,
  from: string,
  to: string,
  task = "Ship order #12",
  wait = true
) =>
  tool(threadId, from, "handoff_to_agent", {
    agent: to,
    task,
    context: "Two black phone cases to Dana Lee, 12 King Road, Riyadh.",
    expectedResult: "The tracking number.",
    wait,
  });

const report = (
  threadId: string,
  key: string,
  summary: string,
  verdict: "clear" | "blocked" = "clear"
) =>
  tool(threadId, key, "report", {
    verdict,
    summary,
    findings: [],
    forPerson: summary,
    kind: verdict === "clear" ? "done" : "failed",
    ready: verdict === "clear",
  });

const handoffRows = () =>
  rows("agentHandoffs") as (Row & {
    chain: string[];
    fromThreadId: string;
    result?: { summary: string; verdict?: string };
    status: string;
    toAgentKey: string;
    toThreadId: string;
  })[];

const wakes = (threadId: string, agentKey?: string) =>
  (
    rows("orchestratorEvents") as (Row & {
      agentKey?: string;
      kind: string;
      text: string;
    })[]
  ).filter((row) => row.threadId === threadId && row.agentKey === agentKey);

// ---- the guard (pure) ------------------------------------------------------------

const team = (
  id: string,
  name: string,
  extra: Partial<
    Parameters<typeof model.agentHandoffProblem>[0]["teammates"][number]
  > = {}
) => ({
  _id: id as never,
  name,
  slug: name.toLowerCase(),
  acceptsHandoffs: true,
  isLead: false,
  status: "online" as const,
  ...extra,
});

describe("agentHandoffProblem", () => {
  const sales = team("o:sales", "Sales");
  const ops = team("o:ops", "Ops");
  const shipping = team("o:shipping", "Shipping");
  const names = new Map(
    [sales, ops, shipping].map((row) => [row._id, row.name] as const)
  );
  const base = {
    chain: [sales._id],
    names,
    openFromThread: 0,
    sourceId: sales._id,
    target: ops,
    teammates: [ops, shipping],
    wanted: "ops",
  };

  test("a real teammate is fine", () => {
    expect(model.agentHandoffProblem(base)).toBeNull();
  });

  test("missing, archived, lead, closed and paused teams name the real teammates", () => {
    const missing = model.agentHandoffProblem({
      ...base,
      target: null,
      wanted: "warehouse",
    });
    expect(missing).toContain('no teammate called "warehouse"');
    expect(missing).toContain("Ops (ops), Shipping (shipping)");
    expect(
      model.agentHandoffProblem({
        ...base,
        target: { ...ops, archivedAt: 1 },
      })
    ).toContain("Ops is archived");
    expect(
      model.agentHandoffProblem({
        ...base,
        target: team("o:lead", "Handoff", { isLead: true }),
      })
    ).toContain("leads every task");
    expect(
      model.agentHandoffProblem({
        ...base,
        target: { ...ops, acceptsHandoffs: false },
      })
    ).toContain("doesn't take hand-offs");
    expect(
      model.agentHandoffProblem({
        ...base,
        target: { ...ops, status: "paused" },
      })
    ).toContain("is paused");
    expect(
      model.agentHandoffProblem({ ...base, target: sales, wanted: "sales" })
    ).toContain("yourself");
    expect(
      model.agentHandoffProblem({ ...base, target: null, teammates: [] })
    ).toContain("No teammate takes hand-offs");
  });

  test("handing back up the chain is a loop, shown as a path", () => {
    const problem = model.agentHandoffProblem({
      ...base,
      chain: [sales._id, ops._id, shipping._id],
      sourceId: shipping._id,
      target: sales,
      wanted: "sales",
    });
    expect(problem).toContain("makes a loop (Sales → Ops → Shipping → Sales)");
  });

  test("the chain is capped, and so are open hand-offs", () => {
    const deep = model.agentHandoffProblem({
      ...base,
      chain: ["o:a", "o:b", "o:c", "o:d"] as never,
      target: ops,
    });
    expect(deep).toContain("too long");
    expect(
      model.agentHandoffProblem({
        ...base,
        openFromThread: model.MAX_OPEN_AGENT_HANDOFFS,
      })
    ).toContain("hand-offs working");
  });

  test("findTeam matches handle, name, @handle and id, active first", () => {
    const old = { ...ops, _id: "o:old" as never, archivedAt: 5 };
    expect(model.findTeam([old, ops], "@OPS")?._id).toBe(ops._id);
    expect(model.findTeam([old, ops], "Ops")?._id).toBe(ops._id);
    expect(model.findTeam([old], "ops")?._id).toBe("o:old" as never);
    expect(model.findTeam([ops], "o:ops")?._id).toBe(ops._id);
    expect(model.findTeam([ops], "  ")).toBeNull();
  });

  test("nextChain keeps the order and never repeats a team", () => {
    expect(model.nextChain(null, null, sales._id)).toEqual([sales._id]);
    expect(model.nextChain([sales._id], ops._id, ops._id)).toEqual([
      sales._id,
      ops._id,
    ]);
    // Another agent on Ops's task hands on: Ops still counts as upstream.
    expect(model.nextChain([sales._id], ops._id, shipping._id)).toEqual([
      sales._id,
      ops._id,
      shipping._id,
    ]);
  });
});

// ---- the real flow -------------------------------------------------------------------

describe("handoff_to_agent", () => {
  test("Sales hands Ops the order, waits, and is woken with Ops's result", async () => {
    const sales = await makeTeam("Sales");
    const ops = await makeTeam("Ops", "Ships orders.");
    const source = await teamTask(sales.slug);

    // The tool is offered to leads and teams, never in a chat.
    expect(toolNamesFor(true)).toContain("handoff_to_agent");
    expect(toolNamesFor(false)).toContain("handoff_to_agent");
    expect(CHAT_DROPPED_TOOLS.has("handoff_to_agent")).toBe(true);

    // Sales's context lists the real teammates.
    const setup = (await handlerOf("orchestratorContext:load")(ctx, {
      threadId: source,
      now: Date.now(),
      agentKey: sales.slug,
    })) as { context: Parameters<typeof buildTurnContext>[0] };
    const prompt = buildTurnContext(setup.context);
    expect(prompt).toContain("Teammates you can hand work to");
    expect(prompt).toContain("- ops (Ops): Ships orders.");

    const result = await handOff(source, sales.slug, ops.slug);
    expect(result).toMatchObject({ ok: true });
    const [row] = handoffRows();
    expect(row).toMatchObject({
      fromThreadId: source,
      status: "working",
      chain: [sales.id],
    });
    // A task for Ops, linked both ways, picked up by Ops's own agent.
    const target = rows("threads").find(
      (r) => r._id === row?.toThreadId
    ) as Row & {
      title: string;
      kind: string;
    };
    expect(target.title).toBe("Ship order #12");
    expect(target.kind).not.toBe("chat");
    const opsAgent = rows("threadAgents").find(
      (r) => r.threadId === target._id && r.orchestratorId === ops.id
    ) as Row & { key: string; status: string };
    expect(opsAgent.status).toBe("working");
    expect(row?.toAgentKey).toBe(opsAgent.key);
    const brief = wakes(target._id, opsAgent.key).at(-1)?.text ?? "";
    expect(brief).toContain("Ship order #12");
    expect(brief).toContain("12 King Road");
    expect(brief).toContain("Send back: The tracking number.");
    const links = rows("threadLinks").filter((r) => r.kind === "task");
    expect(links.map((r) => r.threadId).sort()).toEqual(
      [source, target._id].sort()
    );

    // Sales may wait on it now.
    const waited = await tool(source, sales.slug, "wait", {
      on: "handoff",
      reason: "Ops to ship",
    });
    expect(waited).toMatchObject({ ok: true, on: "handoff" });

    // The live chain for the thread page, from either side.
    const chainOf = async (threadId: string) =>
      (await (agentHandoffs.chain as unknown as { _handler: Handler })._handler(
        ctx,
        { threadId }
      )) as { from: { name: string }; status: string; to: { name: string } }[];
    expect(await chainOf(source)).toMatchObject([
      { from: { name: "Sales" }, to: { name: "Ops" }, status: "working" },
    ]);
    expect(await chainOf(target._id)).toHaveLength(1);

    // Ops reports: the result goes back to Sales, which wakes with it.
    const before = wakes(source, sales.slug).length;
    expect(
      await report(target._id, opsAgent.key, "Shipped: tracking RX123.")
    ).toMatchObject({ ok: true });
    expect(handoffRows()[0]).toMatchObject({
      status: "done",
      result: { summary: "Shipped: tracking RX123.", verdict: "clear" },
    });
    const wake = wakes(source, sales.slug).slice(before);
    expect(wake.map((r) => r.kind)).toEqual(["handoff-result"]);
    expect(wake[0]?.text).toContain('Ops (HND-2) finished "Ship order #12"');
    expect(wake[0]?.text).toContain("RX123");
    expect((await chainOf(source))[0]?.status).toBe("done");
    // Nothing more to wait on.
    expect(
      await tool(source, sales.slug, "wait", { on: "handoff", reason: "x" })
    ).toMatchObject({ ok: false });
    // And Sales's next context shows the result.
    const after = (await handlerOf("orchestratorContext:load")(ctx, {
      threadId: source,
      now: Date.now(),
      agentKey: sales.slug,
    })) as { context: Parameters<typeof buildTurnContext>[0] };
    expect(buildTurnContext(after.context)).toContain(
      'Ops, HND-2: "Ship order #12" — Done: Shipped: tracking RX123.'
    );
  });

  test("loops are refused across tasks, and the chain is capped", async () => {
    const sales = await makeTeam("Sales");
    const ops = await makeTeam("Ops");
    const shipping = await makeTeam("Shipping");
    const billing = await makeTeam("Billing");
    const extra = await makeTeam("Extra");
    const source = await teamTask(sales.slug);
    await handOff(source, sales.slug, ops.slug);
    const opsTask = handoffRows()[0]?.toThreadId as string;
    const opsKey = handoffRows()[0]?.toAgentKey as string;

    const back = await handOff(opsTask, opsKey, sales.slug, "Confirm again");
    expect(back).toMatchObject({ ok: false });
    expect((back as { error: string }).error).toContain(
      "makes a loop (Sales → Ops → Sales)"
    );

    expect(
      await handOff(opsTask, opsKey, shipping.slug, "Pack it")
    ).toMatchObject({ ok: true });
    const shipRow = handoffRows().find((r) => r.fromThreadId === opsTask);
    const shipTask = shipRow?.toThreadId as string;
    const shipKey = shipRow?.toAgentKey as string;
    expect(shipRow?.chain).toEqual([sales.id, ops.id]);
    const loop = await handOff(shipTask, shipKey, sales.slug, "Ask Sales");
    expect((loop as { error: string }).error).toContain(
      "Sales → Ops → Shipping → Sales"
    );
    // Four teams is the longest chain.
    expect(
      await handOff(shipTask, shipKey, billing.slug, "Invoice it")
    ).toMatchObject({ ok: true });
    const billRow = handoffRows().find((r) => r.fromThreadId === shipTask);
    const tooDeep = await handOff(
      billRow?.toThreadId as string,
      billRow?.toAgentKey as string,
      extra.slug,
      "One more"
    );
    expect((tooDeep as { error: string }).error).toContain("too long");
    // Nothing was opened for the refused ones.
    expect(handoffRows()).toHaveLength(3);
  });

  test("archived, missing and paused teams give clear errors", async () => {
    const sales = await makeTeam("Sales");
    const ops = await makeTeam("Ops");
    const gone = await makeTeam("Warehouse");
    await db.patch("orchestrators", gone.id as never, { archivedAt: 1 });
    await db.patch("orchestrators", ops.id as never, { status: "paused" });
    const source = await teamTask(sales.slug);
    const archived = await handOff(source, sales.slug, "warehouse");
    expect((archived as { error: string }).error).toContain(
      "Warehouse is archived"
    );
    const missing = await handOff(source, sales.slug, "accounting");
    expect((missing as { error: string }).error).toContain(
      'no teammate called "accounting"'
    );
    const paused = await handOff(source, sales.slug, ops.slug);
    expect((paused as { error: string }).error).toContain("Ops is paused");
    expect(handoffRows()).toHaveLength(0);
  });

  test("a target task that fails before reporting tells the source", async () => {
    const sales = await makeTeam("Sales");
    const ops = await makeTeam("Ops");
    const source = await teamTask(sales.slug);
    await handOff(source, sales.slug, ops.slug);
    const target = rows("threads").find(
      (r) => r._id === handoffRows()[0]?.toThreadId
    ) as never;
    await threadOps.setThreadStatus(ctx as never, target, "failed", undefined);
    expect(handoffRows()[0]?.status).toBe("failed");
    expect(wakes(source, sales.slug).at(-1)).toMatchObject({
      kind: "handoff-result",
    });
  });

  test("without wait, the result is recorded but nobody is woken", async () => {
    const sales = await makeTeam("Sales");
    const ops = await makeTeam("Ops");
    const source = await teamTask(sales.slug);
    await handOff(source, sales.slug, ops.slug, "Ship order #13", false);
    const [row] = handoffRows();
    const before = wakes(source, sales.slug).length;
    await report(row?.toThreadId as string, row?.toAgentKey as string, "Sent.");
    expect(handoffRows()[0]?.status).toBe("done");
    expect(wakes(source, sales.slug)).toHaveLength(before);
  });
  test("cancelling a task cancels the work it handed on, down the chain", async () => {
    const sales = await makeTeam("Sales");
    const ops = await makeTeam("Ops");
    const shipping = await makeTeam("Shipping");
    const source = await teamTask(sales.slug);
    await handOff(source, sales.slug, ops.slug);
    const [opsRow] = handoffRows();
    await handOff(
      opsRow?.toThreadId as string,
      opsRow?.toAgentKey as string,
      shipping.slug,
      "Pack it"
    );
    const statusOf = (id: string) =>
      (rows("threads").find((r) => r._id === id) as Row & { status: string })
        .status;
    const packTask = handoffRows()[1]?.toThreadId as string;
    expect(statusOf(packTask)).toBe("todo");

    const sourceRow = rows("threads").find((r) => r._id === source) as never;
    await threads.moveThreadStatus(
      ctx as never,
      actor as never,
      sourceRow,
      "cancelled"
    );

    // Ops's task and the Shipping task it opened stop too.
    expect(statusOf(opsRow?.toThreadId as string)).toBe("cancelled");
    expect(statusOf(packTask)).toBe("cancelled");
    expect(handoffRows().map((r) => r.status)).toEqual([
      "cancelled",
      "cancelled",
    ]);
    const said = (
      rows("threadActivities") as (Row & { text?: string })[]
    ).filter(
      (r) => r.threadId === packTask && r.text?.includes("was cancelled")
    );
    expect(said.length).toBeGreaterThan(0);
  });

  test("the hand-off card in the conversation reads the hand-off's live status", async () => {
    const sales = await makeTeam("Sales");
    const ops = await makeTeam("Ops");
    const shipping = await makeTeam("Shipping");
    const cardStatus = (activityId: string) =>
      (agentHandoffs.cardStatus as unknown as { _handler: Handler })._handler(
        ctx,
        { activityId }
      ) as Promise<{ detail?: string; status: string } | null>;
    /** The card posted in `threadId` for the hand-off to its team's agent. */
    const cardIn = (threadId: string) => {
      const row = handoffRows().find((r) => r.toThreadId === threadId);
      const card = (
        rows("threadActivities") as (Row & { toId?: string; type: string })[]
      ).find(
        (r) =>
          r.threadId === threadId &&
          r.type === "handoff" &&
          r.toId === row?.toAgentKey
      );
      expect(card).toBeDefined();
      return card?._id as string;
    };

    // Cancelled: Sales's task is cancelled while Ops works on order #30.
    const source = await teamTask(sales.slug, "Confirm order #30");
    await handOff(source, sales.slug, ops.slug, "Ship order #30");
    const opsTask = handoffRows()[0]?.toThreadId as string;
    const opsCard = cardIn(opsTask);
    expect(await cardStatus(opsCard)).toBeNull();
    const sourceRow = rows("threads").find((r) => r._id === source) as never;
    await threads.moveThreadStatus(
      ctx as never,
      actor as never,
      sourceRow,
      "cancelled"
    );
    expect(await cardStatus(opsCard)).toMatchObject({ status: "cancelled" });

    // Done: Ops reports on another order; the card says Done with the result.
    const second = await teamTask(sales.slug, "Confirm order #31");
    await handOff(second, sales.slug, ops.slug, "Ship order #31");
    const doneRow = handoffRows().find((r) => r.fromThreadId === second);
    const doneCard = cardIn(doneRow?.toThreadId as string);
    await report(
      doneRow?.toThreadId as string,
      doneRow?.toAgentKey as string,
      "Shipped: tracking RX31."
    );
    expect(await cardStatus(doneCard)).toEqual({
      status: "done",
      detail: "Shipped: tracking RX31.",
    });

    // Failed: the target task fails before reporting.
    const third = await teamTask(sales.slug, "Confirm order #32");
    await handOff(third, sales.slug, shipping.slug, "Ship order #32");
    const failedRow = handoffRows().find((r) => r.fromThreadId === third);
    const failedCard = cardIn(failedRow?.toThreadId as string);
    const failedTask = rows("threads").find(
      (r) => r._id === failedRow?.toThreadId
    ) as never;
    await threadOps.setThreadStatus(
      ctx as never,
      failedTask,
      "failed",
      undefined
    );
    expect(await cardStatus(failedCard)).toMatchObject({ status: "failed" });

    // A card with no hand-off between teams follows its task closing.
    const plain = await teamTask(ops.slug, "Count the stock");
    const plainCard = (
      rows("threadActivities") as (Row & { type: string })[]
    ).find((r) => r.threadId === plain && r.type === "handoff")?._id as string;
    expect(await cardStatus(plainCard)).toBeNull();
    const plainRow = rows("threads").find((r) => r._id === plain) as never;
    await threadOps.setThreadStatus(ctx as never, plainRow, "done", undefined);
    expect(await cardStatus(plainCard)).toEqual({ status: "done" });
  });

  test("settledHandoffCard: the hand-off first, then a closed task, else open", () => {
    expect(
      model.settledHandoffCard({
        handoff: { status: "working" },
        taskStatus: "progress",
      })
    ).toBeNull();
    expect(
      model.settledHandoffCard({
        handoff: { status: "cancelled", result: { summary: "Stopped." } },
        taskStatus: "progress",
      })
    ).toEqual({ status: "cancelled", detail: "Stopped." });
    expect(
      model.settledHandoffCard({
        handoff: { status: "working" },
        taskStatus: "cancelled",
      })
    ).toEqual({ status: "cancelled" });
    expect(model.settledHandoffCard({ taskStatus: "review" })).toBeNull();
    expect(model.settledHandoffCard({ taskStatus: undefined })).toBeNull();
  });

  test("a task closed as done leaves work it handed on without waiting running", async () => {
    const sales = await makeTeam("Sales");
    const ops = await makeTeam("Ops");
    const source = await teamTask(sales.slug);
    await handOff(source, sales.slug, ops.slug, "Ship order #14", false);
    const sourceRow = rows("threads").find((r) => r._id === source) as never;
    await threadOps.setThreadStatus(ctx as never, sourceRow, "done", undefined);
    expect(handoffRows()[0]?.status).toBe("working");
  });
});
