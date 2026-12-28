import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb, setLeadTurnRow } from "./fake-db";

const PR_WORDS = /pull request|\bPRs?\b|\bCI\b/u;

// Research tasks (taskResearch.ts): a task without a folder or repository.
// create_task never falls back to the person's default folder, delegating
// without a repository starts a scratch session (no branch, no PR), the
// worker's findings land as a report card, and once the lead answered the
// task closes as Done and its findings go to the chat it came from.

const ORG = "org_1";
const DANA = "user_dana";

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
const orchestratorTasks = await import("../convex/orchestratorTasks");
const orchestratorWake = await import("../convex/orchestratorWake");
const taskResearch = await import("../convex/taskResearch");
const { postReportedUpdate } = await import("../convex/workerReports");
const { buildScratchHarnessPrompt } = await import("../convex/threadModel");
const { seedFullTeam } = await import("./fixtures/full-team");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  orchestratorTasks,
  orchestratorWake,
  taskResearch,
};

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
];

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

const handlerOf = (name: string): Handler => {
  const [module = "", fn = ""] = name.split(":");
  const registered = MODULES[module]?.[fn] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

const callRef = (ref: unknown, args: unknown) => {
  const keys = Object.keys((args ?? {}) as object);
  if (
    (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
    undefined
  ) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  if (keys.length === 1 && keys[0] === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  return handlerOf(getFunctionName(ref as never))(ctx, args);
};

const makeCtx = (fakeDb: FakeDb) => {
  Object.assign(fakeDb, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  return {
    db: fakeDb,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
      runAt: (_at: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
    },
  };
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];
const rowOf = (table: string, id: string) => {
  const row = rows(table).find((item) => item._id === id);
  if (!row) {
    throw new Error(`missing ${table} ${id}`);
  }
  return row;
};
const messagesOf = (threadId: string) =>
  rows("threadActivities").filter(
    (row) => row.threadId === threadId && row.type === "message"
  );

/** A local folder the person added earlier (the old default fallback). */
const addDocumentsFolder = () =>
  db.insert("repositories", {
    organizationId: ORG,
    owner: "local",
    name: "Documents",
    fullName: "local/Documents",
    defaultBranch: "main",
    private: true,
    htmlUrl: "file:///home/dana/Documents",
    cloneUrl: "file:///home/dana/Documents",
    localPath: "/home/dana/Documents",
    direct: true,
    addedBy: DANA,
    addedAt: 1,
    updatedAt: 1,
    sandboxSize: "small",
  });

const openChat = async () => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Chat",
    brief: "Hi!",
    repositoryId: null,
  });
  db.patch("threads", threadId, { kind: "chat" });
  return threadId;
};

const researchTask = async () => {
  const chatId = await openChat();
  const created = await run<{ threadId: string; link: string }>(
    orchestratorTasks.createTaskFromChat,
    {
      chatId,
      title: "Research orchestrators",
      brief:
        'Dana asked: "build me an orchestrator with its agents". Research how.',
    }
  );
  return { chatId, ...created };
};

const delegateResearch = (threadId: string) =>
  run<{ branch?: string; sessionId: string }>(threadOps.delegate, {
    threadId,
    roleSlug: "investigator",
    task: "Research how orchestrators delegate to agents.",
  });

/** The worker's turn ended with report_result (sessions.finishTurn). */
const reportFindings = async (threadId: string, sessionId: string) => {
  db.patch("sessions", sessionId, { state: "waiting", runnerName: "r1" });
  const session = rowOf("sessions", sessionId);
  await postReportedUpdate(
    ctx as never,
    session as never,
    rowOf("threads", threadId) as never,
    {
      at: Date.now(),
      facts: [],
      report: {
        organizationId: ORG,
        threadId,
        sessionId,
        agentKey: String(session.agentKey),
        status: "done",
        summary: "An orchestrator plans, delegates to role agents and checks.",
        facts: [],
        findings: [
          {
            title: "Lead plus workers",
            severity: "info",
            detail: "One lead model splits the work into tasks for workers.",
          },
        ],
        at: Date.now(),
      } as never,
      wake: { pushed: false },
    }
  );
};

/** The lead between turns (no turn running, nothing queued). */
const leadIdle = (threadId: string) =>
  setLeadTurnRow(db, threadId, { running: false, pendingWakes: 0 });

beforeEach(async () => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
  await seedFullTeam(ctx as never, ORG);
});

