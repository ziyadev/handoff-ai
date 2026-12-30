import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// A worker's pending approval across an app restart (approvalRestart.ts):
// an answer the app took but never got to the worker is sent again with the
// same message id; a request whose worker can't take an answer any more is
// closed as interrupted and offers Try again. Same harness as
// ask-first-gate.test.ts, with the real worker delivery.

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
const approvalRestart = await import("../convex/approvalRestart");
const threadOps = await import("../convex/threadOps");
const context = await import("../convex/orchestratorContext");
const workerReports = await import("../convex/workerReports");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };
const MODULES: Record<string, Record<string, unknown>> = {
  approvalRestart,
  threads,
  threadOps,
  orchestratorContext: context,
};

let db: FakeDb;
let ctx: Record<string, unknown>;
/** Functions scheduled, in order. */
let scheduled: { name: string; args: Record<string, unknown> }[];
let threadId: string;
let leadId: string;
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
  scheduled = [];
  ctx = {
    db,
    runQuery: route,
    runMutation: route,
    scheduler: {
      runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: nameOfRef(ref), args });
        return Promise.resolve("job");
      },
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
  await db.insert("repositories", {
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
    runnerName: "runner_fixer",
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

const card = () => activities("approval")[0] as Row;
const messageRuns = () =>
  scheduled.filter((call) => call.name === "threadRuns:messageRun");
const restart = () =>
  run<{ pending: number; interrupted: number; redelivered: number }>(
    approvalRestart.recoverAfterRestart,
    {}
  );
const endSession = (state: string) =>
  db.patch("sessions", sessionId, { state, endedAt: 2 });

describe("an answer the app took but never got to the worker", () => {
  test("is sent again on the next start, with the same message id", async () => {
    await askStep();
    await run(threads.resolveApproval, {
      activityId: card()._id,
      approve: true,
    });
    const [first] = messageRuns();
    const messageId = `approval:${card()._id}`;
    expect(first?.args).toMatchObject({
      sessionId,
      messageId,
      approvalId: card()._id,
    });
    // Marked until the runtime has it.
    expect(card().undeliveredAnswer).toMatchObject({
      sessionId,
      messageId,
      text: first?.args.text,
    });
    // The yes travels with it: the worker may do the step in the browser.
    expect(String(first?.args.text)).toContain("said yes to");

    // The app quits before messageRun ran; the next start sends it again.
    expect(await restart()).toEqual({
      pending: 0,
      interrupted: 0,
      redelivered: 1,
    });
    expect(messageRuns().at(-1)?.args).toEqual(first?.args as never);

    // The runtime took it: never sent a third time.
    await run(approvalRestart.answerSettled, { approvalId: card()._id });
    expect(card().undeliveredAnswer).toBeUndefined();
    await restart();
    expect(messageRuns()).toHaveLength(2);
  });

  test("too old to send, it goes to the orchestrator", async () => {
    await askStep();
    await run(threads.resolveApproval, {
      activityId: card()._id,
      approve: false,
    });
    const answer = card().undeliveredAnswer as Record<string, unknown>;
    await db.patch("threadActivities", card()._id, {
      undeliveredAnswer: { ...answer, at: Date.now() - 2 * 86_400_000 },
    });
    expect((await restart()).redelivered).toBe(0);
    expect(wakes()[0]).toMatchObject({
      payload: { activityId: card()._id, approved: false },
    });
  });

  test("goes to the orchestrator if the worker ended meanwhile", async () => {
    await askStep();
    await run(threads.resolveApproval, {
      activityId: card()._id,
      approve: true,
    });
    await endSession("failed");
    expect((await restart()).redelivered).toBe(0);
    expect(card().undeliveredAnswer).toBeUndefined();
    const [wake] = wakes();
    expect(wake).toMatchObject({
      kind: "approval",
      payload: { activityId: card()._id, approved: true },
    });
    expect(String(wake?.text)).toContain(
      "@fixer didn't get this answer before Handoff closed"
    );
  });
});

describe("a request still waiting when the app closed", () => {
  test("stays pending, in front of the person, while its worker can answer", async () => {
    await askStep();
    await db.patch("threads", threadId, { attention: "none" });
    expect(await restart()).toEqual({
      pending: 1,
      interrupted: 0,
      redelivered: 0,
    });
    expect(card().state).toBe("pending");
    expect((await db.get("threads", threadId))?.attention).toBe("needs-you");
  });

  test("whose worker can't take an answer offers Try again, once", async () => {
    await askStep();
    await endSession("failed");
    expect(await restart()).toEqual({
      pending: 0,
      interrupted: 1,
      redelivered: 0,
    });
    expect(card()).toMatchObject({
      state: "superseded",
      supersededReason: "interrupted",
    });
    // Never silently: the task still needs the person (Try again).
    expect((await db.get("threads", threadId))?.attention).toBe("needs-you");
    // A yes can't reach it any more.
    await expect(
      run(threads.resolveApproval, { activityId: card()._id, approve: true })
    ).rejects.toThrow();

    await run(approvalRestart.retry, { activityId: card()._id });
    expect(card().retriedAt).toBeNumber();
    expect(card().resolvedBy).toBe(`user:${ADMIN}`);
    expect((await db.get("threads", threadId))?.attention).toBe("none");
    const [wake] = wakes();
    expect(wake).toMatchObject({
      kind: "approval-retry",
      payload: { activityId: card()._id, userId: ADMIN },
    });
    expect(String(wake?.text)).toContain("Have @fixer do that step again");

    // A second press does nothing more.
    await run(approvalRestart.retry, { activityId: card()._id });
    expect(wakes()).toHaveLength(1);
  });

  test("Try again only for a request a restart cut off", async () => {
    await askStep();
    await expect(
      run(approvalRestart.retry, { activityId: card()._id })
    ).rejects.toThrow("doesn't need Try again");
  });
});
