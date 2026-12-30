import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { PermissionMode } from "../convex/threadModel";
import { FakeDb } from "./fake-db";

// One approval primitive: an agent says "I'm about to …", the gate blocks
// that one action until a person says yes, and the workspace's Ask me first
// list (askFirstLists.ts) decides what asks in Work, ask before big steps.
// Capability checks are real: only the session's member is stubbed.

const ORG = "org_1";
const ADMIN = "user_admin";
const MEMBER = "user_member";

const {
  CAPABILITY_IDS,
  effectivePermissions,
  hasCapability,
  permissionsFromCapabilities,
} = await import("../convex/permissions");

const ROLES: Record<string, string> = {
  admin: JSON.stringify(permissionsFromCapabilities(CAPABILITY_IDS)),
  member: JSON.stringify(
    permissionsFromCapabilities(["thread:create", "thread:handoff"])
  ),
};
let members: Record<string, string | undefined> = {}; // reset in beforeEach
const MEMBERS: Record<string, string | undefined> = {
  [ADMIN]: "admin",
  [MEMBER]: "member",
};
const dynamicRoles = (role: string) => [
  { role, permission: ROLES[role] ?? "{}" },
];

/** The signed-in member and their active workspace. */
let viewer = { organizationId: ORG, userId: ADMIN };
const active = () => {
  const role = members[viewer.userId] ?? "member";
  return {
    userId: viewer.userId,
    access: { organization: { id: viewer.organizationId } },
    permissions: effectivePermissions(role, dynamicRoles(role)),
    isFallback: false,
  };
};

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: (_ctx: unknown, wanted: Record<string, string[]>) => {
    const current = active();
    const allowed = Object.entries(wanted).every(([resource, actions]) =>
      actions.every((action) =>
        hasCapability(current.permissions, `${resource}:${action}` as never)
      )
    );
    return allowed
      ? Promise.resolve(current)
      : Promise.reject(
          new ConvexError({ code: "forbidden", message: "Not allowed." })
        );
  },
}));

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const context = await import("../convex/orchestratorContext");
const mcp = await import("../convex/orchestratorMcp");
const askFirstLists = await import("../convex/askFirstLists");
const workerReports = await import("../convex/workerReports");
const {
  ASK_FIRST_NONE,
  askFirstCheck,
  mcpWriteAlwaysAsks,
  needsYes,
  permissionGate,
} = await import("../convex/threadPermissions");
const { DEFAULT_ASK_FIRST } = await import("../convex/askFirst");
const { describeApproval, FALLBACK_HEADLINE } = await import(
  "../convex/approvalPlain"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  orchestratorContext: context,
};

let db: FakeDb;
let ctx: Record<string, unknown>;
/** Follow-ups delivered to workers (threadOps.messageWorker), in order. */
let toWorkers: { agentKey: string; fromKey?: string; text: string }[];
let threadId: string;
let leadId: string;
let repoId: string;
let sessionId: string;

const run = async <T>(fn: unknown, args: unknown): Promise<T> =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const nameOfRef = (ref: unknown): string => {
  try {
    return getFunctionName(ref as never);
  } catch {
    return "";
  }
};

const route = (ref: unknown, args: Record<string, unknown>) => {
  const name = nameOfRef(ref);
  if (name === "threadOps:messageWorker") {
    toWorkers.push(args as (typeof toWorkers)[number]);
    return Promise.resolve(null);
  }
  const [module = "", fn = ""] = name.split(":");
  if (MODULES[module]) {
    return run(MODULES[module][fn], args);
  }
  if ("config" in args) {
    return Promise.resolve({ ok: true, retryAfter: 0 });
  }
  if (typeof args.userId === "string") {
    const role = members[args.userId];
    return Promise.resolve(
      role && args.organizationId === ORG
        ? { role, dynamicRoles: dynamicRoles(role) }
        : null
    );
  }
  return Promise.resolve(
    Object.entries(members)
      .filter(([, role]) => role !== undefined)
      .map(([userId, role], index) => ({
        memberId: `m_${userId}`,
        userId,
        role,
        createdAt: index,
        name: userId === ADMIN ? "Ada" : "Max",
        email: `${userId}@acme.test`,
        image: null,
      }))
  );
};

