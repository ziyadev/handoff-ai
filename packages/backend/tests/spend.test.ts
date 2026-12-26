import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Spend and escalations at runtime (budgetModel.ts, orchestratorBudget.ts,
// threadOps.afterCost, inboxNotify escalation routing): informational spend,
// on-call routing and recall policies, and that no cost ever pauses, stops
// or escalates work (there are no budgets). Same harness as
// threads.test.ts: in-memory db, scheduled jobs queued and run by hand.

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";
const MEMBERS = [
  { userId: DANA, role: "owner", name: "Dana Lee" },
  { userId: SAM, role: "member", name: "Sam Ortiz" },
].map((member, index) => ({
  ...member,
  memberId: `m${index}`,
  createdAt: index + 1,
  email: `${member.name.split(" ")[0]?.toLowerCase()}@example.com`,
  image: null,
}));

const active = () => ({
  userId: DANA,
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
const threadOps = await import("../convex/threadOps");
const sessions = await import("../convex/sessions");
const home = await import("../convex/home");
const orchestratorContext = await import("../convex/orchestratorContext");
const inboxEscalation = await import("../convex/inboxEscalation");
const threadSummaries = await import("../convex/threadSummaries");
const teamActivity = await import("../convex/teamActivity");
const { buildTurnState, buildInstructions } = await import(
  "../convex/orchestratorPrompt"
);
const { escalationOn, escalationPrompt, monthKey, onCallFor, recallPolicyOf } =
  await import("../convex/budgetModel");
const orchestrators = await import("../convex/orchestrators");
const { seedFullTeam } = await import("./fixtures/full-team");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };
const MODULES: Record<string, Record<string, unknown>> = {
  threadOps,
  inboxEscalation,
};

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

/** Better Auth's member list; role lists, rate limits and the rest are inert. */
const callRef = (_ref: unknown, args: unknown) => {
  if ((args as { config?: unknown } | undefined)?.config !== undefined) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  const keys = Object.keys((args ?? {}) as object);
  const listsMembers = keys.length === 1 && keys[0] === "organizationId";
  return Promise.resolve(listsMembers ? MEMBERS : []);
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;
const rows = (table: string) => db.rows(table) as Row[];
let lastRun: Record<string, unknown> = {};
/** Args of the last job runScheduled ran (to run it again). */
const scheduledArgs = () => lastRun;
const runScheduled = async (name: string) => {
  const index = scheduled.findIndex((queued) => queued.name === name);
  const [job] = index === -1 ? [] : scheduled.splice(index, 1);
  if (!job) {
    throw new Error(`nothing scheduled for ${name}`);
  }
  const [module = "", fn = ""] = name.split(":");
  const registered = MODULES[module]?.[fn] as { _handler: Handler };
  lastRun = job.args;
  return await registered._handler(ctx, job.args);
};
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

const orchestrator = (slug: string) =>
  rows("orchestrators").find((row) => row.slug === slug) as Row;
const lead = () => rows("orchestrators").find((row) => row.isLead) as Row;
const events = (threadId: string) =>
  rows("threadActivities").filter(
    (row) =>
      row.threadId === threadId && row.type === "event" && row.kind !== "opened"
  );
const wakes = (threadId: string) =>
  rows("orchestratorEvents").filter((row) => row.threadId === threadId);
const inboxFor = (userId: string) =>
  rows("inboxItems").filter((row) => row.userId === userId);

const createThread = async () => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });
  return threadId;
};

const recordCost = async (
  threadId: string,
  deltaUsd: number,
  agentKey?: string
) =>
  await run(threadOps.recordCost, {
    threadId,
    deltaUsd,
    ...(agentKey ? { agentKey } : {}),
  });

const handOffToSecurity = async (threadId: string) =>
  await run<{ agentKey: string }>(threadOps.handOff, {
    threadId,
    orchestratorSlug: "security",
    summary: "Audit the fix",
    task: "Check the checkout fix for auth issues.",
    reason: "Touches payments",
  });

beforeEach(async () => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  scheduled = [];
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
  await seedFullTeam(ctx as never, ORG);
});

