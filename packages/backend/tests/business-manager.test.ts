import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// The business manager (orgChartModel.ts, handOffChain.ts, teamAsks.ts):
// one manager runs departments, each department runs its own sub-teams.
// Stress scenarios against the real mutations and tool handlers (the
// model's tool calls are scripted, like a fake LLM): several departments at
// once, new departments on demand behind one approval, two departments'
// questions merged into one ask, a failing department, the depth limit, a
// loop, the person talking to a department directly, a department removed
// mid-work, and 36 hand-offs across three levels with every report routed
// and every cost rolled up.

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
const threadAttention = await import("../convex/threadAttention");
const teamAsks = await import("../convex/teamAsks");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const orchestratorContext = await import("../convex/orchestratorContext");
const orchestratorHandoff = await import("../convex/orchestratorHandoff");
const orchestratorTasks = await import("../convex/orchestratorTasks");
const internals = await import("../convex/handoffTools/internals");
const auditLog = await import("../convex/auditLog");
const chats = await import("../convex/chats");
const orgChart = await import("../convex/orgChart");
const orchestrators = await import("../convex/orchestrators");
const { runTool, newTurnState, toolNamesFor } = await import(
  "../convex/orchestratorTools"
);
const { buildInstructions, buildTurnContext, MANAGER_GUIDANCE } = await import(
  "../convex/orchestratorPrompt"
);
const { detectBusiness, managerDraft, managerName, managerOffer } =
  await import("../convex/businessManagerModel");
const { MAX_TEAM_DEPTH, MAX_HANDOFF_CHAIN } = await import(
  "../convex/orgChartModel"
);
const { ensureTeam } = await import("../convex/teamSeed");
const { describeApproval } = await import("../convex/approvalPlain");
const { permissionsFromCapabilities, CAPABILITY_IDS } = await import(
  "../convex/permissions"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  threadAttention,
  teamAsks,
  orchestratorWake,
  orchestratorRuntime,
  orchestratorContext,
  orchestratorHandoff,
  orchestratorTasks,
  "handoffTools/internals": internals,
  auditLog,
  chats,
  orgChart,
  orchestrators,
};

type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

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

const ADMIN_PERMISSION = JSON.stringify(
  permissionsFromCapabilities(CAPABILITY_IDS)
);

const componentCall = (args: Record<string, unknown>): unknown => {
  if ((args as { config?: unknown }).config !== undefined) {
    return { ok: true, retryAfter: undefined };
  }
  if (typeof args.userId === "string") {
    return {
      memberId: "m1",
      role: "owner",
      organization: { id: ORG, name: "Shop", slug: "shop", logo: null },
      dynamicRoles: [{ role: "owner", permission: ADMIN_PERMISSION }],
    };
  }
  return MEMBERS;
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
  return Promise.resolve(componentCall(args));
};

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
    meta: {
      getTransactionMetrics: () =>
        Promise.resolve({ bytesRead: { remaining: 1e9 } }),
    },
  };
  await ensureTeam(ctx as never, ORG, USER);
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;
const rows = (table: string) => db.rows(table) as Row[];
const team = (slug: string) =>
  rows("orchestrators").find((row) => row.slug === slug) as Row & {
    name: string;
    revision: number;
  };
const agentRow = (threadId: string, key: string) =>
  rows("threadAgents").find(
    (row) => row.threadId === threadId && row.key === key
  ) as Row & {
    costUsd: number;
    delegatedByKey?: string;
    pendingAsk?: { forwardedId?: string; question: string };
    status: string;
  };
const eventsFor = (threadId: string, agentKey: string | undefined) =>
  (
    rows("orchestratorEvents") as (Row & {
      agentKey?: string;
      kind: string;
      text: string;
    })[]
  ).filter((row) => row.threadId === threadId && row.agentKey === agentKey);
const actor = { organizationId: ORG, userId: USER };