const activities = (type: string) =>
  db.rows("threadActivities").filter((row) => row.type === type) as Row[];
const wakes = () => db.rows("orchestratorEvents") as Row[];

const setMode = (permissionMode: PermissionMode) =>
  db.patch("threads", threadId, { permissionMode });

const LINEAR = {
  bridgedName: "mcp__linear__create_issue",
  integrationId: "linear",
  name: "create_issue",
};
const GMAIL_SEND = {
  bridgedName: "mcp__gmail__send_email",
  integrationId: "gmail",
  name: "send_email",
};

const writeGate = (
  target: typeof LINEAR,
  extra: { askFirst?: string; destructive?: boolean } = {}
) => run<mcp.McpWriteGate>(mcp.writeGate, { threadId, ...target, ...extra });

const workerActor = () => ({
  kind: "worker",
  organizationId: ORG,
  threadId,
  sessionId,
  agentKey: "fixer",
});

const askStep = () =>
  run<string>(workerReports.requestStepApproval, {
    actor: workerActor(),
    aboutTo: "I'm about to email the March newsletter to 2,400 subscribers.",
    changes: "Every subscriber gets it in their inbox within a minute.",
    canUndo: false,
    askFirst: "sending anything to people outside",
  });

beforeEach(async () => {
  db = new FakeDb();
  viewer = { organizationId: ORG, userId: ADMIN };
  members = { ...MEMBERS };
  toWorkers = [];
  ctx = {
    db,
    runQuery: route,
    runMutation: route,
    scheduler: {
      runAfter: () => Promise.resolve("job"),
      runAt: () => Promise.resolve("job"),
      cancel: () => Promise.resolve(),
    },
  };
  leadId = await db.insert("orchestrators", {
    organizationId: ORG,
    isLead: true,
    acceptsHandoffs: false,
    defaultPermissionMode: "acceptEdits",
    slug: "handoff",
    name: "Handoff",
    charter: "",
    scope: [],
    escalations: [],
    modelId: "m",
    status: "active",
  });
  repoId = await db.insert("repositories", {
    organizationId: ORG,
    fullName: "acme/web",
    defaultBranch: "main",
  });
  threadId = await db.insert("threads", {
    organizationId: ORG,
    number: 12,
    title: "March newsletter",
    status: "progress",
    attention: "none",
    source: { kind: "manual", label: "Manual" },
    leadOrchestratorId: leadId,
    costUsd: 0,
    orchestrator: { running: false, pendingWakes: 0 },
    humanUserIds: [],
    createdAt: 1,
    updatedAt: 1,
  });
  const agent = {
    threadId,
    organizationId: ORG,
    orchestratorId: leadId,
    modelId: "m",
    costUsd: 0,
  };
  await db.insert("threadAgents", {
    ...agent,
    key: "handoff",
    kind: "orchestrator",
    name: "Handoff",
    status: "working",
  });
  const role = await db.insert("agentRoles", {
    organizationId: ORG,
    slug: "fixer",
    permission: "edit-code",
    askFirst: [],
  });
  sessionId = await db.insert("sessions", {
    threadId,
    organizationId: ORG,
    agentKey: "fixer",
    roleId: role,
    state: "running",
    driver: { kind: "agent" },
    startedAt: 1,
    prNumber: 7,
  });
  await db.insert("threadAgents", {
    ...agent,
    key: "fixer",
    kind: "worker",
    name: "Fixer",
    status: "working",
    sessionId,
  });
});