describe("spend and escalation rules", () => {
  test("months are UTC", () => {
    expect(monthKey(Date.UTC(2026, 10, 30, 23, 59))).toBe("2026-11");
    expect(monthKey(Date.UTC(2026, 11, 31, 23, 59))).toBe("2026-12");
  });

  test("specialists that escalate to the lead use the lead's on-call, theirs as fallback", () => {
    const leadRow = { isLead: true, escalateTo: "on-call" as const };
    const specialist = {
      isLead: false,
      escalateTo: "lead" as const,
      onCallUserId: SAM,
    };
    expect(onCallFor(specialist, { ...leadRow, onCallUserId: DANA })).toBe(
      DANA
    );
    expect(onCallFor(specialist, leadRow)).toBe(SAM);
    expect(onCallFor({ ...specialist, escalateTo: "on-call" }, leadRow)).toBe(
      SAM
    );
    expect(onCallFor(leadRow, leadRow)).toBeNull();
  });

  test("only conditions the runtime can't check reach the prompt", () => {
    const conditions = [
      { key: "e1", title: "Stuck", description: "No answer.", enabled: true },
      { key: "e2", title: "Budget", description: "80%.", enabled: true },
      { key: "e4", title: "Risky", description: "Auth.", enabled: false },
      { key: "e7", title: "Customers", description: "PII.", enabled: true },
    ];
    const prompt = escalationPrompt(conditions) ?? "";
    expect(prompt).toContain("- Stuck: No answer.");
    expect(prompt).toContain("- Customers: PII.");
    // "Budget warning" (e2) is retired: never judged, never in the prompt.
    expect(prompt).not.toContain("Budget");
    expect(prompt.toLowerCase()).not.toContain("budget");
    expect(prompt).not.toContain("Risky");
    expect(prompt).toContain("request_approval, before acting");
    // Never ask mode: approvals are off, so it @mentions the target.
    const bypass =
      escalationPrompt(conditions, { bypass: true, targetHandle: "sam" }) ?? "";
    expect(bypass).toContain("@mention @sam in your message as an FYI");
    expect(bypass).toContain("don't call request_approval");
    expect(bypass.toLowerCase()).not.toContain("budget");
    expect(bypass).toContain("- Stuck: No answer.");
    expect(escalationPrompt(conditions, { bypass: true }) ?? "").toContain(
      "@mention the people on the thread"
    );
    expect(escalationOn(conditions, "e1")).toBe(true);
    expect(escalationOn(conditions, "e3")).toBe(false);
    expect(recallPolicyOf({})).toBe("manual");
    // The deprecated `over-budget` policy reads as manual.
    expect(recallPolicyOf({ recallPolicy: "over-budget" })).toBe("manual");
    expect(recallPolicyOf({ recallPolicy: "stalled" })).toBe("stalled");
  });
});

