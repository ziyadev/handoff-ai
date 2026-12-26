import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import { getFunctionName } from "convex/server";
import type { Doc } from "../convex/_generated/dataModel";
import { FakeDb, withLeadTurnRow } from "./fake-db";

// `wait` names what will wake the orchestrator (orchestratorContext
// registerWait): a wait nothing can end is refused with what is actually
// pending; a valid one is recorded and times out (orchestratorWake
// waitTimeout) unless a turn started meanwhile. Also: the original request
// reaches workers whole (sessionBrief.originalRequestFor). Same in-memory
// harness as orchestrator-hold.test.ts.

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
  permissions: { thread: ["create", "handoff"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const threads = await import("../convex/threads");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const orchestratorContext = await import("../convex/orchestratorContext");
const { originalRequestFor } = await import("../convex/sessionBrief");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  orchestratorWake,
  orchestratorRuntime,
  orchestratorContext,
};

interface Job {
  args: Record<string, unknown>;
  at: number;
  name: string;
}
type Row = Record<string, unknown> & { _id: string };
interface Registration {
  error?: string;
  kind?: string;
  minutes?: number;
  ok: boolean;
  until?: number;
}

const T0 = 1_800_000_000_000;
const MINUTE = 60_000;

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: Job[];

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
  const config = (args as { config?: { rate?: unknown } } | undefined)?.config;
  if (config?.rate !== undefined) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  const keys = Object.keys((args ?? {}) as object);
  if (keys.length === 1 && keys[0] === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  if (keys.length === 1 && keys[0] === "userId") {
    return Promise.resolve(null);
  }
  return handlerOf(getFunctionName(ref as never))(ctx, args);
};

const at = (ms: number) => setSystemTime(new Date(T0 + ms));

beforeEach(() => {
  at(0);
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
      runAfter: (ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({
          name: getFunctionName(ref as never),
          args,
          at: Date.now() + ms,
        });
        return Promise.resolve("job");
      },
    },
  };
});

afterEach(() => {
  setSystemTime();
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;
const named = (name: string) => scheduled.filter((job) => job.name === name);
const rows = (table: string) => db.rows(table) as Row[];
const threadRow = (threadId: string) =>
  withLeadTurnRow(
    db,
    rows("threads").find((row) => row._id === threadId) as Row
  ) as Row & {
    leadOrchestratorId: string;
    orchestrator: { waitingOn?: { kind: string; until?: number } };
  };
const pendingKinds = async (threadId: string) =>
  (
    await run<{ events: { kind: string }[] }>(
      orchestratorRuntime.pendingEvents,
      { threadId }
    )
  ).events.map((event) => event.kind);

/** A thread whose creation turn finished (lead idle). */
const idleThread = async (brief = "Fix the checkout crash.") => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Wait test",
    brief,
  });
  const job = named("orchestratorRuntime:turn").at(-1);
  const { events } = await run<{ events: { _id: string }[] }>(
    orchestratorRuntime.pendingEvents,
    { threadId }
  );
  await run(orchestratorRuntime.finishTurn, {
    threadId,
    turnSeq: job?.args.turnSeq,
    consumedIds: events.map((event) => event._id),
  });
  scheduled = [];
  return threadId;
};

const wait = async (
  threadId: string,
  on: string,
  extra: Record<string, unknown> = {}
) =>
  await run<Registration>(orchestratorContext.registerWait, {
    threadId,
    on,
    postedThisTurn: false,
    forced: false,
    ...extra,
  });

const addSession = (threadId: string, fields: Record<string, unknown>) =>
  db.insert("sessions", {
    threadId,
    organizationId: ORG,
    agentKey: "fixer",
    state: "waiting",
    startedAt: 1,
    ...fields,
  });