describe("create_task without a folder", () => {
  test("never falls back to the person's default folder", async () => {
    await addDocumentsFolder();
    const { threadId } = await researchTask();
    const task = rowOf("threads", threadId);
    expect(task.repositoryId).toBeUndefined();
    expect(task.repoFullName).toBeUndefined();
    const view = await run<{ hasFolder: boolean }>(threads.get, {
      id: threadId,
    });
    expect(view.hasFolder).toBe(false);
  });
});

describe("create_task with status backlog", () => {
  test("creates the ticket in Backlog and starts nothing", async () => {
    const chatId = await openChat();
    const created = await run<{ threadId: string }>(
      orchestratorTasks.createTaskFromChat,
      {
        chatId,
        title: "Build an orchestrator",
        brief: "Sketch how a lead orchestrator splits work across agents.",
        status: "backlog",
      }
    );
    const task = rowOf("threads", created.threadId);
    expect(task.status).toBe("backlog");
    expect((task.orchestrator as { running: boolean }).running).toBe(false);
    expect(
      scheduled.some((job) => job.name.startsWith("orchestratorAgent:"))
    ).toBe(false);
    expect(rows("sessions")).toHaveLength(0);
    // Default: To-do, its lead woken right away.
    const started = await run<{ threadId: string }>(
      orchestratorTasks.createTaskFromChat,
      { chatId, title: "Now", brief: "Do it now." }
    );
    expect(rowOf("threads", started.threadId).status).toBe("todo");
  });
});

describe("create_task tickets go straight to the point", () => {
  test("stores the description verbatim, links related tasks, adds no chatter", async () => {
    const { threadId: sourceId } = await researchTask();
    const sourceKey = `HND-${rowOf("threads", sourceId).number}`;
    const chatId = await openChat();
    const description =
      "Build a video-trim tool: cut a clip by start/end time. Done when a 10 s clip exports.";
    const created = await run<{ threadId: string }>(
      orchestratorTasks.createTaskFromChat,
      {
        chatId,
        title: "Video trim tool",
        brief: description,
        status: "backlog",
        relatedTaskKeys: [sourceKey],
        orchestrator: "QA",
      }
    );
    const task = rowOf("threads", created.threadId);
    expect(task.status).toBe("backlog");
    const messages = messagesOf(created.threadId);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.body).toBe(description);
    // Only the "opened" event: no status move, no self-assign.
    const events = rows("threadActivities").filter(
      (row) => row.threadId === created.threadId && row.type === "event"
    );
    expect(events.map((row) => row.kind)).toEqual(["opened"]);
    const links = rows("threadLinks").filter(
      (row) => row.threadId === created.threadId
    );
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      kind: "task",
      provider: "handoff",
      ref: sourceKey,
    });
    // The specialist is a stored plan, not prose; it gets the task on start.
    const qa = rows("orchestrators").find((row) => row.slug === "qa");
    expect(qa).toBeDefined();
    expect(task.plannedOrchestratorId).toBe(qa?._id);
    await run(threads.setStatus, {
      threadId: created.threadId,
      status: "todo",
    });
    expect(
      rowOf("threads", created.threadId).plannedOrchestratorId
    ).toBeUndefined();
    const joined = rows("threadAgents").find(
      (row) =>
        row.threadId === created.threadId && row.orchestratorId === qa?._id
    );
    expect(joined).toBeDefined();
  });

  test("refuses an unknown related task", async () => {
    const chatId = await openChat();
    await expect(
      run(orchestratorTasks.createTaskFromChat, {
        chatId,
        title: "X",
        brief: "Y",
        relatedTaskKeys: ["HND-999"],
      })
    ).rejects.toThrow("No task");
  });
});