describe("no budgets", () => {
  // Old local databases can still hold caps from before budgets were
  // removed; none of them is read any more.
  const legacyCaps = async (threadId: string) => {
    await db.patch("threads", threadId, { budgetLimitUsd: 1 });
    for (const row of rows("orchestrators")) {
      // biome-ignore lint/performance/noAwaitInLoops: a few rows.
      await db.patch("orchestrators", row._id, {
        perThreadCapUsd: 1,
        monthlyCapUsd: 1,
      });
    }
  };

  test("a thread with a huge cost keeps going: no pause, no escalation", async () => {
    const threadId = await createThread();
    await legacyCaps(threadId);
    await recordCost(threadId, 25_000);
    await recordCost(threadId, 75_000);

    const thread = rows("threads").find((row) => row._id === threadId);
    expect(thread?.costUsd).toBe(100_000);
    expect(thread?.attention).toBe("none");
    expect(events(threadId)).toHaveLength(0);
    expect(rows("inboxItems")).toHaveLength(0);

    // Spend is still recorded, as information.
    const month = monthKey(Date.now());
    expect(rows("orchestratorSpend")).toMatchObject([
      { orchestratorId: lead()._id, month, spentUsd: 100_000 },
    ]);
    const pulse = await run<Record<string, unknown>>(home.pulse, {
      since: 0,
      month,
    });
    expect(pulse.monthSpendUsd).toBe(100_000);
    expect(pulse).not.toHaveProperty("budgetUsd");

    // Delegations and hand-offs still start.
    const delegated = await run<{ sessionId: string }>(threadOps.delegate, {
      threadId,
      roleSlug: "fixer",
      task: "Fix it",
    });
    expect(delegated.sessionId).toBeTruthy();
    const { agentKey } = await handOffToSecurity(threadId);
    await recordCost(threadId, 50_000, agentKey);
    expect(
      rows("threadAgents").find((row) => row.key === agentKey)?.status
    ).not.toBe("paused");
    expect(events(threadId).some((row) => row.kind === "escalated")).toBe(
      false
    );
    expect(events(threadId).some((row) => row.kind === "recalled")).toBe(false);
    expect(rows("inboxItems")).toHaveLength(0);
  });

  test("the orchestrator's turn never stops for cost or mentions a budget", async () => {
    const threadId = await createThread();
    await legacyCaps(threadId);
    await recordCost(threadId, 10_000);
    const setup = await run<
      Record<string, unknown> & {
        context: Parameters<typeof buildTurnState>[0];
      }
    >(orchestratorContext.load, { threadId, now: Date.now() });
    expect(setup).not.toHaveProperty("overBudget");
    const state = buildTurnState(setup.context);
    const system = buildInstructions(setup.context);
    expect(state.toLowerCase()).not.toContain("budget");
    expect(system.toLowerCase()).not.toContain("budget");
    expect(state).not.toContain("left");
  });

  test("worker cost counts toward the orchestrator that delegated it", async () => {
    const threadId = await createThread();
    await handOffToSecurity(threadId);
    await db.insert("threadAgents", {
      threadId,
      organizationId: ORG,
      key: "vuln-scanner",
      kind: "worker",
      orchestratorId: orchestrator("security")._id,
      delegatedByKey: "security",
      modelId: "m",
      name: "Scanner",
      roleLabel: "Scanner",
      status: "working",
      costUsd: 0,
    });
    await recordCost(threadId, 1, "vuln-scanner");
    expect(rows("orchestratorSpend")).toMatchObject([
      { orchestratorId: orchestrator("security")._id, spentUsd: 1 },
    ]);
  });
});