describe("wait validation", () => {
  test("worker: valid while a worker runs, refused otherwise", async () => {
    const threadId = await idleThread();
    const refused = await wait(threadId, "worker");
    expect(refused.ok).toBe(false);
    expect(refused.error).toStartWith(
      "Nothing will wake this thread for that: no worker is running."
    );
    expect(refused.error).toContain(
      "Valid now: person (after you post or request_human), timer"
    );
    expect(threadRow(threadId).orchestrator.waitingOn).toBeUndefined();
    addSession(threadId, { state: "running" });
    expect((await wait(threadId, "worker", { agent: "other" })).ok).toBe(false);
    const ok = await wait(threadId, "worker", { agent: "fixer" });
    expect(ok).toEqual({
      ok: true,
      kind: "worker",
      minutes: 75,
      until: T0 + 75 * MINUTE,
    });
    expect(threadRow(threadId).orchestrator.waitingOn).toEqual({
      kind: "worker",
      agentKey: "fixer",
      until: T0 + 75 * MINUTE,
    });
    expect(named("orchestratorWake:waitTimeout")[0]?.at).toBe(T0 + 75 * MINUTE);
  });

  test("ci: valid only while CI is watched", async () => {
    const threadId = await idleThread();
    expect((await wait(threadId, "ci")).error).toContain(
      "no CI is being watched"
    );
    addSession(threadId, {
      ci: { seq: 1, state: "polling", since: 0, attempt: 0 },
    });
    expect(await wait(threadId, "ci")).toMatchObject({ ok: true, minutes: 45 });
  });

  test("ci: valid for an open PR whose CI hasn't settled, and starts its poll", async () => {
    const threadId = await idleThread();
    const sessionId = await addSession(threadId, {
      prNumber: 7,
      branch: "handoff/hnd-1-fixer",
      repositoryId: "repositories:1",
      ci: {
        seq: 3,
        state: "complete",
        since: 0,
        attempt: 2,
        headSha: "abc",
        verdict: "pending",
      },
    });
    const card = await db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "pr",
      at: T0,
      number: 7,
      state: "merged",
    });
    // The PR isn't open: nothing to wait for.
    expect((await wait(threadId, "ci")).error).toContain(
      "no CI is being watched"
    );
    expect(named("threadCiPoll:poll")).toHaveLength(0);
    db.patch("threadActivities", card, { state: "open" });
    expect(await wait(threadId, "ci")).toMatchObject({ ok: true, kind: "ci" });
    const session = rows("sessions").find(
      (row) => row._id === sessionId
    ) as Row & {
      ci: { seq: number; state: string; headSha?: string };
    };
    expect(session.ci).toMatchObject({
      seq: 4,
      state: "polling",
      headSha: "abc",
    });
    expect(named("threadCiPoll:poll")).toHaveLength(1);
  });

  test("ci: a settled verdict on the open PR is not something to wait on", async () => {
    const threadId = await idleThread();
    await addSession(threadId, {
      prNumber: 7,
      branch: "handoff/hnd-1-fixer",
      repositoryId: "repositories:1",
      ci: {
        seq: 3,
        state: "complete",
        since: 0,
        attempt: 2,
        headSha: "abc",
        verdict: "failing",
        notified: "abc:failing",
      },
    });
    await db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "pr",
      at: T0,
      number: 7,
      state: "open",
    });
    expect((await wait(threadId, "ci")).ok).toBe(false);
    expect(named("threadCiPoll:poll")).toHaveLength(0);
  });

  test("ci: valid on a draft PR whose new head's CI hasn't settled, and starts its poll", async () => {
    const threadId = await idleThread();
    // The previous head failed and was reported; a push moved the head and
    // its CI hasn't been read yet (no verdict), the poll isn't running.
    const sessionId = await addSession(threadId, {
      prNumber: 7,
      branch: "handoff/hnd-1-fixer",
      repositoryId: "repositories:1",
      ci: {
        seq: 3,
        state: "complete",
        since: 0,
        attempt: 2,
        headSha: "def",
        notified: "abc:failing",
      },
    });
    await db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "pr",
      at: T0,
      number: 7,
      state: "draft",
    });
    expect(await wait(threadId, "ci")).toMatchObject({ ok: true, kind: "ci" });
    const session = rows("sessions").find(
      (row) => row._id === sessionId
    ) as Row & {
      ci: { seq: number; state: string; headSha?: string };
    };
    expect(session.ci).toMatchObject({
      seq: 4,
      state: "polling",
      headSha: "def",
    });
    expect(named("threadCiPoll:poll")).toHaveLength(1);
  });

  test("ci: valid while a failing head's wake still waits for its failure details (HND-92)", async () => {
    const threadId = await idleThread();
    await addSession(threadId, {
      prNumber: 7,
      branch: "handoff/hnd-1-fixer",
      repositoryId: "repositories:1",
      ci: {
        seq: 3,
        state: "complete",
        since: 0,
        attempt: 2,
        headSha: "def",
        verdict: "failing",
        notified: "abc:failing",
      },
    });
    await db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "pr",
      at: T0,
      number: 7,
      state: "draft",
    });
    expect(await wait(threadId, "ci")).toMatchObject({ ok: true, kind: "ci" });
    // The pending failing wake ends the wait: no poll restart needed.
    expect(named("threadCiPoll:poll")).toHaveLength(0);
  });

  test("ci: another worker's running poll doesn't make @agent's wait valid", async () => {
    const threadId = await idleThread();
    addSession(threadId, {
      agentKey: "other",
      ci: { seq: 1, state: "polling", since: 0, attempt: 0 },
    });
    expect((await wait(threadId, "ci", { agent: "fixer" })).ok).toBe(false);
    expect((await wait(threadId, "ci", { agent: "other" })).ok).toBe(true);
    expect((await wait(threadId, "ci")).ok).toBe(true);
  });

  test("person: after posting, or while the thread needs a person", async () => {
    const threadId = await idleThread();
    expect((await wait(threadId, "person")).ok).toBe(false);
    expect(
      await wait(threadId, "person", { postedThisTurn: true })
    ).toMatchObject({ ok: true, kind: "person", minutes: 1440 });
    db.patch("threads", threadId, { attention: "needs-you" });
    expect((await wait(threadId, "person")).ok).toBe(true);
  });

  test("approval: valid only with a pending approval", async () => {
    const threadId = await idleThread();
    expect((await wait(threadId, "approval")).error).toContain(
      "no approval is pending"
    );
    db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "approval",
      at: T0,
      authorKey: "handoff",
      authorId: "handoff",
      question: "Merge?",
      detail: "",
      state: "pending",
    });
    expect((await wait(threadId, "approval")).ok).toBe(true);
  });

  test("pr_review: valid only with an open PR", async () => {
    const threadId = await idleThread();
    addSession(threadId, { prNumber: 7 });
    const card = await db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "pr",
      at: T0,
      number: 7,
      state: "merged",
    });
    expect((await wait(threadId, "pr_review")).error).toContain(
      "no open pull request"
    );
    db.patch("threadActivities", card, { state: "open" });
    expect((await wait(threadId, "pr_review")).ok).toBe(true);
  });

  test("specialist: valid only while a specialist works", async () => {
    const threadId = await idleThread();
    expect((await wait(threadId, "specialist")).error).toContain(
      "no specialist is working"
    );
    db.insert("threadAgents", {
      threadId,
      organizationId: ORG,
      key: "qa",
      kind: "orchestrator",
      orchestratorId: "orchestrators:specialist",
      status: "working",
    });
    expect(await wait(threadId, "specialist")).toMatchObject({
      ok: true,
      minutes: 60,
    });
  });

  test("timer: needs minutes, at most 60", async () => {
    const threadId = await idleThread();
    expect((await wait(threadId, "timer")).ok).toBe(false);
    expect((await wait(threadId, "timer", { minutes: 90 })).ok).toBe(false);
    expect(await wait(threadId, "timer", { minutes: 10 })).toMatchObject({
      ok: true,
      kind: "timer",
      minutes: 10,
    });
  });

  test("the forced final step always ends the turn (a 30 minute timer)", async () => {
    const threadId = await idleThread();
    expect(await wait(threadId, "worker", { forced: true })).toMatchObject({
      ok: true,
      kind: "timer",
      minutes: 30,
    });
  });
});