describe("delegating without a repository", () => {
  test("starts a scratch session: no repository, branch or PR", async () => {
    await addDocumentsFolder();
    const { threadId } = await researchTask();
    const delegated = await delegateResearch(threadId);
    expect(delegated.branch).toBeUndefined();
    const session = rowOf("sessions", delegated.sessionId);
    expect(session.repositoryId).toBeUndefined();
    expect(session.branch).toBeUndefined();
    expect(session.prNumber).toBeUndefined();
    // The thread stays folderless; the run is started.
    expect(rowOf("threads", threadId).repositoryId).toBeUndefined();
    expect(
      scheduled.some((job) => job.name === "threadRuns:startSessionRun")
    ).toBe(true);
  });

  test("the scratch prompt has no git rules", () => {
    const prompt = buildScratchHarnessPrompt({
      instructions: "You investigate.",
      key: "investigator",
      task: "Research orchestrators.",
      threadKey: "HND-4",
      threadTitle: "Research",
    });
    expect(prompt).toContain("no project folder");
    expect(prompt).toContain("report_result");
    expect(prompt).not.toContain("work branch");
    expect(prompt).not.toContain("git merge");
    // Any kind of work: no pull requests or CI, and files it makes are linked.
    expect(prompt).not.toMatch(PR_WORDS);
    expect(prompt).toContain("[name](/absolute/path)");
  });
});

describe("closing a research task", () => {
  test("closes once the lead answered after the findings, and tells the chat", async () => {
    const { chatId, threadId, link } = await researchTask();
    const delegated = await delegateResearch(threadId);
    await reportFindings(threadId, delegated.sessionId);
    const card = rows("threadActivities").find(
      (row) => row.threadId === threadId && row.type === "report"
    );
    expect(card?.findings).toHaveLength(1);
    // Not answered yet: the lead hasn't posted since the report.
    expect(await run(taskResearch.closeIfAnswered, { threadId })).toBe(false);
    await run(threadOps.postMessage, {
      threadId,
      text: "Built around a lead that delegates to role agents.",
    });
    // The lead's turn ended (orchestratorWake.endTurn schedules the check).
    leadIdle(threadId);
    expect(await run(taskResearch.closeIfAnswered, { threadId })).toBe(true);
    expect(rowOf("threads", threadId).status).toBe("done");
    const report = String(messagesOf(chatId).at(-1)?.body);
    // One plain line: the findings stay in the task (its card links it).
    expect(report).toBe(`${link} Research orchestrators is finished.`);
    expect(report).not.toContain("Lead plus workers");
    // Done once: running it again changes nothing.
    expect(await run(taskResearch.closeIfAnswered, { threadId })).toBe(false);
  });

  test("a task with a folder never closes on its own", async () => {
    const repositoryId = await addDocumentsFolder();
    const { threadId } = await researchTask();
    db.patch("threads", threadId, { repositoryId });
    const delegated = await delegateResearch(threadId);
    db.patch("sessions", delegated.sessionId, { state: "waiting" });
    await run(threadOps.postMessage, { threadId, text: "Done here." });
    leadIdle(threadId);
    expect(await run(taskResearch.closeIfAnswered, { threadId })).toBe(false);
    expect(rowOf("threads", threadId).status).not.toBe("done");
  });

  test("a worker still running keeps it open", async () => {
    const { threadId } = await researchTask();
    await delegateResearch(threadId);
    await run(threadOps.postMessage, { threadId, text: "On it." });
    leadIdle(threadId);
    expect(await run(taskResearch.closeIfAnswered, { threadId })).toBe(false);
  });
});