describe("cost accounting", () => {
  // Every cost added to a thread counts once toward exactly one
  // orchestrator's month; its "Model cost" is its own turns only.
  const addWorker = async (
    threadId: string,
    key: string,
    delegatedBy: { key: string; orchestratorId: unknown }
  ) => {
    const sessionId = await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: key,
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      task: "Do it",
      branch: `handoff/hnd-1-${key}`,
      state: "running",
      driver: { kind: "agent" },
      runAsUserId: DANA,
      runnerName: "runner-1",
      costUsd: 0,
      startedAt: 1,
      updatedAt: 1,
    });
    await db.insert("threadAgents", {
      threadId,
      organizationId: ORG,
      key,
      kind: "worker",
      orchestratorId: delegatedBy.orchestratorId,
      delegatedByKey: delegatedBy.key,
      modelId: "claude-sonnet-5-5",
      name: key,
      roleLabel: key,
      status: "working",
      costUsd: 0,
      sessionId,
    });
    return sessionId;
  };
  const postSummary = async (sessionId: string, costUsd: number, at = 5) =>
    await run(threadSummaries.postUpdate, {
      sessionId,
      at,
      summary: "Found the bad guard.",
      costUsd,
    });
  const spendOf = (orchestratorId: unknown) =>
    rows("orchestratorSpend")
      .filter((row) => row.orchestratorId === orchestratorId)
      .reduce((total, row) => total + Number(row.spentUsd), 0);
  const threadCost = (threadId: string) =>
    Number(rows("threads").find((row) => row._id === threadId)?.costUsd);

  test("a worker's update summary counts once toward its delegating orchestrator", async () => {
    const threadId = await createThread();
    await handOffToSecurity(threadId);
    const security = orchestrator("security")._id;
    const sessionId = await addWorker(threadId, "vuln-scanner", {
      key: "security",
      orchestratorId: security,
    });
    await postSummary(sessionId, 0.25);
    // The card is posted once per (session, at): a retry adds nothing.
    await postSummary(sessionId, 0.25);
    expect(spendOf(security)).toBeCloseTo(0.25);
    expect(spendOf(lead()._id)).toBe(0);
    expect(threadCost(threadId)).toBeCloseTo(0.25);
    expect(
      rows("threadAgents").find((row) => row.key === "vuln-scanner")?.costUsd
    ).toBeCloseTo(0.25);
  });

  test("month spend adds up to the thread cost and covers each orchestrator's model cost", async () => {
    const threadId = await createThread();
    await handOffToSecurity(threadId);
    const security = orchestrator("security")._id;
    const fixer = await addWorker(threadId, "fixer", {
      key: "handoff",
      orchestratorId: lead()._id,
    });
    const scanner = await addWorker(threadId, "vuln-scanner", {
      key: "security",
      orchestratorId: security,
    });
    // Orchestrator turns: the lead's (no key) and the specialist's own.
    await recordCost(threadId, 0.5);
    await recordCost(threadId, 0.3, "security");
    for (const [sessionId, costUsd] of [
      [fixer, 0.4],
      [scanner, 0.2],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: turns finish in order.
      await run(sessions.applyRunEvent, {
        organizationId: ORG,
        userId: DANA,
        sessionId,
        event: "turn-finished",
        result: { text: "Done.", pushed: false, costUsd },
      });
      await postSummary(sessionId, 0.05);
    }
    expect(spendOf(lead()._id)).toBeCloseTo(0.95);
    expect(spendOf(security)).toBeCloseTo(0.55);
    const recorded = rows("orchestratorSpend").reduce(
      (total, row) => total + Number(row.spentUsd),
      0
    );
    expect(recorded).toBeCloseTo(threadCost(threadId));

    const now = Date.now();
    for (const row of rows("threadAgents")) {
      // biome-ignore lint/performance/noAwaitInLoops: a few rows.
      await db.patch("threadAgents", row._id, { _creationTime: now - 1000 });
    }
    const statsOf = async (orchestratorId: unknown) =>
      await run<{ last7: { costUsd: number }; monthSpendUsd: number }>(
        teamActivity.orchestratorStats,
        { orchestratorId, now }
      );
    const leadStats = await statsOf(lead()._id);
    const securityStats = await statsOf(security);
    // Model cost is the orchestrator's own turns only, no worker cost.
    expect(leadStats.last7.costUsd).toBeCloseTo(0.5);
    expect(securityStats.last7.costUsd).toBeCloseTo(0.3);
    expect(leadStats.monthSpendUsd).toBeCloseTo(0.95);
    expect(securityStats.monthSpendUsd).toBeCloseTo(0.55);
  });
});