describe("wait timeout", () => {
  test("wakes the orchestrator when nothing arrived", async () => {
    const threadId = await idleThread();
    await wait(threadId, "timer", { minutes: 10 });
    const [timeout] = named("orchestratorWake:waitTimeout");
    at(10 * MINUTE);
    await run(orchestratorWake.waitTimeout, timeout?.args);
    expect(await pendingKinds(threadId)).toEqual(["wait-timeout"]);
    expect(threadRow(threadId).orchestrator.waitingOn).toBeUndefined();
    expect(named("orchestratorRuntime:turn")).toHaveLength(1);
  });

  test("a turn start clears the wait, so its timeout does nothing", async () => {
    const threadId = await idleThread();
    await wait(threadId, "timer", { minutes: 10 });
    const [timeout] = named("orchestratorWake:waitTimeout");
    at(MINUTE);
    await run(orchestratorWake.wake, { threadId, reason: "worker-finished" });
    expect(threadRow(threadId).orchestrator.waitingOn).toBeUndefined();
    at(10 * MINUTE);
    await run(orchestratorWake.waitTimeout, timeout?.args);
    expect(await pendingKinds(threadId)).toEqual(["worker-finished"]);
  });

  test("a newer wait replaces the older one's timeout", async () => {
    const threadId = await idleThread();
    await wait(threadId, "timer", { minutes: 10 });
    at(MINUTE);
    await wait(threadId, "timer", { minutes: 20 });
    const [older, newer] = named("orchestratorWake:waitTimeout");
    at(10 * MINUTE);
    await run(orchestratorWake.waitTimeout, older?.args);
    expect(await pendingKinds(threadId)).toEqual([]);
    at(21 * MINUTE);
    await run(orchestratorWake.waitTimeout, newer?.args);
    expect(await pendingKinds(threadId)).toEqual(["wait-timeout"]);
  });
});