describe("the gate (pure)", () => {
  const lines = ["spending money", "posting anything public"];

  test("saying nothing asks; only an explicit none runs on its own", () => {
    expect(askFirstCheck({ declared: undefined, lines })).toEqual({
      ask: true,
    });
    expect(askFirstCheck({ declared: "  ", lines })).toEqual({ ask: true });
    expect(askFirstCheck({ declared: ASK_FIRST_NONE, lines })).toEqual({
      ask: false,
    });
    expect(askFirstCheck({ declared: " NONE ", lines })).toEqual({
      ask: false,
    });
  });

  test("naming a line asks, with the line as the person wrote it", () => {
    expect(
      askFirstCheck({ declared: "Posting  anything PUBLIC", lines })
    ).toEqual({ ask: true, line: "posting anything public" });
    // Anything else still asks: an unknown answer never lets it through.
    expect(askFirstCheck({ declared: "booking a flight", lines })).toEqual({
      ask: true,
      line: "booking a flight",
    });
    // An empty list: still only an explicit none runs on its own.
    expect(askFirstCheck({ declared: undefined, lines: [] }).ask).toBe(true);
    expect(askFirstCheck({ declared: "none", lines: [] }).ask).toBe(false);
  });

  test("the floor asks whatever the agent says", () => {
    expect(
      askFirstCheck({ declared: "none", lines, alwaysAsks: true }).ask
    ).toBe(true);
    for (const name of [
      "delete_issue",
      "merge_pull_request",
      "setRepoSecret",
      "deploy",
      "run_workflow",
      "removeMember",
    ]) {
      expect([name, mcpWriteAlwaysAsks(name)]).toEqual([name, true]);
    }
    for (const name of ["create_issue", "save_comment", "send_email"]) {
      expect([name, mcpWriteAlwaysAsks(name)]).toEqual([name, false]);
    }
  });

  test("only Work, ask before big steps lets the list decide", () => {
    const decision = (mode: PermissionMode, action: "mcp_write" | "merge") =>
      permissionGate({ mode, explicit: true }, action);
    expect(decision("acceptEdits", "mcp_write")).toBe("ask_first");
    expect(
      permissionGate({ mode: "acceptEdits", explicit: true }, "pull_request")
    ).toBe("ask_first");
    expect(decision("acceptEdits", "merge")).toBe("approval");
    expect(decision("default", "mcp_write")).toBe("approval");
    expect(decision("bypassPermissions", "mcp_write")).toBe("allow");
    expect(decision("plan", "mcp_write")).toBe("refuse");
    const clear = () => ({ ask: false });
    const asks = () => ({ ask: true });
    expect(needsYes("approval", clear)).toBe(true);
    expect(needsYes("allow", asks)).toBe(false);
    expect(needsYes("refuse", asks)).toBe(false);
    expect(needsYes("ask_first", clear)).toBe(false);
    expect(needsYes("ask_first", asks)).toBe(true);
  });
});

describe("MCP writes against the Ask me first list", () => {
  test("a write the agent says nothing about asks and names the lines", async () => {
    const gate = await writeGate(LINEAR);
    expect(gate.autonomous).toBe(false);
    for (const line of DEFAULT_ASK_FIRST) {
      expect(gate.askReason).toContain(line);
    }
    expect(gate.askReason).toContain('ask_first: "none"');
  });

  test("none runs on its own; a line, a destructive tool or a merge asks", async () => {
    expect(await writeGate(LINEAR, { askFirst: "none" })).toMatchObject({
      autonomous: true,
      approvalId: null,
    });
    expect(
      await writeGate(GMAIL_SEND, {
        askFirst: "sending anything to people outside",
      })
    ).toMatchObject({ autonomous: false });
    expect(
      await writeGate(LINEAR, { askFirst: "none", destructive: true })
    ).toMatchObject({ autonomous: false });
    const merge = await writeGate(
      {
        bridgedName: "mcp__github__merge_pull_request",
        integrationId: "github",
        name: "merge_pull_request",
      },
      { askFirst: "none" }
    );
    expect(merge.autonomous).toBe(false);
    expect(merge.askReason).toContain("always needs a person's yes");
  });

  test("the refusal tells the agent how to ask, and never runs the call", async () => {
    let called = false;
    const result = await mcp.runMcpTool(
      {
        runQuery: route,
        runMutation: () => {
          called = true;
          return Promise.resolve(null);
        },
      } as never,
      {
        threadId,
        report: () => undefined,
        turn: { actions: [], posted: 0, toolCalls: [] },
      } as never,
      {
        ...LINEAR,
        connectionId: "c1",
        description: "",
        inputSchema: "{}",
        providerName: "Linear",
        write: true,
      } as never,
      { title: "Login broken" }
    );
    expect(result).toMatchObject({ ok: false });
    expect(result.ok ? "" : result.error).toContain(
      'purpose {kind: "mcp_write", tool: "mcp__linear__create_issue"}'
    );
    expect(called).toBe(false);
  });

  test("ask_first is Handoff's: the service never sees it", () => {
    expect(
      mcp.splitAskFirst({ title: "Login broken", ask_first: " none " })
    ).toEqual({ args: { title: "Login broken" }, askFirst: "none" });
    const schema = mcp.withAskFirst({
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
    });
    expect(schema).toMatchObject({
      properties: { title: {}, ask_first: { type: "string" } },
      required: ["title"],
    });
  });

  test("Ask before every change asks even for none; Never ask runs", async () => {
    await setMode("default");
    expect(await writeGate(LINEAR, { askFirst: "none" })).toMatchObject({
      autonomous: false,
    });
    await setMode("bypassPermissions");
    expect(await writeGate(LINEAR)).toMatchObject({ autonomous: true });
  });
});