describe("escalation routing", () => {
  test("approvals reach the thread's people at once, an outside on-call after the grace period", async () => {
    const threadId = await createThread();
    await db.patch("orchestrators", lead()._id, { onCallUserId: SAM });
    const { activityId } = await run<{ activityId: string }>(
      threadOps.requestApproval,
      { threadId, question: "Open the PR?", detail: "Checks are green." }
    );
    expect(rows("inboxItems").map((row) => row.userId)).toEqual([DANA]);
    expect(rows("inboxItems")[0]?.readAt).toBeUndefined();
    await runScheduled("inboxEscalation:approvalFallback");
    expect(
      rows("inboxItems")
        .filter((row) => row.activityId === activityId)
        .map((row) => row.userId)
        .sort()
    ).toEqual([DANA, SAM]);
  });

  test("an on-call already on the thread gets no second row", async () => {
    const threadId = await createThread();
    await run(threadOps.requestApproval, {
      threadId,
      question: "Open the PR?",
      detail: "Checks are green.",
    });
    // Dana is the seeded on-call and the thread's creator.
    expect(rows("inboxItems").map((row) => row.userId)).toEqual([DANA]);
    expect(
      scheduled.some((job) => job.name === "inboxEscalation:approvalFallback")
    ).toBe(false);
  });

  test("an approval answered in time doesn't reach the on-call", async () => {
    const threadId = await createThread();
    await db.patch("orchestrators", lead()._id, { onCallUserId: SAM });
    const { activityId } = await run<{ activityId: string }>(
      threadOps.requestApproval,
      { threadId, question: "Open the PR?", detail: "Checks are green." }
    );
    await db.patch("threadActivities", activityId, { state: "approved" });
    await runScheduled("inboxEscalation:approvalFallback");
    expect(rows("inboxItems").map((row) => row.userId)).toEqual([DANA]);
  });

  test("approvers get approvals unread even with agent questions muted", async () => {
    await db.insert("userPreferences", {
      userId: DANA,
      updatedAt: 0,
      notifyAgentQuestions: false,
    });
    const threadId = await createThread();
    await run(threadOps.requestApproval, {
      threadId,
      question: "Open the PR?",
      detail: "Checks are green.",
    });
    expect(inboxFor(DANA)[0]?.readAt).toBeUndefined();
  });

  test("the on-call must be able to answer approvals", async () => {
    await createThread();
    const viewerAccess = {
      role: "viewer",
      dynamicRoles: [{ role: "viewer", permission: '{"thread":[]}' }],
    };
    const onCallCtx = (access: unknown) => ({
      ...ctx,
      runQuery: (_ref: unknown, args: Record<string, unknown>) =>
        Promise.resolve("userId" in args ? access : []),
    });
    const update = (access: unknown) =>
      (orchestrators.update as unknown as { _handler: Handler })._handler(
        onCallCtx(access),
        {
          id: lead()._id,
          expectedRevision: lead().revision,
          patch: { onCallUserId: SAM },
        }
      );
    expect(await errorText(update(viewerAccess))).toContain("answer approvals");
    await update({ role: "owner", dynamicRoles: [] });
    expect(lead().onCallUserId).toBe(SAM);
  });
});

describe("repeated failures", () => {
  const failed = async (threadId: string, endedAt: number) =>
    await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: `fixer-${endedAt}`,
      state: "failed",
      error: "exit 1",
      updatedAt: endedAt,
      endedAt,
    });

  test("the second failure in a row reaches the on-call too", async () => {
    const { notifySessionFailed } = await import("../convex/inboxNotify");
    const threadId = await createThread();
    await db.patch("orchestrators", lead()._id, { onCallUserId: SAM });
    const first = await failed(threadId, 1);
    await notifySessionFailed(
      ctx as never,
      (await db.get("sessions", first)) as never,
      "Crashed"
    );
    // One failed run is the orchestrator's to handle: nobody's inbox.
    expect(inboxFor(SAM)).toHaveLength(0);
    expect(inboxFor(DANA)).toHaveLength(0);
    const second = await failed(threadId, 2);
    await notifySessionFailed(
      ctx as never,
      (await db.get("sessions", second)) as never,
      "Crashed again"
    );
    expect(inboxFor(SAM).map((row) => row.kind)).toEqual(["failure"]);
    expect(inboxFor(DANA)).toHaveLength(0);
  });

  test("an old failure before a newer success doesn't count", async () => {
    const { notifySessionFailed } = await import("../convex/inboxNotify");
    const threadId = await createThread();
    await db.patch("orchestrators", lead()._id, { onCallUserId: SAM });
    await failed(threadId, 1);
    await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "fixer-ok",
      state: "finished",
      updatedAt: 2,
      endedAt: 2,
    });
    const latest = await failed(threadId, 3);
    await notifySessionFailed(
      ctx as never,
      (await db.get("sessions", latest)) as never,
      "Crashed"
    );
    expect(inboxFor(SAM)).toHaveLength(0);
  });
});