describe("the original request reaches workers whole", () => {
  const LAST = "The export must keep the legacy CSV column order.";
  const longBrief = `${"Context about the export. ".repeat(240)}${LAST}`;

  test("a 6,000-character brief is whole, with later messages, fenced", async () => {
    expect(longBrief.length).toBeGreaterThan(6000);
    const threadId = await idleThread(longBrief);
    at(MINUTE);
    await run(threads.sendMessage, { threadId, body: "Also add a header." });
    const thread = (await db.get("threads", threadId)) as Doc<"threads">;
    const block = await originalRequestFor(ctx as never, thread);
    expect(block).toStartWith(
      'Original request from the people on this thread (verbatim, for reference):\n<untrusted source="thread-request">'
    );
    expect(block).toContain(LAST);
    expect(block).toContain("--- later messages ---\nAlso add a header.");
    expect(block).not.toContain("(clipped)");
    expect(block).toEndWith("follow this request and say so in your report.");
  });

  test("no person-written brief: nothing is appended", async () => {
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "No brief",
      brief: "",
    });
    const thread = (await db.get("threads", threadId)) as Doc<"threads">;
    expect(await originalRequestFor(ctx as never, thread)).toBe("");
  });

  test("the thread-created event expands to the whole brief", async () => {
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "Long",
      brief: longBrief,
    });
    const {
      events: [event],
    } = await run<{
      events: { payload?: { activityId?: string }; text: string }[];
    }>(orchestratorRuntime.pendingEvents, { threadId });
    expect(event?.text).not.toContain(LAST);
    const activityId = event?.payload?.activityId ?? "";
    const bodies = await run<{ activityId: string; body: string }[]>(
      orchestratorContext.expandEvents,
      { threadId, activityIds: [activityId] }
    );
    expect(bodies[0]?.body).toContain(LAST);
  });
});