describe("the person edits the list", () => {
  test("a workspace that never set one gets the defaults", async () => {
    expect(await run(askFirstLists.get, {})).toEqual([...DEFAULT_ASK_FIRST]);
  });

  test("an edit is what the gates read next", async () => {
    await run(askFirstLists.set, {
      items: [
        "posting anything public",
        "  spending money  ",
        "posting anything public",
      ],
    });
    expect(await run(askFirstLists.get, {})).toEqual([
      "posting anything public",
      "spending money",
    ]);
    const gate = await writeGate(LINEAR);
    expect(gate.askReason).toContain("posting anything public; spending money");
    expect(gate.askReason).not.toContain("deleting things");
    expect(db.rows("auditLog").map((row) => row.tool)).toEqual([
      "ask_first_set",
    ]);
  });

  test("an empty list is kept empty (not the defaults)", async () => {
    await run(askFirstLists.set, { items: [] });
    expect(await run(askFirstLists.get, {})).toEqual([]);
  });

  test("only members who manage agents may change it", async () => {
    viewer.userId = MEMBER;
    await expect(
      run(askFirstLists.set, { items: ["nothing"] })
    ).rejects.toThrow("Not allowed");
    expect(await run(askFirstLists.get, {})).toEqual([...DEFAULT_ASK_FIRST]);
  });
});

describe("pull requests against the Ask me first list", () => {
  test("none opens it without a card; saying nothing asks", async () => {
    const args = { threadId, agentKey: "fixer" };
    expect(
      await run(context.pullRequestGate, { ...args, askFirst: "none" })
    ).toMatchObject({ needsApproval: false });
    const asks = await run<{ askReason?: string; needsApproval: boolean }>(
      context.pullRequestGate,
      args
    );
    expect(asks.needsApproval).toBe(true);
    expect(asks.askReason).toContain("Opening this PR");
    await setMode("default");
    expect(
      await run(context.pullRequestGate, { ...args, askFirst: "none" })
    ).toMatchObject({ needsApproval: true });
  });
});

describe("one approval card, in the agent's words", () => {
  test("the card is the agent's sentence, what changes and undo", async () => {
    const { activityId } = await run<{ activityId: string }>(
      threadOps.requestApproval,
      {
        threadId,
        question: "I'm about to create a Linear issue for the login bug",
        detail: "Your team sees it in their Linear inbox.",
        canUndo: true,
        askFirst: "posting anything public",
        purpose: { kind: "mcp_write", tool: LINEAR.bridgedName },
      }
    );
    const row = (await db.get("threadActivities", activityId)) as Row;
    expect(row).toMatchObject({
      canUndo: true,
      askFirst: "posting anything public",
    });
    const plain = describeApproval(row as never);
    expect(plain.headline).toBe(
      "I'm about to create a Linear issue for the login bug."
    );
    expect(plain.sentence).toBe("Your team sees it in their Linear inbox.");
    expect(plain.facts).toEqual([
      { icon: "undo", label: "Afterwards", items: ["you can undo it"] },
      {
        icon: "asks",
        label: "You asked to be asked before",
        items: ["posting anything public"],
      },
    ]);
    expect(plain).toMatchObject({
      yes: "Yes, go ahead",
      no: "Not now",
      destructive: false,
    });
    // No tool names, PR or merge words: only what the agent wrote.
    expect(JSON.stringify(plain)).not.toContain("mcp__");
  });

  test("something that can't be undone gets a warning and a red yes", () => {
    const plain = describeApproval({
      question: "I'm about to delete last year's invoices folder.",
      detail: "",
      canUndo: false,
    });
    expect(plain.facts).toEqual([
      { icon: "warning", label: "Afterwards", items: ["it can't be undone"] },
    ]);
    expect(plain.destructive).toBe(true);
    expect(plain.sentence).toBeUndefined();
  });

  test("an ask without words falls back to a safe sentence", () => {
    expect(
      describeApproval({
        question: "  ",
        detail: "",
        purpose: { kind: "merge", agent: "fixer", overrideCi: true },
      })
    ).toMatchObject({
      headline: FALLBACK_HEADLINE,
      facts: [
        {
          icon: "warning",
          label: "Heads up",
          items: ["its automatic checks haven't passed"],
        },
      ],
    });
  });
});