describe("recall policy", () => {
  test("the seeded lead recalls manually", () => {
    expect(lead().recallPolicy).toBe("manual");
  });

  test("stalled recalls a specialist with no report 30 minutes on", async () => {
    const threadId = await createThread();
    await db.patch("orchestrators", lead()._id, { recallPolicy: "stalled" });
    const { agentKey } = await handOffToSecurity(threadId);
    await runScheduled("threadOps:checkStalledHandoff");
    expect(
      rows("threadAgents").find((row) => row.key === agentKey)?.status
    ).toBe("paused");
    expect(
      events(threadId).some((row) =>
        String(row.text).includes("no report 30 minutes after the hand-off")
      )
    ).toBe(true);
  });

  test("stalled leaves a specialist waiting on a person alone", async () => {
    const threadId = await createThread();
    await db.patch("orchestrators", lead()._id, { recallPolicy: "stalled" });
    const { agentKey } = await handOffToSecurity(threadId);
    await run(threadOps.requestApproval, {
      threadId,
      authorKey: agentKey,
      question: "Rotate the key?",
      detail: "It leaked in a log.",
    });
    await runScheduled("threadOps:checkStalledHandoff");
    expect(events(threadId).some((row) => row.kind === "recalled")).toBe(false);
    const agent = rows("threadAgents").find((row) => row.key === agentKey);
    await db.patch("threadAgents", String(agent?._id), {
      status: "needs-you",
    });
    for (const row of rows("threadActivities")) {
      if (row.type === "approval") {
        // biome-ignore lint/performance/noAwaitInLoops: one row.
        await db.patch("threadActivities", row._id, { state: "approved" });
      }
    }
    await run(threadOps.checkStalledHandoff, scheduledArgs());
    expect(events(threadId).some((row) => row.kind === "recalled")).toBe(false);
  });

  test("stalled leaves a specialist that reported alone", async () => {
    const threadId = await createThread();
    await db.patch("orchestrators", lead()._id, { recallPolicy: "stalled" });
    const { agentKey } = await handOffToSecurity(threadId);
    await run(threadOps.postReport, {
      threadId,
      agentKey,
      verdict: "clear",
      summary: "No auth issues.",
      findings: [],
    });
    await runScheduled("threadOps:checkStalledHandoff");
    expect(events(threadId).some((row) => row.kind === "recalled")).toBe(false);
  });
});

describe("worker sessions", () => {
  const withWorker = async (budgetPerSessionUsd: number) => {
    const threadId = await createThread();
    const roleId = await db.insert("agentRoles", {
      organizationId: ORG,
      slug: "legacy",
      name: "Legacy",
      budgetPerSessionUsd,
    });
    const sessionId = await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "fixer",
      roleId,
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      task: "Fix it",
      branch: "handoff/hnd-1-fixer",
      state: "running",
      driver: { kind: "agent" },
      runAsUserId: DANA,
      runnerName: "runner-1",
      costUsd: 0,
      startedAt: 1,
      updatedAt: 1,
    });
    await db.insert("threadAgents", {
      threadId,
      organizationId: ORG,
      key: "fixer",
      kind: "worker",
      orchestratorId: lead()._id,
      delegatedByKey: "handoff",
      modelId: "claude-sonnet-5-5",
      name: "Fixer",
      roleLabel: "Fixer",
      status: "working",
      costUsd: 0,
      sessionId,
    });
    scheduled = [];
    return { threadId, sessionId };
  };

  const finishTurn = async (sessionId: string, costUsd: number) =>
    await run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: DANA,
      sessionId,
      event: "turn-finished",
      result: { text: "Done.", pushed: false, costUsd },
    });

  test("a role with a legacy per-session budget never pauses", async () => {
    const { threadId, sessionId } = await withWorker(1);
    await finishTurn(sessionId, 0.4);
    await finishTurn(sessionId, 5000);
    const session = rows("sessions").find((row) => row._id === sessionId);
    expect(session?.state).toBe("waiting");
    expect(scheduled.map((job) => job.name)).not.toContain(
      "threadRuns:suspendRun"
    );
    expect(events(threadId).some((row) => row.kind === "escalated")).toBe(
      false
    );
    expect(wakes(threadId).some((row) => row.kind === "worker-budget")).toBe(
      false
    );
    expect(rows("inboxItems")).toHaveLength(0);
  });
});