/** "Riyadh Shop Manager" with Marketing (and its Posters team), Website and Operations. */
const seedShop = async () => {
  const info = detectBusiness("I have a phone shop in Riyadh");
  if (!info) {
    throw new Error("no business");
  }
  const manager = await orgChart.createManagerCore(
    ctx as never,
    actor,
    managerDraft(info)
  );
  const parent = () =>
    rows("orchestrators").find((row) => row._id === manager.id) as never;
  const marketing = await orgChart.addDepartmentCore(
    ctx as never,
    actor,
    parent(),
    {
      name: "Marketing",
      charter: "Posts, posters and offers.",
      agents: [
        { name: "Content Writer", purpose: "Writes posts." },
        { name: "Brand Checker", purpose: "Checks posts." },
      ],
    }
  );
  const website = await orgChart.addDepartmentCore(
    ctx as never,
    actor,
    parent(),
    {
      name: "Website",
      charter: "Keeps the online store up to date.",
      agents: [{ name: "Site Builder", purpose: "Updates pages." }],
    }
  );
  const operations = await orgChart.addDepartmentCore(
    ctx as never,
    actor,
    parent(),
    {
      name: "Operations",
      charter: "Tracks stock and daily numbers.",
      agents: [{ name: "Tracker", purpose: "Keeps the numbers." }],
    }
  );
  const posters = await orgChart.addDepartmentCore(
    ctx as never,
    actor,
    team(marketing.slug) as never,
    {
      name: "Posters",
      charter: "Makes posters.",
      agents: [{ name: "Poster Designer", purpose: "Designs posters." }],
    }
  );
  return { manager, marketing, website, operations, posters };
};

/** A task thread led by the manager, the way its Home chat starts one. */
const managerTask = async (title = "Launch the summer sale") => {
  const { chatId } = await run<{ chatId: string }>(chats.create, {
    text: "I want a summer sale on phone cases",
  });
  const chat = rows("threads").find((row) => row._id === chatId) as Row & {
    leadOrchestratorId: string;
  };
  const created = await run<{ threadId: string }>(
    orchestratorTasks.createTaskFromChat,
    { chatId, title, brief: "Posters, a sale page and stock for the sale." }
  );
  scheduled = [];
  return { chat, threadId: created.threadId };
};

const leadKeyOf = (threadId: string) => {
  const thread = rows("threads").find((row) => row._id === threadId) as Row & {
    leadOrchestratorId: string;
  };
  return (
    rows("threadAgents").find(
      (row) =>
        row.threadId === threadId &&
        row.orchestratorId === thread.leadOrchestratorId
    ) as Row & { key: string }
  ).key;
};

const scopeFor = (
  threadId: string,
  options: { agentKey?: string; managerSlug?: string; hasTeams?: boolean } = {}
) => ({
  threadId: threadId as never,
  ...(options.agentKey ? { agentKey: options.agentKey } : {}),
  selfKey: options.agentKey ?? leadKeyOf(threadId),
  turn: newTurnState(),
  describeState: () => Promise.resolve(""),
  hasTeams: options.hasTeams ?? true,
  ...(options.managerSlug ? { managerSlug: options.managerSlug } : {}),
  handoff: {
    grant: { mode: "read" as const, tools: [] },
    autonomous: true,
    organizationId: ORG,
    threadKey: "HND-1",
  },
});

const tool = (
  scope: ReturnType<typeof scopeFor>,
  name: string,
  input: Record<string, unknown>
) => runTool(name as never, ctx as never, scope as never, input as never);

const handOff = (
  threadId: string,
  to: string,
  from?: string,
  task = `Do the ${to} part of the sale.`
) =>
  tool(scopeFor(threadId, from ? { agentKey: from } : {}), "hand_off", {
    orchestrator: to,
    summary: `${to} part`,
    task,
    reason: "the sale",
  });

const report = (
  threadId: string,
  key: string,
  verdict: "clear" | "blocked" | "action-needed" = "clear",
  summary = `${key} is done.`
) =>
  tool(scopeFor(threadId, { agentKey: key }), "report", {
    verdict,
    summary,
    findings: [],
  });