describe("a worker asks a person itself", () => {
  test("its step blocks on a card, and only a person's answer reaches it", async () => {
    expect(await askStep()).toBe(workerReports.STEP_ASKED);
    const [card] = activities("approval");
    expect(card).toMatchObject({
      authorId: "fixer",
      state: "pending",
      canUndo: false,
      askFirst: "sending anything to people outside",
      purpose: { kind: "step", agent: "fixer" },
    });
    // The orchestrator can't answer for the person meanwhile.
    expect(
      await run<string | null>(context.workerMessageGate, {
        threadId,
        workerKey: "@fixer",
      })
    ).toContain("Only a person can answer it");
    // A step's yes unlocks nothing of the orchestrator's.
    expect(
      await run(context.pullRequestGate, { threadId, agentKey: "fixer" })
    ).toMatchObject({ approved: false });

    await run(threads.resolveApproval, {
      activityId: card?._id,
      approve: true,
    });
    expect(toWorkers).toEqual([
      {
        threadId,
        agentKey: "fixer",
        fromKey: `user:${ADMIN}`,
        text: 'Ada said yes to: "I\'m about to email the March newsletter to 2,400 subscribers.". Go ahead.',
        // The worker's next turn may do that step in the browser too.
        approved: true,
        // Sent again on the next start if the app quits first.
        approvalId: card?._id,
      },
    ]);
    expect(wakes()).toEqual([]);
    expect(
      await run(context.workerMessageGate, { threadId, workerKey: "fixer" })
    ).toBeNull();
  });

  test("a no tells the worker not to do it", async () => {
    await askStep();
    const [card] = activities("approval");
    await run(threads.resolveApproval, {
      activityId: card?._id,
      approve: false,
    });
    expect(toWorkers.at(-1)?.text).toContain("said no to");
    expect(toWorkers.at(-1)?.text).toContain("Don't do it");
  });

  test("Never ask mode files nothing: the worker goes ahead", async () => {
    await setMode("bypassPermissions");
    expect(await askStep()).toBe(workerReports.STEP_NOT_NEEDED);
    expect(activities("approval")).toEqual([]);
  });
});

describe("a new thread without a picked repository", () => {
  test("uses the creator's last one, else the workspace's best guess", async () => {
    const other = await db.insert("repositories", {
      organizationId: ORG,
      fullName: "acme/api",
      defaultBranch: "main",
    });
    const create = async () => {
      const made = await run<{ threadId: string }>(threads.create, {
        title: "Next",
        brief: "Do it",
      });
      return (await db.get("threads", made.threadId))?.repositoryId;
    };
    const guess = await create();
    expect(guess).toBeDefined();
    const last = guess === other ? repoId : other;
    await run(threads.create, {
      title: "Picked",
      brief: "Do it",
      repositoryId: last,
    });
    expect(await create()).toBe(last);
  });
});

describe("prompt", () => {
  test("lists connected services without a grant, and how to ask", () => {
    const text = mcp.mcpInstructions([], 0, false, {
      canAsk: true,
      names: ["Linear (linear)"],
    });
    expect(text).toContain("not granted to you: Linear (linear)");
    expect(text).toContain("orchestrators_set_grants");
  });
});