describe("business manager setup", () => {
  test("a business description becomes one manager with department ideas, no departments", async () => {
    const info = detectBusiness("I have a phone shop in Riyadh");
    expect(info).toEqual({ kind: "shop", qualifier: "phone", place: "Riyadh" });
    expect(managerName(info as never)).toBe("Riyadh Shop Manager");
    expect(detectBusiness("We run a small bakery")?.kind).toBe("bakery");
    expect(detectBusiness("Fix the login redirect loop")).toBeNull();
    expect(detectBusiness("Write a poem about a shop")).toBeNull();
    // A running chat offers a manager for a business, or an ask spanning
    // several areas; one-area asks and code asks get no offer.
    expect(managerOffer("I own a bakery")?.name).toBe("Bakery Manager");
    expect(
      managerOffer(
        "post the sale on Instagram, update the website and check the stock"
      )
    ).toEqual({
      name: "Business Manager",
      areas: ["Marketing", "Website", "Operations"],
      ideas: ["Marketing", "Website", "Operations"],
    });
    expect(managerOffer("write an Instagram post for the sale")).toBeNull();
    expect(managerOffer("Fix the login redirect loop")).toBeNull();
    const created = await run<{ name: string; id: string }>(
      orgChart.createManager,
      { description: "I have a phone shop in Riyadh" }
    );
    expect(created.name).toBe("Riyadh Shop Manager");
    const manager = rows("orchestrators").find(
      (row) => row._id === created.id
    ) as Row & {
      departmentIdeas: string[];
      manager: boolean;
    };
    expect(manager.manager).toBe(true);
    expect(manager.departmentIdeas).toContain("Website");
    // No departments up front.
    expect(
      rows("orchestrators").filter(
        (row) => row.parentOrchestratorId === created.id
      )
    ).toHaveLength(0);
    expect(
      rows("agentRoles").filter(
        (row) =>
          row.orchestratorId === created.id && row.archivedAt === undefined
      )
    ).toHaveLength(0);
  });

  test("a new Home chat talks to the manager, and its tasks are led by it", async () => {
    const shop = await seedShop();
    const { chat, threadId } = await managerTask();
    expect(chat.leadOrchestratorId).toBe(shop.manager.id);
    const task = rows("threads").find((row) => row._id === threadId) as Row & {
      leadOrchestratorId: string;
    };
    expect(task.leadOrchestratorId).toBe(shop.manager.id);
    expect(leadKeyOf(threadId)).toBe(shop.manager.slug);
    const setup = await run<{
      context: Parameters<typeof buildTurnContext>[0];
      managerSlug?: string;
    }>(orchestratorContext.load, { threadId, now: Date.now() });
    expect(setup.managerSlug).toBe(shop.manager.slug);
    // Its departments, not every team; no roles of its own.
    expect(setup.context.specialists.map((row) => row.slug).sort()).toEqual(
      [shop.marketing.slug, shop.operations.slug, shop.website.slug].sort()
    );
    expect(setup.context.roles).toHaveLength(0);
    const prompt = buildInstructions(setup.context);
    expect(prompt).toContain(MANAGER_GUIDANCE);
    expect(buildTurnContext(setup.context)).toContain("Your departments");
    // The workspace lead sees the manager (running its departments), not
    // the departments themselves, nor their roles.
    expect(toolNamesFor(false, true, true, { manager: true })).toContain(
      "add_department"
    );
    expect(toolNamesFor(false)).not.toContain("add_department");
    expect(toolNamesFor(true)).not.toContain("hand_off");
    expect(toolNamesFor(true, true, true, { hasTeams: true })).toContain(
      "hand_off"
    );
  });
});

describe("stress: the shop manager runs a hierarchy", () => {
  test("marketing + website + tracking at once; reports go up one level at a time", async () => {
    const shop = await seedShop();
    const { threadId } = await managerTask();
    for (const slug of [
      shop.marketing.slug,
      shop.website.slug,
      shop.operations.slug,
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: in order, like the model.
      const result = await handOff(threadId, slug);
      expect(result).toMatchObject({ ok: true });
    }
    for (const slug of [
      shop.marketing.slug,
      shop.website.slug,
      shop.operations.slug,
    ]) {
      expect(agentRow(threadId, slug).delegatedByKey).toBe(shop.manager.slug);
      expect(eventsFor(threadId, slug).map((row) => row.kind)).toEqual([
        "handoff",
      ]);
    }
    // Marketing hands the posters to its own team.
    expect(
      await handOff(threadId, shop.posters.slug, shop.marketing.slug)
    ).toMatchObject({
      ok: true,
    });
    expect(agentRow(threadId, shop.posters.slug).delegatedByKey).toBe(
      shop.marketing.slug
    );
    // The poster team's report wakes Marketing, not the manager.
    await db.patch("threadAgents", agentRow(threadId, shop.posters.slug)._id, {
      costUsd: 0.5,
    });
    await db.patch(
      "threadAgents",
      agentRow(threadId, shop.marketing.slug)._id,
      {
        costUsd: 0.25,
      }
    );
    expect(await report(threadId, shop.posters.slug)).toMatchObject({
      ok: true,
    });
    expect(
      eventsFor(threadId, shop.marketing.slug).map((row) => row.kind)
    ).toEqual(["handoff", "specialist-report"]);
    expect(
      eventsFor(threadId, undefined).filter(
        (row) => row.kind === "specialist-report"
      )
    ).toHaveLength(0);
    // Marketing reports up: the manager wakes, with the department's whole cost.
    expect(await report(threadId, shop.marketing.slug)).toMatchObject({
      ok: true,
    });
    const leadReports = eventsFor(threadId, undefined).filter(
      (row) => row.kind === "specialist-report"
    );
    expect(leadReports).toHaveLength(1);
    const marketingReport = rows("threadActivities").find(
      (row) => row.type === "report" && row.authorKey === shop.marketing.slug
    ) as Row & { cost: number; toId: string };
    expect(marketingReport.toId).toBe(shop.manager.slug);
    expect(marketingReport.cost).toBeCloseTo(0.75);
    // The org chart shows who's working.
    const chart = await run<{ slug: string; status: string }[]>(orgChart.get);
    const status = new Map(chart.map((node) => [node.slug, node.status]));
    expect(status.get(shop.website.slug)).toBe("working");
    expect(status.get(shop.marketing.slug)).toBe("idle");
  });

  test("'also handle my taxes and hire a cashier': new departments on demand, one approval each", async () => {
    const shop = await seedShop();
    const { threadId } = await managerTask("Taxes and a cashier");
    const scope = scopeFor(threadId, { managerSlug: shop.manager.slug });
    const taxes = await tool(scope, "add_department", {
      name: "Taxes",
      charter: "Keeps the shop's tax filings and receipts in order.",
      agents: [
        { name: "Bookkeeper", purpose: "Sorts receipts and sales." },
        { name: "Tax Checker", purpose: "Checks the filing." },
      ],
      reason: "you asked me to handle your taxes",
    });
    // Even with full autonomy, a new department waits for the person's yes.
    expect(taxes).toMatchObject({ ok: true, approvalRequested: true });
    const approval = rows("threadActivities").find(
      (row) => row.type === "approval"
    ) as Row & { question: string };
    expect(approval.question).toBe(
      "Add a Taxes team under Riyadh Shop Manager?"
    );
    // In plain words: a mini card per agent, "Yes, add it", no field names.
    const plain = describeApproval(approval as never);
    expect(plain.headline).toBe("Add a Taxes team under Riyadh Shop Manager?");
    expect(plain.agents.map((agent) => agent.name)).toEqual([
      "Bookkeeper",
      "Tax Checker",
    ]);
    expect(plain.agents[0]?.purpose).toBe("Sorts receipts and sales.");
    expect(plain.yes).toBe("Yes, add it");
    expect(plain.facts[0]?.items).toEqual([
      "you asked me to handle your taxes",
    ]);
    expect(JSON.stringify(plain)).not.toContain("takes care of");
    expect(rows("orchestrators").some((row) => row.name === "Taxes")).toBe(
      false
    );
    // A second ask in the same turn is refused: one approval at a time.
    const hiring = await tool(scope, "add_department", {
      name: "Hiring",
      charter: "Finds and onboards a cashier.",
      agents: [{ name: "Recruiter", purpose: "Writes the job post." }],
      reason: "you asked me to hire a cashier",
    });
    expect(hiring.ok).toBe(false);
    await run(threads.devResolveApproval, {
      organizationId: ORG,
      userId: USER,
      activityId: approval._id,
      approve: true,
    });
    const apply = scheduled.find(
      (job) => job.name === "orchestratorHandoff:applyApproved"
    );
    expect(apply).toBeDefined();
    await handlerOf("orchestratorHandoff:applyApproved")(ctx, apply?.args);
    const added = rows("orchestrators").find(
      (row) => row.name === "Taxes"
    ) as Row;
    expect(added.parentOrchestratorId).toBe(shop.manager.id);
    expect(
      rows("agentRoles").filter((row) => row.orchestratorId === added._id)
    ).toHaveLength(2);
    // Now it can take the work.
    expect(await handOff(threadId, added.slug as string)).toMatchObject({
      ok: true,
    });
  });

  test("two departments need the person: one merged ask, the answer goes to both", async () => {
    const shop = await seedShop();
    const { threadId } = await managerTask();
    await handOff(threadId, shop.marketing.slug);
    await handOff(threadId, shop.website.slug);
    const marketingAsk = await tool(
      scopeFor(threadId, { agentKey: shop.marketing.slug }),
      "request_human",
      { question: "Which colors should the sale posters use?" }
    );
    expect(marketingAsk).toMatchObject({
      ok: true,
      askedVia: "Riyadh Shop Manager",
    });
    const websiteAsk = await tool(
      scopeFor(threadId, { agentKey: shop.website.slug }),
      "request_human",
      {
        question: "Should the sale page show prices with VAT?",
        choices: ["With VAT", "Without"],
      }
    );
    expect(websiteAsk).toMatchObject({ ok: true });
    // Nobody asked the person yet; both wait, the manager has both questions.
    expect(rows("inboxItems")).toHaveLength(0);
    expect(agentRow(threadId, shop.marketing.slug).status).toBe("needs-you");
    expect(
      eventsFor(threadId, undefined).filter(
        (row) => row.kind === "team-question"
      )
    ).toHaveLength(2);
    const setup = await run<{
      context: Parameters<typeof buildTurnContext>[0];
    }>(orchestratorContext.load, { threadId, now: Date.now() });
    expect(setup.context.teamQuestions).toHaveLength(2);
    expect(buildTurnContext(setup.context)).toContain(
      "Questions from your teams"
    );
    // The manager asks once for both.
    const merged = await tool(scopeFor(threadId), "request_human", {
      question:
        "Two quick ones for the sale: 1) Which poster colors? 2) Prices with or without VAT?",
    });
    expect(merged).toMatchObject({ ok: true });
    const asks = rows("threadActivities").filter(
      (row) => row.type === "message" && row.ask !== undefined
    );
    expect(asks).toHaveLength(1);
    expect(
      agentRow(threadId, shop.marketing.slug).pendingAsk?.forwardedId
    ).toBe(asks[0]?._id);
    scheduled = [];
    await run(threads.sendMessage, {
      threadId,
      body: "Blue and white, and prices with VAT.",
    });
    for (const slug of [shop.marketing.slug, shop.website.slug]) {
      expect(agentRow(threadId, slug).pendingAsk).toBeUndefined();
      expect(agentRow(threadId, slug).status).toBe("working");
      expect(eventsFor(threadId, slug).at(-1)?.text).toContain(
        "Blue and white"
      );
    }
  });

  test("a department fails: the manager hears it and reroutes", async () => {
    const shop = await seedShop();
    const { threadId } = await managerTask();
    await handOff(threadId, shop.website.slug);
    await report(
      threadId,
      shop.website.slug,
      "blocked",
      "The store login is wrong, so the page can't change."
    );
    const event = eventsFor(threadId, undefined).find(
      (row) => row.kind === "specialist-report"
    );
    expect(event?.text).toContain("(blocked)");
    expect(agentRow(threadId, shop.website.slug).status).toBe("done");
    // Rerouted to another department.
    expect(
      await handOff(
        threadId,
        shop.marketing.slug,
        undefined,
        "Post the sale on social instead of the site."
      )
    ).toMatchObject({ ok: true });
    // And the prompt tells the manager how to report a failure plainly.
    expect(MANAGER_GUIDANCE).toContain("tell the person plainly what failed");
  });

  test("the depth limit holds in the org chart and at hand-off time", async () => {
    const shop = await seedShop();
    expect(MAX_TEAM_DEPTH).toBe(3);
    // Posters is level 3: nothing goes under it.
    await expect(
      orgChart.addDepartmentCore(
        ctx as never,
        actor,
        team(shop.posters.slug) as never,
        {
          name: "Tiny",
          charter: "Too deep.",
          agents: [{ name: "Deep", purpose: "Too deep." }],
        }
      )
    ).rejects.toThrow("at most 3 levels");
    // Moving Marketing (with Posters under it) under Website would make 4.
    await expect(
      run(orgChart.setParent, {
        id: shop.marketing.id,
        parentId: shop.website.id,
      })
    ).rejects.toThrow("at most 3 levels");
    // Bad data (a 4-deep chain written around the guards) is still stopped
    // at run time: a thread's hand-off chain is at most MAX_HANDOFF_CHAIN.
    const deep = await orchestrators.createOrchestrator(ctx as never, actor, {
      name: "Deep",
      icon: "flask",
      charter: "Too deep.",
      scope: [],
      copyRoleIds: [],
    });
    await db.patch("orchestrators", deep.id, {
      parentOrchestratorId: shop.posters.id,
    });
    const { threadId } = await managerTask();
    await handOff(threadId, shop.marketing.slug);
    await handOff(threadId, shop.posters.slug, shop.marketing.slug);
    const tooDeep = await handOff(threadId, deep.slug, shop.posters.slug);
    expect(MAX_HANDOFF_CHAIN).toBe(4);
    expect(tooDeep.ok).toBe(false);
    expect(tooDeep.ok === false && tooDeep.error).toContain("too deep");
  });

  test("a loop is refused: in the org chart and when handing work back up", async () => {
    const shop = await seedShop();
    await expect(
      run(orgChart.setParent, {
        id: shop.manager.id,
        parentId: shop.posters.id,
      })
    ).rejects.toThrow("loop");
    await expect(
      run(orgChart.setParent, {
        id: shop.marketing.id,
        parentId: shop.marketing.id,
      })
    ).rejects.toThrow("itself");
    const { threadId } = await managerTask();
    await handOff(threadId, shop.marketing.slug);
    await handOff(threadId, shop.posters.slug, shop.marketing.slug);
    const up = await handOff(threadId, shop.marketing.slug, shop.posters.slug);
    expect(up.ok === false && up.error).toContain("loop");
    const toManager = await handOff(
      threadId,
      shop.manager.slug,
      shop.marketing.slug
    );
    expect(toManager.ok === false && toManager.error).toContain("loop");
    const sideways = await handOff(
      threadId,
      shop.website.slug,
      shop.marketing.slug
    );
    expect(sideways.ok === false && sideways.error).toContain(
      "isn't one of your teams"
    );
    // Nobody reached a team they shouldn't have.
    expect(agentRow(threadId, shop.website.slug)).toBeUndefined();
  });

  test("the person talks straight to a department lead mid-task", async () => {
    const shop = await seedShop();
    const { threadId } = await managerTask();
    await handOff(threadId, shop.marketing.slug);
    await handOff(threadId, shop.website.slug);
    scheduled = [];
    const before = eventsFor(threadId, undefined).length;
    await run(threads.sendMessage, {
      threadId,
      body: `@${shop.marketing.slug} make the posters blue, please`,
    });
    // Marketing gets it; the manager isn't woken and Website isn't touched.
    expect(eventsFor(threadId, shop.marketing.slug).at(-1)?.text).toContain(
      "make the posters blue"
    );
    expect(eventsFor(threadId, undefined)).toHaveLength(before);
    expect(eventsFor(threadId, shop.website.slug)).toHaveLength(1);
    // Its report still goes up to the manager.
    await report(threadId, shop.marketing.slug);
    expect(
      eventsFor(threadId, undefined).filter(
        (row) => row.kind === "specialist-report"
      )
    ).toHaveLength(1);
  });

  test("deleting a department with running work: it stops and the manager takes over", async () => {
    const shop = await seedShop();
    const { threadId } = await managerTask();
    await handOff(threadId, shop.marketing.slug);
    await handOff(threadId, shop.posters.slug, shop.marketing.slug);
    await handOff(threadId, shop.website.slug);
    await run(orchestrators.archive, { id: shop.marketing.id });
    // Marketing and its poster team stop.
    expect(agentRow(threadId, shop.marketing.slug).status).toBe("paused");
    expect(agentRow(threadId, shop.posters.slug).status).toBe("paused");
    expect(agentRow(threadId, shop.website.slug).status).toBe("working");
    const removed = eventsFor(threadId, undefined).find(
      (row) => row.kind === "team-removed"
    );
    expect(removed?.text).toContain("Marketing");
    // Its roles go to the manager, its poster team moves up under it.
    const roles = rows("agentRoles").filter(
      (row) => row.orchestratorId === shop.manager.id
    );
    expect(roles.map((row) => row.name).sort()).toEqual([
      "Brand Checker",
      "Content Writer",
    ]);
    expect(team(shop.posters.slug).parentOrchestratorId).toBe(shop.manager.id);
    // A late report from the removed department doesn't crash anything.
    expect((await report(threadId, shop.posters.slug)).ok).toBe(true);
  });

  test("36 hand-offs across 3 levels in 3 threads: no lost messages, costs roll up", async () => {
    const shop = await seedShop();
    // Two more sub-teams under each department: 3 departments x 3 sub-teams.
    const subTeams: Record<string, string[]> = {
      [shop.marketing.slug]: [shop.posters.slug],
      [shop.website.slug]: [],
      [shop.operations.slug]: [],
    };
    for (const dept of [
      shop.marketing.slug,
      shop.website.slug,
      shop.operations.slug,
    ]) {
      while ((subTeams[dept] ?? []).length < 3) {
        const index = (subTeams[dept] ?? []).length + 1;
        // biome-ignore lint/performance/noAwaitInLoops: creating teams in order.
        const created = await orgChart.addDepartmentCore(
          ctx as never,
          actor,
          team(dept) as never,
          {
            name: `${team(dept).name} ${index}`,
            charter: "Does part of the department's work.",
            agents: [{ name: `Worker ${dept} ${index}`, purpose: "Works." }],
          }
        );
        subTeams[dept]?.push(created.slug);
      }
    }
    const threadIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one task after another.
      threadIds.push((await managerTask(`Sale ${i}`)).threadId);
    }
    let handOffs = 0;
    // Interleave: every thread gets its departments first, then sub-teams.
    for (const threadId of threadIds) {
      for (const dept of Object.keys(subTeams)) {
        // biome-ignore lint/performance/noAwaitInLoops: like the model, in order.
        expect((await handOff(threadId, dept)).ok).toBe(true);
        handOffs += 1;
      }
    }
    for (const dept of Object.keys(subTeams)) {
      for (const threadId of threadIds) {
        for (const sub of subTeams[dept] ?? []) {
          // biome-ignore lint/performance/noAwaitInLoops: in order.
          expect((await handOff(threadId, sub, dept)).ok).toBe(true);
          handOffs += 1;
        }
      }
    }
    expect(handOffs).toBe(36);
    // Every sub-team spends a bit and reports, in a scrambled order.
    const reports: [string, string][] = [];
    for (const threadId of threadIds) {
      for (const subs of Object.values(subTeams)) {
        for (const sub of subs) {
          reports.push([threadId, sub]);
        }
      }
    }
    reports.sort((a, b) => (a[1] + a[0] < b[1] + b[0] ? 1 : -1));
    for (const [threadId, sub] of reports) {
      // biome-ignore lint/performance/noAwaitInLoops: in order.
      await db.patch("threadAgents", agentRow(threadId, sub)._id, {
        costUsd: 0.1,
      });
      expect((await report(threadId, sub)).ok).toBe(true);
    }
    for (const threadId of threadIds) {
      for (const dept of Object.keys(subTeams)) {
        const got = eventsFor(threadId, dept).filter(
          (row) => row.kind === "specialist-report"
        );
        expect(got).toHaveLength(3);
        // biome-ignore lint/performance/noAwaitInLoops: in order.
        await db.patch("threadAgents", agentRow(threadId, dept)._id, {
          costUsd: 0.2,
        });
        expect((await report(threadId, dept)).ok).toBe(true);
      }
      const leadReports = eventsFor(threadId, undefined).filter(
        (row) => row.kind === "specialist-report"
      );
      expect(leadReports).toHaveLength(3);
      // Department reports carry their sub-teams' cost: 0.2 + 3 x 0.1.
      const deptReports = rows("threadActivities").filter(
        (row) =>
          row.threadId === threadId &&
          row.type === "report" &&
          Object.keys(subTeams).includes(row.authorKey as string)
      ) as (Row & { cost: number })[];
      expect(deptReports).toHaveLength(3);
      for (const row of deptReports) {
        expect(row.cost).toBeCloseTo(0.5);
      }
    }
    // Nothing leaked into another thread's queues.
    const total = rows("orchestratorEvents").filter(
      (row) => row.kind === "specialist-report"
    );
    expect(total).toHaveLength(threadIds.length * (9 + 3));
  });

  test("fan-out and per-thread team limits refuse with a plain reason", async () => {
    const shop = await seedShop();
    const extra: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: in order.
      const created = await orgChart.addDepartmentCore(
        ctx as never,
        actor,
        team(shop.manager.slug) as never,
        {
          name: `Dept ${i}`,
          charter: "More work.",
          agents: [{ name: `Agent ${i}`, purpose: "Works." }],
        }
      );
      extra.push(created.slug);
    }
    const { threadId } = await managerTask();
    const all = [
      shop.marketing.slug,
      shop.website.slug,
      shop.operations.slug,
      ...extra,
    ];
    const results: Awaited<ReturnType<typeof handOff>>[] = [];
    for (const slug of all) {
      // biome-ignore lint/performance/noAwaitInLoops: in order.
      results.push(await handOff(threadId, slug));
    }
    expect(results.filter((result) => result.ok)).toHaveLength(6);
    const refused = results.at(-1);
    expect(refused?.ok === false && refused.error).toContain(
      "at most 6 at once"
    );
    // A ninth department can't even be created: at most 8 under one team.
    await expect(
      orgChart.addDepartmentCore(
        ctx as never,
        actor,
        team(shop.manager.slug) as never,
        {
          name: "Ninth",
          charter: "Too many.",
          agents: [{ name: "N", purpose: "N." }],
        }
      )
    ).rejects.toThrow("at most 8");
  });
});
