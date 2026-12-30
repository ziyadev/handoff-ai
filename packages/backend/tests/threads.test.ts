import { beforeEach, describe, expect, mock, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb, setLeadTurnRow, withLeadTurnRow } from "./fake-db";

// Threads runtime (docs/threads-runtime-design.md): mention parsing, the
// orchestrator message cap, wake-up coalescing, the runtime run callback and
// signal -> thread idempotency. Handlers run against an in-memory db; the
// workspace guards read `viewer`, scheduled functions are queued and run by
// hand, the rate limiter always allows and Better Auth's member list is MEMBERS.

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
  {
    memberId: "m2",
    userId: "user_sam",
    role: "member",
    createdAt: 2,
    name: "Sam Ortiz",
    email: "sam@example.com",
    image: null,
  },
];

const active = () => ({
  userId: USER,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"] },
  isFallback: false,
});

/** When set, `requirePermission` refuses (a member without `thread:create`). */
let denyPermission = false;
/** When set, only `agent:manage` is refused (a member who can't manage agents). */
let denyAgentManage = false;

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: (_ctx: unknown, permissions: Record<string, unknown>) =>
    denyPermission || (denyAgentManage && "agent" in permissions)
      ? Promise.reject(
          new ConvexError({ code: "forbidden", message: "Not allowed." })
        )
      : Promise.resolve(active()),
}));

const threads = await import("../convex/threads");
const orchestratorsModule = await import("../convex/orchestrators");
const threadOps = await import("../convex/threadOps");
const orchestratorMerge = await import("../convex/orchestratorMerge");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const sessions = await import("../convex/sessions");
const sessionQueue = await import("../convex/sessionQueue");
const threadDispatch = await import("../convex/threadDispatch");
const threadSummaries = await import("../convex/threadSummaries");
const workerReports = await import("../convex/workerReports");
const { sessionEndOutcome } = await import("../convex/agentActivity");
const apiTokens = await import("../convex/apiTokens");
const { hashToken } = await import("../convex/apiTokenModel");
const { parseMentions, checkOrchestratorMessage, clampSummary, memberHandles } =
  await import("../convex/threadModel");
const { parseRunEvent } = await import("../convex/runProtocol");
const harnesses = await import("../convex/harnesses");
const threadRunsFns = await import("../convex/threadRuns");
const { parseCiEvent } = await import("../convex/threadCi");
const { parseLinkUrl } = await import("../convex/threadLinkParse");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
// The model never runs here: a turn whose setup loads nothing ends done
// (orchestratorAgent.runOrchestratorTurn) and consumes its events.
const orchestratorContextStub = {
  load: { _handler: () => Promise.resolve(null) },
};

const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  orchestratorWake,
  orchestratorRuntime,
  orchestratorContext: orchestratorContextStub,
  sessions,
  threadDispatch,
  threadSummaries,
  workerReports,
  apiTokens,
};

type Row = Record<string, unknown> & { _id: string };

const TOO_LONG = /281 characters; the limit is 280/u;
const NO_HEADINGS = /no headings/u;
const NO_LISTS = /bullet lists/u;
const NO_SUMMARY = /Summary/u;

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

const isRateLimitCall = (args: unknown) =>
  (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
  undefined;
const isListMembers = (args: unknown) => {
  const keys = Object.keys((args ?? {}) as object);
  return keys.length === 1 && keys[0] === "organizationId";
};

const callRef = (ref: unknown, args: unknown) => {
  if (isRateLimitCall(args)) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  if (isListMembers(args)) {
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
    },
  };
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];
const scheduledNamed = (name: string) =>
  scheduled.filter((job) => job.name === name);

/** Runs (and removes) the first queued job with this name. */
const runNext = async (name: string) => {
  const index = scheduled.findIndex((queued) => queued.name === name);
  const [job] = index === -1 ? [] : scheduled.splice(index, 1);
  if (!job) {
    throw new Error(`nothing scheduled for ${name}`);
  }
  return await handlerOf(job.name)(ctx, job.args);
};

/** Runs the queued summarize-and-post jobs (no API key: the clamp posts). */
const postUpdates = async () => {
  const jobs = scheduled.filter((job) =>
    job.name.endsWith("summarizeAndPostUpdate")
  );
  scheduled = scheduled.filter((job) => !jobs.includes(job));
  for (const job of jobs) {
    // biome-ignore lint/performance/noAwaitInLoops: posts must apply in order
    await handlerOf(job.name)(ctx, job.args);
  }
};

const thread = (id: string) =>
  withLeadTurnRow(
    db,
    rows("threads").find((row) => row._id === id) as Row
  ) as Row & {
    orchestrator: { pendingWakes: number; running: boolean; turnSeq?: number };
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

const createThread = async () =>
  await run<{ key: string; threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });

beforeEach(() => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
  denyPermission = false;
  denyAgentManage = false;
});

describe("pure helpers", () => {
  test("parseMentions finds unique lowercased handles", () => {
    expect(
      parseMentions("@Fixer can you check? cc @dana, @fixer and me@mail.com")
    ).toEqual(["fixer", "dana"]);
    expect(parseMentions("ping @fixer-2. and @investigator_")).toEqual([
      "fixer-2",
      "investigator",
    ]);
    expect(parseMentions("no mentions here")).toEqual([]);
  });

  test("member handles avoid agent keys and each other", () => {
    const handles = memberHandles(
      [
        { userId: "a", name: "Dana Lee" },
        { userId: "b", name: "dana Smith" },
        { userId: "c", name: "Handoff Bot" },
      ],
      ["handoff"]
    );
    expect([...handles.values()]).toEqual(["dana", "dana-2", "handoff-2"]);
  });

  test("orchestrator messages are capped at 280 plain characters", () => {
    expect(checkOrchestratorMessage("  On it.  ")).toBe("On it.");
    expect(() => checkOrchestratorMessage("x".repeat(281))).toThrow(TOO_LONG);
    expect(() => checkOrchestratorMessage("## Plan\nDo it")).toThrow(
      NO_HEADINGS
    );
    expect(() => checkOrchestratorMessage("- one\n- two")).toThrow(NO_LISTS);
    expect(() => checkOrchestratorMessage("Summary: done")).toThrow(NO_SUMMARY);
  });

  test("clampSummary keeps whole sentences within the limit", () => {
    const text = `Fixed the null check in formatAmount. ${"Long detail. ".repeat(30)}`;
    expect(clampSummary(text, 60)).toBe(
      "Fixed the null check in formatAmount. Long detail."
    );
    expect(clampSummary("a".repeat(300), 50).length).toBeLessThanOrEqual(50);
  });

  test("clampSummary never ends in an ellipsis and cuts at a word", () => {
    const long = `${"word ".repeat(60)}end`;
    const clamped = clampSummary(long, 50);
    expect(clamped.length).toBeLessThanOrEqual(50);
    expect(clamped).not.toContain("…");
    expect(clamped.endsWith("word")).toBe(true);
    expect(clampSummary("Fine, but then: ".repeat(20), 40).at(-1)).not.toBe(
      ":"
    );
  });

  test("parseRunEvent validates and clamps", () => {
    expect(parseRunEvent({ kind: "run" })).toBeNull();
    const parsed = parseRunEvent({
      kind: "run",
      organizationId: ORG,
      userId: USER,
      sessionId: "sessions:1",
      event: "turn-finished",
      items: [
        { type: "thought", text: "t".repeat(10_000) },
        { type: "bogus" },
        { type: "tool-call", tool: "bash", command: "ls" },
      ],
      result: { text: "Done.", pushed: true, additions: 3, costUsd: -1 },
    });
    expect(parsed?.items).toHaveLength(2);
    expect(
      (parsed?.items?.[0] as { text: string } | undefined)?.text.length
    ).toBe(4000);
    expect(parsed?.result).toEqual({
      text: "Done.",
      pushed: true,
      additions: 3,
    });
  });

  test("parseCiEvent reads workflow runs and merged PRs", () => {
    const repository = { full_name: "acme/shop" };
    expect(
      parseCiEvent("workflow_run", {
        repository,
        workflow_run: {
          id: 7,
          name: "CI",
          head_branch: "handoff/hnd-1-fixer",
          head_sha: "abc",
          status: "completed",
          conclusion: "failure",
        },
      })
    ).toMatchObject({ kind: "run", runKey: "run:7", status: "failed" });
    expect(
      parseCiEvent("pull_request", {
        repository,
        action: "closed",
        pull_request: { number: 4, merged: true, head: { ref: "b" } },
      })
    ).toMatchObject({ kind: "pr", action: "merged", number: 4 });
    expect(parseCiEvent("issues", { repository })).toBeNull();
  });

  test("parseLinkUrl recognises GitHub, Linear and Sentry", () => {
    expect(parseLinkUrl("github.com/acme/shop/pull/12")).toMatchObject({
      kind: "pull-request",
      ref: "#12",
    });
    expect(
      parseLinkUrl("https://linear.app/acme/issue/pay-214/fix-it")
    ).toMatchObject({ kind: "ticket", ref: "PAY-214", title: "Fix it" });
    expect(parseLinkUrl("https://example.com/x")).toBeNull();
  });
});

describe("threads and the orchestrator wake-up", () => {
  test("create opens a thread with its lead and wakes it once", async () => {
    const { key, threadId } = await createThread();
    expect(key).toBe("HND-1");
    const agents = rows("threadAgents");
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ key: "handoff", kind: "orchestrator" });
    const timeline = rows("threadActivities").map((row) => row.type);
    expect(timeline).toEqual(["event", "message"]);
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
    expect(thread(threadId).orchestrator.running).toBe(true);
    const second = await createThread();
    expect(second.key).toBe("HND-2");
  });

  test("wakes during a turn are coalesced into one next turn", async () => {
    const { threadId } = await createThread();
    // Two more events before the first turn runs: still one turn queued.
    await run(orchestratorWake.wake, { threadId, reason: "a" });
    await run(orchestratorWake.wake, { threadId, reason: "b" });
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
    expect(thread(threadId).orchestrator.pendingWakes).toBe(3);

    // The turn reads its events; another arrives mid-turn.
    const [job] = scheduledNamed("orchestratorRuntime:turn");
    scheduled = scheduled.filter((item) => item !== job);
    const { events: pending } = await run<{ events: { _id: string }[] }>(
      orchestratorRuntime.pendingEvents,
      { threadId }
    );
    expect(pending).toHaveLength(3);
    await run(orchestratorWake.wake, { threadId, reason: "late" });
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
    const outcome = await run(orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq: job?.args.turnSeq,
      consumedIds: pending.map((event) => event._id),
    });
    expect(outcome).toBe("rescheduled");
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);

    // The stub turn consumes the late event and the thread goes idle.
    await runNext("orchestratorRuntime:turn");
    expect(thread(threadId).orchestrator.running).toBe(false);
    expect(
      rows("orchestratorEvents").every((row) => row.consumedAt !== undefined)
    ).toBe(true);
  });

  test("wakes and a turn keep the lead's state off the thread doc", async () => {
    const { threadId } = await createThread();
    const threadPatches: Record<string, unknown>[] = [];
    const patch = db.patch.bind(db);
    db.patch = (table, id, fields) => {
      if (table === "threads") {
        threadPatches.push(fields);
      }
      return patch(table, id, fields);
    };
    // Ten events while the turn runs: each bumps the queue on its own row.
    for (let index = 0; index < 10; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: wakes arrive one by one.
      await run(orchestratorWake.wake, { threadId, reason: `e${index}` });
    }
    expect(thread(threadId).orchestrator.pendingWakes).toBe(11);
    expect(threadPatches.filter((fields) => "orchestrator" in fields)).toEqual(
      []
    );
    // The turn ends and the next one starts: `running` never flipped, so
    // the thread still isn't written.
    const [job] = scheduledNamed("orchestratorRuntime:turn");
    scheduled = scheduled.filter((item) => item !== job);
    await run(orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq: job?.args.turnSeq,
      consumedIds: [],
    });
    expect(threadPatches.filter((fields) => "orchestrator" in fields)).toEqual(
      []
    );
    expect(rows("threadTurns")).toHaveLength(1);
    // Going idle flips the mirrored flag once.
    await runNext("orchestratorRuntime:turn");
    expect(
      threadPatches.filter((fields) => "orchestrator" in fields)
    ).toHaveLength(1);
    expect(rows("threads")[0]?.orchestrator).toMatchObject({ running: false });
  });

  test("a stale finish doesn't end the newer turn", async () => {
    const { threadId } = await createThread();
    const outcome = await run(orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq: 99,
      consumedIds: [],
    });
    expect(outcome).toBe("stale");
    expect(thread(threadId).orchestrator.running).toBe(true);
  });

  test("the watchdog restarts a stuck turn", async () => {
    const { threadId } = await createThread();
    const current = thread(threadId);
    const seq = current.orchestrator.turnSeq ?? 0;
    await setLeadTurnRow(db, threadId, {
      ...current.orchestrator,
      turnStartedAt: 0,
    });
    scheduled = [];
    await run(orchestratorWake.recover, {
      threadId,
      turnSeq: seq,
    });
    const [next] = scheduledNamed("orchestratorRuntime:turn");
    expect(next?.args.turnSeq).toBe(seq + 1);
  });

  test("a quiet wake shows nothing until the turn's first visible step", async () => {
    const { threadId } = await createThread();
    const lead = () =>
      rows("threadAgents").find((row) => row.key === "handoff") as Row;
    // A new thread is answered: the lead shows as thinking at once.
    expect(lead()).toMatchObject({ status: "working", activity: "Thinking" });
    const [job] = scheduledNamed("orchestratorRuntime:turn");
    scheduled = [];
    const { events: pending } = await run<{ events: { _id: string }[] }>(
      orchestratorRuntime.pendingEvents,
      { threadId }
    );
    await run(orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq: job?.args.turnSeq,
      consumedIds: pending.map((event) => event._id),
    });
    const settled = lead();
    expect(settled.activity).not.toBe("Thinking");

    // A status wake starts a turn but leaves the lead's status alone.
    await run(orchestratorWake.wake, { threadId, reason: "status" });
    expect(thread(threadId).orchestrator.running).toBe(true);
    expect(lead().status).toBe(settled.status);
    expect(lead().activity).toBe(settled.activity);

    // Its first visible live step marks the lead working.
    await run(threadOps.setLive, {
      threadId,
      live: { phase: "tool", label: "Noting a decision", at: 1, step: 1 },
      visible: true,
    });
    expect(lead()).toMatchObject({ status: "working", activity: "Thinking" });
  });

  test("postMessage enforces the 280 character cap", async () => {
    const { threadId } = await createThread();
    expect(
      await errorText(
        run(threadOps.postMessage, { threadId, text: "x".repeat(300) })
      )
    ).toContain("limit is 280");
    await run(threadOps.postMessage, { threadId, text: "Looking into it." });
    const last = rows("threadActivities").at(-1);
    expect(last).toMatchObject({
      type: "message",
      authorId: "handoff",
      body: "Looking into it.",
    });
  });
});

/** A thread with one worker (`fixer`) whose session is running. */
const withWorker = async (
  driver: Record<string, unknown> = { kind: "agent" }
) => {
  const { threadId } = await createThread();
  const sessionId = await db.insert("sessions", {
    organizationId: ORG,
    threadId,
    agentKey: "fixer",
    roleId: "agentRoles:x",
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
    task: "Fix it",
    branch: "handoff/hnd-1-fixer",
    state: "running",
    driver,
    runAsUserId: USER,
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
    orchestratorId: "orchestrators:x",
    modelId: "claude-sonnet-5-5",
    name: "Fixer",
    roleLabel: "Fixer",
    status: "working",
    costUsd: 0,
    sessionId,
  });
  // Let the creation turn finish so later wakes schedule a fresh turn.
  await runNext("orchestratorRuntime:turn");
  scheduled = [];
  return { threadId, sessionId };
};

const runEvent = async (sessionId: string, fields: Record<string, unknown>) => {
  if (fields.event === "turn-finished") {
    // Cards are keyed by session + turn-finished ms; keep turns apart.
    await sleep(2);
  }
  return await run(sessions.applyRunEvent, {
    organizationId: ORG,
    userId: USER,
    sessionId,
    ...fields,
  });
};

describe("thread permission mode", () => {
  test("create: null means no repository, leaving it out picks the default", async () => {
    const shop = await db.insert("repositories", {
      allowedRoleIds: [],
      defaultBranch: "main",
      fullName: "acme/shop",
      name: "shop",
      organizationId: ORG,
      owner: "acme",
    });
    const make = async (args: object) => {
      const { threadId } = await run<{ threadId: string }>(threads.create, {
        title: "Fix the login page",
        brief: "",
        ...args,
      });
      return thread(threadId);
    };
    expect((await make({})).repositoryId).toBe(shop);
    const without = await make({ repositoryId: null });
    expect(without.repositoryId).toBeUndefined();
    expect(without.repoFullName).toBeUndefined();
    // Nothing falls back to the default later: without a repository the
    // worker runs in a scratch workspace (a research task), no branch.
    const scratch = await run<{ branch?: string; sessionId: string }>(
      threadOps.delegate,
      {
        threadId: without._id,
        roleSlug: "fixer",
        task: "Fix the login page.",
      }
    );
    expect(scratch.branch).toBeUndefined();
    expect(thread(without._id).repositoryId).toBeUndefined();
    const session = rows("sessions").find(
      (row) => row._id === scratch.sessionId
    );
    expect(session?.repositoryId).toBeUndefined();
    expect(session?.branch).toBeUndefined();
  });

  test("setPermissionMode stores the mode, posts one event and doesn't wake", async () => {
    const { threadId } = await createThread();
    const before = await run<{ permissionMode: string }>(threads.get, {
      id: threadId,
    });
    // The seeded lead's default (Edit freely) decides until a mode is set.
    expect(
      rows("orchestrators").find((row) => row.isLead)?.defaultPermissionMode
    ).toBe("acceptEdits");
    expect(before).toMatchObject({
      permissionMode: "acceptEdits",
      defaultPermissionMode: "acceptEdits",
      permissionModeOverridden: false,
    });
    scheduled = [];
    await run(threads.setPermissionMode, { threadId, mode: "plan" });
    expect(thread(threadId).permissionMode).toBe("plan");
    const events = rows("threadActivities").filter(
      (row) => row.type === "event" && row.kind === "status"
    );
    expect(events.map((row) => row.text)).toEqual(["switched to Plan first"]);
    expect(events[0]?.actorId).toBe(`user:${USER}`);
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
    // Same mode again: nothing new.
    await run(threads.setPermissionMode, { threadId, mode: "plan" });
    expect(
      rows("threadActivities").filter((row) => row.kind === "status")
    ).toHaveLength(1);
    const after = await run<{ permissionMode: string }>(threads.get, {
      id: threadId,
    });
    expect(after).toMatchObject({
      permissionMode: "plan",
      permissionModeOverridden: true,
    });
  });

  test("picking the default's own mode persists; null goes back to the default", async () => {
    const { threadId } = await createThread();
    // Equal to the lead's default, yet stored: the choice is never a no-op.
    await run(threads.setPermissionMode, { threadId, mode: "acceptEdits" });
    expect(thread(threadId).permissionMode).toBe("acceptEdits");
    expect(
      rows("threadActivities").filter((row) => row.kind === "status")
    ).toHaveLength(0);
    const lead = rows("orchestrators").find((row) => row.isLead);
    if (!lead) {
      throw new Error("no lead");
    }
    // The override sticks when the lead's default changes...
    await db.patch("orchestrators", lead._id, {
      defaultPermissionMode: "default",
    });
    expect(
      (await run<{ permissionMode: string }>(threads.get, { id: threadId }))
        .permissionMode
    ).toBe("acceptEdits");
    // ...until it's cleared: the thread follows the default again.
    await run(threads.setPermissionMode, { threadId, mode: null });
    expect(thread(threadId).permissionMode).toBeUndefined();
    expect(await run(threads.get, { id: threadId })).toMatchObject({
      permissionMode: "default",
      defaultPermissionMode: "default",
      permissionModeOverridden: false,
    });
    expect(
      rows("threadActivities")
        .filter((row) => row.kind === "status")
        .map((row) => row.text)
    ).toEqual(["switched back to the default, Ask before every change"]);
  });

  test("create takes the composer's mode", async () => {
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "Plan it",
      brief: "",
      permissionMode: "plan",
    });
    expect(thread(threadId).permissionMode).toBe("plan");
  });

  test("setPermissionMode needs thread:create and the thread's workspace", async () => {
    const { threadId } = await createThread();
    denyPermission = true;
    expect(
      await errorText(
        run(threads.setPermissionMode, { threadId, mode: "bypassPermissions" })
      )
    ).toBe("Not allowed.");
    denyPermission = false;
    await db.patch("threads", threadId, { organizationId: "org_other" });
    expect(
      await errorText(
        run(threads.setPermissionMode, { threadId, mode: "bypassPermissions" })
      )
    ).toBe("Thread not found.");
    expect(thread(threadId).permissionMode).toBeUndefined();
  });

  test("Never ask mode also needs agent:manage, like autonomous autonomy", async () => {
    const { threadId } = await createThread();
    denyAgentManage = true;
    expect(
      await errorText(
        run(threads.setPermissionMode, { threadId, mode: "bypassPermissions" })
      )
    ).toBe("Not allowed.");
    expect(
      await errorText(
        run(threads.create, {
          title: "Bypass it",
          brief: "",
          permissionMode: "bypassPermissions",
        })
      )
    ).toBe("Not allowed.");
    await run(threads.setPermissionMode, { threadId, mode: "plan" });
    expect(thread(threadId).permissionMode).toBe("plan");
    denyAgentManage = false;
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    expect(thread(threadId).permissionMode).toBe("bypassPermissions");
  });
});

describe("runtime run callback", () => {
  test("items append in order and a finished turn posts an update", async () => {
    const { threadId, sessionId } = await withWorker();
    await runEvent(sessionId, {
      event: "items",
      cliSessionId: "cli-1",
      items: [
        { type: "thought", text: "Reading the code" },
        { type: "tool-call", tool: "bash", command: "bun test" },
      ],
    });
    await runEvent(sessionId, {
      event: "turn-finished",
      result: {
        text: "Added a currency guard to formatAmount. Tests pass.",
        pushed: true,
        branch: "handoff/hnd-1-fixer",
        filesChanged: 2,
        additions: 10,
        deletions: 1,
        costUsd: 0.5,
      },
    });
    // The card waits for its summary; the worker shows it is wrapping up.
    expect(rows("threadActivities").some((row) => row.type === "update")).toBe(
      false
    );
    expect(
      rows("threadAgents").find((row) => row.key === "fixer")
    ).toMatchObject({ status: "working", activity: "Wrapping up…" });
    await postUpdates();
    const items = rows("sessionItems");
    expect(items.map((row) => row.seq)).toEqual([0, 1, 2]);
    expect(items[2]).toMatchObject({ type: "message", authorId: "fixer" });
    const [session] = rows("sessions");
    expect(session).toMatchObject({
      state: "waiting",
      cliSessionId: "cli-1",
      costUsd: 0.5,
    });
    const update = rows("threadActivities").find(
      (row) => row.type === "update"
    );
    expect(update).toMatchObject({
      authorId: "fixer",
      summary: "Added a currency guard to formatAmount. Tests pass.",
    });
    expect(
      (update?.facts as { label: string }[] | undefined)?.map((f) => f.label)
    ).toEqual(["Branch", "Files changed", "Diff"]);
    const agent = rows("threadAgents").find((row) => row.key === "fixer");
    expect(agent).toMatchObject({ status: "done", costUsd: 0.5 });
    expect(thread(threadId).costUsd).toBe(0.5);
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
    expect(rows("orchestratorEvents").at(-1)?.kind).toBe("worker-finished");
  });

  test("the final message streamed as items isn't stored twice", async () => {
    const { sessionId } = await withWorker();
    const text = "Added a currency guard. Tests pass.";
    await runEvent(sessionId, {
      event: "items",
      items: [{ type: "message", text }],
    });
    await runEvent(sessionId, {
      event: "turn-finished",
      result: { text: `${text}\n`, pushed: false },
    });
    const messages = rows("sessionItems").filter(
      (row) => row.type === "message"
    );
    expect(messages).toHaveLength(1);
    await runEvent(sessionId, {
      event: "turn-finished",
      result: { text: "A different closing note.", pushed: false },
    });
    expect(
      rows("sessionItems").filter((row) => row.type === "message")
    ).toHaveLength(2);
  });

  test("a human driver's turn doesn't post an update or wake", async () => {
    const { sessionId } = await withWorker({ kind: "human", userId: USER });
    await runEvent(sessionId, {
      event: "turn-finished",
      result: { text: "Done.", pushed: false },
    });
    expect(rows("threadActivities").some((row) => row.type === "update")).toBe(
      false
    );
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
  });

  test("failure marks the agent errored and wakes; later events are ignored", async () => {
    const { sessionId } = await withWorker();
    await runEvent(sessionId, { event: "failed", error: "container died" });
    expect(rows("sessions")[0]).toMatchObject({ state: "failed" });
    // The runtime frees the container and drops any suspend snapshot.
    expect(scheduledNamed("threadRuns:stopRun")).toEqual([
      { name: "threadRuns:stopRun", args: { sessionId } },
    ]);
    expect(
      rows("threadAgents").find((row) => row.key === "fixer")
    ).toMatchObject({ status: "error" });
    expect(rows("orchestratorEvents").at(-1)?.kind).toBe("worker-failed");
    expect(await runEvent(sessionId, { event: "items", items: [] })).toBe(
      "ignored"
    );
  });

  test("unknown sessions and other workspaces are not found", async () => {
    const { sessionId } = await withWorker();
    expect(await runEvent("sessions:999", { event: "started" })).toBe(
      "not_found"
    );
    expect(
      await run(sessions.applyRunEvent, {
        organizationId: "org_2",
        userId: USER,
        sessionId,
        event: "started",
      })
    ).toBe("not_found");
  });

  test("mentioning a worker wakes its orchestrator, which passes it on", async () => {
    const { threadId } = await withWorker();
    const result = await run<{
      forwardedTo: string[];
      wokeOrchestrator: boolean;
    }>(threads.sendMessage, { threadId, body: "@fixer also check refunds" });
    expect(result).toEqual({
      activityId: expect.any(String),
      forwardedTo: [],
      wokeOrchestrator: true,
    });
    // Nothing goes straight to the worker's session.
    expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(0);
    expect(
      rows("threadActivities").some(
        (row) => row.type === "event" && row.kind === "routed"
      )
    ).toBe(false);
    const wake = rows("orchestratorEvents").at(-1);
    expect(wake).toMatchObject({ kind: "human-message" });
    expect(wake?.agentKey).toBeUndefined();
    expect(String(wake?.text)).toContain(
      "Dana Lee (@dana) (mentions @fixer, your worker"
    );
    expect(String(wake?.text)).toContain("also check refunds");
    // The orchestrator passes it on: the follow-up and the routed event.
    await run(threadOps.messageWorker, {
      threadId,
      agentKey: "fixer",
      text: "Dana asks: also check refunds.",
    });
    expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(1);
    expect(rows("threadActivities").at(-1)).toMatchObject({
      type: "event",
      kind: "routed",
      actorId: "handoff",
      text: "passed a message to @fixer",
    });
    const plain = await run<{ wokeOrchestrator: boolean }>(
      threads.sendMessage,
      {
        threadId,
        body: "Any news?",
      }
    );
    expect(plain.wokeOrchestrator).toBe(true);
    const humanOnly = await run<{ wokeOrchestrator: boolean }>(
      threads.sendMessage,
      { threadId, body: "@sam can you look?" }
    );
    expect(humanOnly.wokeOrchestrator).toBe(false);
  });
});

const sessionOf = (sessionId: string) =>
  rows("sessions").find((row) => row._id === sessionId) as Row;
const fixerAgent = () =>
  rows("threadAgents").find((row) => row.key === "fixer") as Row;

describe("messages to a session (queued while it works)", () => {
  const messageRuns = () => scheduledNamed("threadRuns:messageRun");
  const messageItems = (sessionId: string) =>
    rows("sessionItems")
      .filter(
        (row) =>
          row.sessionId === sessionId &&
          row.type === "message" &&
          String(row.authorId).startsWith("user:")
      )
      .map((row) => row.text);
  const queued = (sessionId: string) =>
    run<{ _id: string; mine: boolean; text: string }[]>(sessionQueue.list, {
      sessionId,
    });
  const finishTurn = (sessionId: string) =>
    runEvent(sessionId, {
      event: "turn-finished",
      result: { text: "Done with that step.", pushed: false },
    });

  test("while a turn runs, messages wait in order and nothing is interrupted", async () => {
    const { sessionId } = await withWorker();
    expect(
      await run(sessionQueue.send, { sessionId, text: " Use the v2 API. " })
    ).toEqual({ queued: true });
    expect(
      await run(sessionQueue.send, { sessionId, text: "And add a test." })
    ).toEqual({ queued: true });
    expect(
      (await queued(sessionId)).map((row) => [row.text, row.mine])
    ).toEqual([
      ["Use the v2 API.", true],
      ["And add a test.", true],
    ]);
    // Not sent to the runtime, not in the transcript, the turn keeps going.
    expect(messageRuns()).toHaveLength(0);
    expect(messageItems(sessionId)).toEqual([]);
    expect(sessionOf(sessionId).state).toBe("running");
    expect(scheduledNamed("threadRuns:stopRun")).toHaveLength(0);
  });

  test("the turn's end delivers them once, together, in order", async () => {
    const { sessionId } = await withWorker();
    await run(sessionQueue.send, { sessionId, text: "First." });
    await run(sessionQueue.send, { sessionId, text: "Second." });
    const [first] = await queued(sessionId);
    await finishTurn(sessionId);
    expect(await queued(sessionId)).toEqual([]);
    expect(messageItems(sessionId)).toEqual(["First.", "Second."]);
    expect(messageRuns().map((job) => job.args)).toEqual([
      {
        sessionId,
        text: "First.\n\nSecond.",
        messageId: `queue:${first?._id}`,
      },
    ]);
    expect(sessionOf(sessionId).state).toBe("running");
    expect(
      rows("sessionItems").find((row) => row.text === "First.")?.authorId
    ).toBe(`user:${USER}`);
    // The next turn's end has nothing left to send.
    await finishTurn(sessionId);
    expect(messageRuns()).toHaveLength(1);
    expect(sessionOf(sessionId).state).toBe("waiting");
  });

  test("a cancelled message is never delivered; only its author may cancel", async () => {
    const { sessionId, threadId } = await withWorker();
    await run(sessionQueue.send, { sessionId, text: "Keep me." });
    await run(sessionQueue.send, { sessionId, text: "Drop me." });
    const [, drop] = await queued(sessionId);
    expect(await run(sessionQueue.cancel, { id: drop?._id })).toEqual({
      text: "Drop me.",
    });
    // Gone already (delivered or cancelled): nothing to take back.
    expect(await run(sessionQueue.cancel, { id: drop?._id })).toBeNull();
    const samId = await db.insert("sessionQueue", {
      organizationId: ORG,
      threadId,
      sessionId,
      authorId: "user:user_sam",
      text: "Sam's note.",
    });
    expect(await errorText(run(sessionQueue.cancel, { id: samId }))).toBe(
      "Only the person who sent it can cancel it."
    );
    await finishTurn(sessionId);
    expect(messageItems(sessionId)).toEqual(["Keep me.", "Sam's note."]);
    expect(messageRuns()[0]?.args.text).toBe("Keep me.\n\nSam's note.");
  });

  test("an idle session takes the message at once", async () => {
    const { sessionId } = await withWorker();
    db.patch("sessions", sessionId, { state: "waiting" });
    expect(
      await run(sessionQueue.send, { sessionId, text: "One more thing." })
    ).toEqual({ queued: false });
    expect(await queued(sessionId)).toEqual([]);
    expect(messageItems(sessionId)).toEqual(["One more thing."]);
    expect(messageRuns()).toHaveLength(1);
    expect(sessionOf(sessionId).state).toBe("running");
    expect(fixerAgent()).toMatchObject({ status: "working" });
  });

  test("a follow-up turn holds a run slot until it ends", async () => {
    const { sessionId } = await withWorker();
    db.patch("sessions", sessionId, { state: "waiting" });
    const slots = () =>
      rows("runSlots").filter((slot) => slot.sessionId === sessionId);
    expect(slots()).toHaveLength(0);
    await run(sessionQueue.send, { sessionId, text: "One more thing." });
    // Counted against the cap at once, without waiting for a drain.
    expect(slots()).toHaveLength(1);
    await runEvent(sessionId, {
      event: "turn-finished",
      result: { text: "Done.", pushed: false },
    });
    expect(sessionOf(sessionId).state).toBe("waiting");
    expect(slots()).toHaveLength(0);
    // A turn the runtime starts on its own (an idle session's progress) too.
    await runEvent(sessionId, { event: "items", items: [] });
    expect(sessionOf(sessionId).state).toBe("running");
    expect(slots()).toHaveLength(1);
  });

  test("a finished session is reopened with the message", async () => {
    const { sessionId } = await withWorker();
    db.patch("sessions", sessionId, { state: "finished", endedAt: 5 });
    expect(
      await run(sessionQueue.send, { sessionId, text: "Pick this back up." })
    ).toEqual({ queued: false });
    expect(sessionOf(sessionId)).toMatchObject({
      state: "running",
      reopenPending: true,
    });
    expect(messageRuns().map((job) => job.args.text)).toEqual([
      "Pick this back up.",
    ]);
  });

  test("a pause keeps them queued; starting again delivers them", async () => {
    const { sessionId } = await withWorker();
    await run(sessionQueue.send, { sessionId, text: "After the pause." });
    await run(sessions.suspend, { sessionId });
    await runEvent(sessionId, { event: "suspended" });
    expect((await queued(sessionId)).map((row) => row.text)).toEqual([
      "After the pause.",
    ]);
    expect(messageRuns()).toHaveLength(0);
    await run(sessions.resume, { sessionId });
    expect(await queued(sessionId)).toEqual([]);
    expect(messageItems(sessionId)).toEqual(["After the pause."]);
    expect(messageRuns()).toHaveLength(1);
  });

  test("open in Claude Code: refused, nothing queued", async () => {
    const { sessionId } = await withWorker();
    db.patch("sessions", sessionId, {
      state: "waiting",
      remoteControl: { status: "active", userId: USER, startedAt: 5 },
    });
    expect(
      await errorText(run(sessionQueue.send, { sessionId, text: "hi" }))
    ).toBe(
      "This session is open in Claude Code. Continue there, or end Remote Control first."
    );
    expect(await queued(sessionId)).toEqual([]);
  });

  test("messages are 1-8000 characters", async () => {
    const { sessionId } = await withWorker();
    expect(
      await errorText(run(sessionQueue.send, { sessionId, text: "   " }))
    ).toBe("Messages are 1-8000 characters.");
  });
});

describe("suspend and resume (pause / start)", () => {
  test("suspend saves a running session away and tells the runtime once", async () => {
    const { sessionId } = await withWorker();
    await run(sessions.suspend, { sessionId });
    expect(sessionOf(sessionId)).toMatchObject({
      state: "suspended",
      suspendReason: "manual",
      suspendedAt: expect.any(Number),
    });
    expect(fixerAgent()).toMatchObject({
      status: "paused",
      activity: "Paused (workspace saved)",
    });
    expect(scheduledNamed("threadRuns:suspendRun")).toEqual([
      { name: "threadRuns:suspendRun", args: { sessionId } },
    ]);
    expect(rows("threadActivities").at(-1)).toMatchObject({
      type: "event",
      kind: "status",
      text: "paused @fixer's session",
    });
    // Its turn was cut, so the orchestrator hears about it.
    expect(rows("orchestratorEvents").at(-1)?.kind).toBe("worker-suspended");
    await run(sessions.suspend, { sessionId });
    expect(scheduledNamed("threadRuns:suspendRun")).toHaveLength(1);
    // A person's pause keeps the worker busy: new work goes elsewhere.
    expect(threadOps.isBusySession(sessionOf(sessionId) as never)).toBe(true);
  });

  test("late items keep it suspended; the runtime's confirmation keeps the reason", async () => {
    const { sessionId } = await withWorker();
    await run(sessions.suspend, { sessionId });
    const { suspendedAt } = sessionOf(sessionId);
    await runEvent(sessionId, {
      event: "items",
      items: [{ type: "thought", text: "cut off" }],
    });
    expect(sessionOf(sessionId).state).toBe("suspended");
    expect(fixerAgent().status).toBe("paused");
    await runEvent(sessionId, {
      event: "suspended",
      reason: "idle",
      cliSessionId: "cli-1",
    });
    expect(sessionOf(sessionId)).toMatchObject({
      state: "suspended",
      suspendReason: "manual",
      suspendedAt,
      cliSessionId: "cli-1",
    });
  });

  test("resume brings it back to waiting and asks the runtime", async () => {
    const { sessionId } = await withWorker();
    await run(sessions.suspend, { sessionId });
    await run(sessions.resume, { sessionId });
    const session = sessionOf(sessionId);
    expect(session.state).toBe("waiting");
    expect(session.suspendedAt).toBeUndefined();
    expect(session.suspendReason).toBeUndefined();
    expect(fixerAgent()).toMatchObject({ status: "done", activity: "Resumed" });
    expect(scheduledNamed("threadRuns:resumeRun")).toEqual([
      { name: "threadRuns:resumeRun", args: { sessionId } },
    ]);
    expect(rows("threadActivities").at(-1)).toMatchObject({
      kind: "status",
      text: "resumed @fixer's session",
    });
    // Not suspended: a no-op.
    await run(sessions.resume, { sessionId });
    expect(scheduledNamed("threadRuns:resumeRun")).toHaveLength(1);
    // The runtime's `resumed` after the fact changes nothing.
    await runEvent(sessionId, { event: "resumed" });
    expect(sessionOf(sessionId).state).toBe("waiting");
  });

  test("the idle watchdog suspends a waiting worker without touching its agent", async () => {
    const { sessionId } = await withWorker();
    db.patch("sessions", sessionId, { state: "waiting" });
    db.patch("threadAgents", fixerAgent()._id, {
      status: "done",
      activity: "Fixed it",
    });
    expect(
      await runEvent(sessionId, { event: "suspended", reason: "idle" })
    ).toBe("ok");
    expect(sessionOf(sessionId)).toMatchObject({
      state: "suspended",
      suspendReason: "idle",
    });
    expect(fixerAgent()).toMatchObject({
      status: "done",
      activity: "Fixed it",
    });
    await runEvent(sessionId, { event: "resumed" });
    expect(sessionOf(sessionId).state).toBe("waiting");
    expect(sessionOf(sessionId).suspendReason).toBeUndefined();
    expect(fixerAgent()).toMatchObject({
      status: "done",
      activity: "Fixed it",
    });
  });

  test("a message to an idle-suspended worker resumes it through the runtime", async () => {
    const { threadId, sessionId } = await withWorker();
    await runEvent(sessionId, { event: "suspended", reason: "idle" });
    expect(threadOps.isBusySession(sessionOf(sessionId) as never)).toBe(false);
    await run(threadOps.messageWorker, {
      threadId,
      agentKey: "fixer",
      text: "Carry on.",
    });
    const session = sessionOf(sessionId);
    expect(session.state).toBe("running");
    expect(session.suspendedAt).toBeUndefined();
    expect(fixerAgent().status).toBe("working");
    expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(1);
  });

  test("suspend and resume need thread:handoff, the workspace and a live session", async () => {
    const { sessionId } = await withWorker();
    denyPermission = true;
    expect(await errorText(run(sessions.suspend, { sessionId }))).toBe(
      "Not allowed."
    );
    expect(await errorText(run(sessions.resume, { sessionId }))).toBe(
      "Not allowed."
    );
    denyPermission = false;
    db.patch("sessions", sessionId, { organizationId: "org_2" });
    expect(await errorText(run(sessions.suspend, { sessionId }))).toBe(
      "Session not found."
    );
    db.patch("sessions", sessionId, {
      organizationId: ORG,
      state: "finished",
    });
    expect(await errorText(run(sessions.suspend, { sessionId }))).toBe(
      "This session has ended."
    );
    db.patch("sessions", sessionId, {
      state: "starting",
      runnerName: undefined,
    });
    expect(await errorText(run(sessions.suspend, { sessionId }))).toBe(
      "The session is still starting. Try again in a moment."
    );
    expect(scheduledNamed("threadRuns:suspendRun")).toHaveLength(0);
  });

  test("the callback parser keeps a reason only on suspended", () => {
    const base = { organizationId: ORG, userId: USER, sessionId: "s1" };
    expect(
      parseRunEvent({ ...base, event: "suspended", reason: "idle" })
    ).toMatchObject({ event: "suspended", reason: "idle" });
    expect(
      parseRunEvent({ ...base, event: "resumed", reason: "idle" })?.reason
    ).toBeUndefined();
    expect(
      parseRunEvent({ ...base, event: "suspended", reason: "bogus" })?.reason
    ).toBeUndefined();
  });
});

describe("continue in Claude (Remote Control)", () => {
  const errorCode = async (promise: Promise<unknown>): Promise<string> => {
    try {
      await promise;
    } catch (error) {
      if (error instanceof ConvexError) {
        return (error.data as { code: string }).code;
      }
      throw error;
    }
    throw new Error("expected an error");
  };

  /** The workspace's Claude connection: a full login `userId` connected. */
  const connectLogin = async (userId = USER) =>
    await db.insert("harnessConnections", {
      organizationId: ORG,
      userId: "workspace",
      scope: "workspace",
      addedByUserId: userId,
      harnessId: "claude-code",
      status: "connected",
      credentialKind: "full",
      plan: "max",
      connectedAt: 1,
      lastCheckedAt: 1,
      health: "ok",
    });

  /** An idle Claude Code worker with a CLI conversation to continue. */
  const idleWorker = async () => {
    const ids = await withWorker();
    db.patch("sessions", ids.sessionId, {
      state: "waiting",
      cliSessionId: "cli-1",
    });
    return ids;
  };

  test("starting needs a Claude login, and only its connector may start it", async () => {
    const { sessionId } = await idleWorker();
    expect(
      await errorCode(run(sessions.startRemoteControl, { sessionId }))
    ).toBe("REMOTE_CONTROL_LOGIN_REQUIRED");
    // Sam connected Claude: the session would open in his account.
    await connectLogin("user_sam");
    expect(
      await errorCode(run(sessions.startRemoteControl, { sessionId }))
    ).toBe("forbidden");
    expect(
      await errorText(run(sessions.startRemoteControl, { sessionId }))
    ).toBe(
      "Only Sam Ortiz, who connected Claude, can continue this in Claude."
    );
    expect(sessionOf(sessionId).remoteControl).toBeUndefined();
    expect(scheduledNamed("threadRuns:startRemoteControlRun")).toHaveLength(0);
  });

  test("start takes the session over and asks the runtime once", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    expect(sessionOf(sessionId)).toMatchObject({
      driver: { kind: "human", userId: USER },
      remoteControl: {
        status: "starting",
        userId: USER,
        startedAt: expect.any(Number),
        tookOver: true,
      },
    });
    expect(fixerAgent()).toMatchObject({
      status: "paused",
      activity: "Opening in Claude Code",
    });
    expect(scheduledNamed("threadRuns:startRemoteControlRun")).toEqual([
      {
        name: "threadRuns:startRemoteControlRun",
        args: {
          sessionId,
          driverUserId: USER,
          name: "HND-1 @fixer: Checkout fails",
        },
      },
    ]);
    expect(rows("threadActivities").at(-1)).toMatchObject({
      kind: "takeover",
      text: "continued @fixer's session in Claude Code",
    });
    // Idempotent for the same person.
    await run(sessions.startRemoteControl, { sessionId });
    expect(scheduledNamed("threadRuns:startRemoteControlRun")).toHaveLength(1);
  });

  test("busy sessions and other harnesses are refused", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    db.patch("sessions", sessionId, { state: "running" });
    expect(
      await errorText(run(sessions.startRemoteControl, { sessionId }))
    ).toBe("The worker is busy with a turn. Try again when it is idle.");
    db.patch("sessions", sessionId, { state: "waiting", harnessId: "cursor" });
    expect(
      await errorCode(run(sessions.startRemoteControl, { sessionId }))
    ).toBe("REMOTE_CONTROL_UNSUPPORTED");
    db.patch("sessions", sessionId, {
      harnessId: "claude-code",
      driver: { kind: "human", userId: "user_sam" },
    });
    expect(
      await errorText(run(sessions.startRemoteControl, { sessionId }))
    ).toBe("Someone else is driving this session. Ask them to hand it back.");
    expect(scheduledNamed("threadRuns:startRemoteControlRun")).toHaveLength(0);
  });

  test("while it runs the orchestrator, the driver box and pause are refused", async () => {
    const { threadId, sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    expect(
      await errorText(
        run(threadOps.messageWorker, {
          threadId,
          agentKey: "fixer",
          text: "Also check refunds.",
        })
      )
    ).toBe(
      "@fixer is open in Claude Code (Remote Control) with Dana Lee. Ask them to end it, or delegate the work (it goes to a new worker)."
    );
    expect(
      await errorText(run(sessionQueue.send, { sessionId, text: "hello" }))
    ).toBe(
      "This session is open in Claude Code. Continue there, or end Remote Control first."
    );
    expect(await errorText(run(sessions.suspend, { sessionId }))).toBe(
      "This session is open in Claude Code. End Remote Control before pausing it."
    );
    expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(0);
    // New work for the role goes to another worker meanwhile.
    expect(threadOps.isBusySession(sessionOf(sessionId) as never)).toBe(true);
  });

  test("the runtime's URL, then its end with pushed commits", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    expect(
      await runEvent(sessionId, {
        event: "remote-control-started",
        url: "https://claude.ai/code/session_01ABC",
      })
    ).toBe("ok");
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "active",
      url: "https://claude.ai/code/session_01ABC",
    });
    expect(fixerAgent().activity).toBe("In Claude Code (Remote Control)");
    await runEvent(sessionId, {
      event: "remote-control-ended",
      remoteControlReason: "exited",
      result: {
        text: "",
        pushed: true,
        branch: "handoff/hnd-1-fixer",
        commitSha: "c4e5728aa",
        newCommits: [{ sha: "c4e5728aa", subject: "Fix refunds" }],
      },
    });
    const session = sessionOf(sessionId);
    expect(session.remoteControl).toMatchObject({
      status: "ended",
      endReason: "exited",
      endedAt: expect.any(Number),
    });
    expect((session.remoteControl as { url?: string }).url).toBeUndefined();
    // The person keeps driving; the push waits for their hand-back.
    expect(session.driver).toEqual({ kind: "human", userId: USER });
    expect(session.driverCommits).toEqual([
      { sha: "c4e5728aa", subject: "Fix refunds" },
    ]);
    expect(fixerAgent()).toMatchObject({
      status: "paused",
      activity: "Waiting for its driver",
    });
    expect(rows("threadActivities").at(-1)).toMatchObject({
      kind: "status",
      text: "closed Claude Code for @fixer",
    });
    // Late duplicates change nothing.
    await runEvent(sessionId, {
      event: "remote-control-started",
      url: "https://claude.ai/code/session_late",
    });
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "ended",
    });
  });

  test("stop marks it ending and asks the runtime; stopping again retries", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    const { startedAt } = sessionOf(sessionId).remoteControl as {
      startedAt: number;
    };
    await run(sessions.stopRemoteControl, { sessionId });
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "ending",
    });
    // Not ended until the runtime confirms: a second stop asks again.
    await run(sessions.stopRemoteControl, { sessionId });
    expect(scheduledNamed("threadRuns:stopRemoteControlRun")).toEqual([
      {
        name: "threadRuns:stopRemoteControlRun",
        args: { sessionId, startedAt, attempt: 0 },
      },
      {
        name: "threadRuns:stopRemoteControlRun",
        args: { sessionId, startedAt, attempt: 0 },
      },
    ]);
    // The runtime says nothing runs: ended here too.
    await run(threadRunsFns.confirmRemoteControlEnded, {
      sessionId,
      startedAt,
    });
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "ended",
      endReason: "stopped",
    });
  });

  test("only the connected person can stop it or hand the session back", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin("user_sam");
    db.patch("sessions", sessionId, {
      driver: { kind: "human", userId: "user_sam" },
      remoteControl: {
        status: "active",
        userId: "user_sam",
        startedAt: 5,
        url: "https://claude.ai/code/session_1",
      },
    });
    const message =
      "Sam Ortiz has this session open in Claude Code. Only they can end it.";
    expect(
      await errorText(run(sessions.stopRemoteControl, { sessionId }))
    ).toBe(message);
    expect(await errorText(run(sessions.handBack, { sessionId }))).toBe(
      message
    );
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "active",
    });
    expect(scheduledNamed("threadRuns:stopRemoteControlRun")).toHaveLength(0);
  });

  test("handing back ends Remote Control through the runtime", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    await runEvent(sessionId, {
      event: "remote-control-started",
      url: "https://claude.ai/code/session_1",
    });
    await run(sessions.handBack, { sessionId });
    const session = sessionOf(sessionId);
    expect(session.driver).toEqual({ kind: "agent" });
    expect(session.remoteControl).toMatchObject({ status: "ending" });
    expect(scheduledNamed("threadRuns:stopRemoteControlRun")).toHaveLength(1);
    // The orchestrator still can't reach it until the runtime confirms.
    await runEvent(sessionId, {
      event: "remote-control-ended",
      remoteControlReason: "stopped",
    });
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "ended",
    });
    expect(fixerAgent()).toMatchObject({
      status: "done",
      activity: "Back with its agent",
    });
  });

  test("a start without an answer reconciles instead of assuming it ended", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    await run(threadRunsFns.noteRemoteControlUncertain, {
      sessionId,
      error: "Couldn't confirm Remote Control started: timeout",
    });
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "ending",
    });
    expect(scheduledNamed("threadRuns:stopRemoteControlRun")).toHaveLength(1);
    // Orchestrator messages stay refused meanwhile.
    expect(threadOps.isBusySession(sessionOf(sessionId) as never)).toBe(true);
  });

  test("a lost rotated login asks for a new sign-in", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    await runEvent(sessionId, {
      event: "remote-control-ended",
      remoteControlReason: "exited",
      credentialsLost: true,
    });
    expect(rows("harnessConnections")[0]?.needsReconnect).toBe(true);
    expect(await run(harnesses.remoteControlLogin, {})).toMatchObject({
      connected: true,
      needsReconnect: true,
    });
    expect(
      await errorCode(run(sessions.startRemoteControl, { sessionId }))
    ).toBe("REMOTE_CONTROL_LOGIN_REQUIRED");
  });

  test("signing out ends the user's live Remote Control runs", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    await run(sessions.stopRemoteControlsOf, {
      organizationId: ORG,
      userId: USER,
    });
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "ending",
    });
    expect(scheduledNamed("threadRuns:stopRemoteControlRun")).toHaveLength(1);
  });

  test("a start that fails before connecting gives the worker back", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    await run(threadRunsFns.noteRemoteControlFailure, {
      sessionId,
      code: "not_logged_in",
      error: "Connect your Claude account for Remote Control first.",
    });
    const session = sessionOf(sessionId);
    expect(session.remoteControl).toMatchObject({
      status: "error",
      errorCode: "REMOTE_CONTROL_LOGIN_REQUIRED",
      error: "Connect your Claude account for Remote Control first.",
    });
    expect(session.driver).toEqual({ kind: "agent" });
    expect(fixerAgent().status).toBe("done");
    // The vault had no login: the workspace row asks for a new sign-in.
    expect(rows("harnessConnections")[0]?.needsReconnect).toBe(true);
  });

  test("a stopped session closes a Remote Control still marked on", async () => {
    const { sessionId } = await idleWorker();
    await connectLogin();
    await run(sessions.startRemoteControl, { sessionId });
    await runEvent(sessionId, { event: "stopped" });
    expect(sessionOf(sessionId).remoteControl).toMatchObject({
      status: "ended",
      endReason: "session-ended",
    });
  });

  test("the Claude sign-in is one full login for turns and Remote Control", async () => {
    // A legacy setup-token from before: turns only, upgrade prompted.
    await db.insert("harnessConnections", {
      organizationId: ORG,
      userId: "workspace",
      scope: "workspace",
      harnessId: "claude-code",
      status: "connected",
      connectedAt: 1,
      lastCheckedAt: 1,
      health: "ok",
    });
    expect(await run(harnesses.claudeConnection, {})).toEqual({
      connected: true,
      kind: "legacy",
      needsReconnect: false,
      needsUpgrade: true,
      remoteControlReady: false,
      connectedByViewer: false,
    });
    const attemptId = await db.insert("harnessLoginAttempts", {
      organizationId: ORG,
      userId: USER,
      harnessId: "claude-code",
      mode: "remote-control",
      status: "verifying",
      expiresAt: Date.now() + 60_000,
      createdAt: 1,
      updatedAt: 1,
    });
    const callback = {
      attemptId,
      organizationId: ORG,
      harnessId: "claude-code",
      mode: "remote-control",
      status: "connected",
      expiresAt: Date.now() + 60_000,
      account: { plan: "max", expiresAt: 1_900_000_000_000 },
    };
    // The runtime signs in for the workspace identity, never a member's.
    expect(
      await run(harnesses.applyAttempt, { ...callback, userId: USER })
    ).toBe("not_found");
    expect(
      await run(harnesses.applyAttempt, { ...callback, userId: "workspace" })
    ).toBe("ok");
    expect(rows("harnessConnections")).toEqual([
      expect.objectContaining({
        userId: "workspace",
        scope: "workspace",
        addedByUserId: USER,
        harnessId: "claude-code",
        status: "connected",
        credentialKind: "full",
        plan: "max",
      }),
    ]);
    expect(await run(harnesses.claudeConnection, {})).toEqual({
      connected: true,
      kind: "full",
      subscriptionType: "max",
      needsReconnect: false,
      needsUpgrade: false,
      remoteControlReady: true,
      connectedByViewer: true,
    });
    // A lost rotation marks the one login for a reconnect.
    const { sessionId } = await idleWorker();
    await run(sessions.startRemoteControl, { sessionId });
    await runEvent(sessionId, {
      event: "remote-control-ended",
      remoteControlReason: "exited",
      credentialsLost: true,
    });
    expect(await run(harnesses.claudeConnection, {})).toMatchObject({
      kind: "full",
      needsReconnect: true,
      remoteControlReady: false,
    });
  });

  test("a full login stays ready across Remote Control runs that keep it", async () => {
    await db.insert("harnessConnections", {
      organizationId: ORG,
      userId: "workspace",
      scope: "workspace",
      addedByUserId: USER,
      harnessId: "claude-code",
      status: "connected",
      credentialKind: "full",
      plan: "team",
      connectedAt: 1,
      lastCheckedAt: 1,
      health: "ok",
    });
    const ready = {
      connected: true,
      kind: "full",
      subscriptionType: "team",
      needsReconnect: false,
      needsUpgrade: false,
      remoteControlReady: true,
      connectedByViewer: true,
    };
    expect(await run(harnesses.claudeConnection, {})).toEqual(ready);
    const { sessionId } = await idleWorker();
    // The container went away mid-run ("exited"), then a normal stop: the
    // runtime reports no lost login, so no new sign-in is asked for.
    for (const remoteControlReason of ["exited", "stopped"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: runs one after another.
      await run(sessions.startRemoteControl, { sessionId });
      expect(sessionOf(sessionId).remoteControl).toMatchObject({
        status: "starting",
      });
      await runEvent(sessionId, {
        event: "remote-control-ended",
        remoteControlReason,
      });
      expect(await run(harnesses.claudeConnection, {})).toEqual(ready);
    }
    expect(rows("harnessConnections")[0]?.needsReconnect).toBeUndefined();
  });

  test("a setup-token can't Continue in Claude until someone signs in", async () => {
    await db.insert("harnessConnections", {
      organizationId: ORG,
      userId: "workspace",
      scope: "workspace",
      addedByUserId: USER,
      harnessId: "claude-code",
      status: "connected",
      credentialKind: "legacy",
      connectedAt: 1,
      lastCheckedAt: 1,
      health: "ok",
    });
    expect(await run(harnesses.claudeConnection, {})).toMatchObject({
      kind: "legacy",
      needsUpgrade: true,
      remoteControlReady: false,
    });
    const { sessionId } = await idleWorker();
    expect(
      await errorCode(run(sessions.startRemoteControl, { sessionId }))
    ).toBe("REMOTE_CONTROL_LOGIN_REQUIRED");
  });

  test("the callback parser checks the URL and the end reason", () => {
    const base = { organizationId: ORG, userId: USER, sessionId: "s1" };
    expect(
      parseRunEvent({
        ...base,
        event: "remote-control-started",
        url: "https://claude.ai/code/session_1",
      })
    ).toMatchObject({ url: "https://claude.ai/code/session_1" });
    expect(
      parseRunEvent({
        ...base,
        event: "remote-control-started",
        url: "https://evil.example/code/x",
      })
    ).toBeNull();
    expect(
      parseRunEvent({
        ...base,
        event: "remote-control-ended",
        remoteControlReason: "timeout",
      })?.remoteControlReason
    ).toBe("timeout");
    expect(
      parseRunEvent({
        ...base,
        event: "remote-control-ended",
        remoteControlReason: "bogus",
      })?.remoteControlReason
    ).toBeUndefined();
  });
});

describe("restarting finished and failed sessions", () => {
  const finishedWorker = async (fields: Record<string, unknown> = {}) => {
    const ids = await withWorker();
    db.patch("sessions", ids.sessionId, {
      state: "finished",
      endReason: "completed",
      endedAt: 9,
      ...fields,
    });
    db.patch("threadAgents", fixerAgent()._id, {
      status: "done",
      activity: "Fixed it",
    });
    return ids;
  };

  test("resume reopens the agent's newest finished session", async () => {
    const { threadId, sessionId } = await finishedWorker();
    await run(sessions.resume, { sessionId });
    const session = sessionOf(sessionId);
    expect(session).toMatchObject({ state: "waiting", reopenPending: true });
    expect(session.endedAt).toBeUndefined();
    expect(session.endReason).toBeUndefined();
    expect(fixerAgent()).toMatchObject({
      status: "working",
      activity: "Restarting",
    });
    expect(rows("threadActivities").at(-1)).toMatchObject({
      kind: "status",
      text: "restarted @fixer's session",
    });
    expect(scheduledNamed("threadRuns:resumeRun")).toEqual([
      { name: "threadRuns:resumeRun", args: { sessionId } },
    ]);
    // The stop from before, reported late, doesn't end it again.
    await runEvent(sessionId, { event: "stopped" });
    expect(sessionOf(sessionId).state).toBe("waiting");
    // The runtime confirms: the agent is idle and takes follow-ups again.
    await runEvent(sessionId, { event: "resumed" });
    expect(sessionOf(sessionId).reopenPending).toBeUndefined();
    expect(fixerAgent()).toMatchObject({
      status: "done",
      activity: "Restarted",
    });
    expect(threadOps.isBusySession(sessionOf(sessionId) as never)).toBe(false);
    await run(threadOps.messageWorker, {
      threadId,
      agentKey: "fixer",
      text: "One more thing.",
    });
    expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(1);
    // From now on a stop ends it again.
    await runEvent(sessionId, { event: "stopped" });
    expect(sessionOf(sessionId).state).toBe("finished");
  });

  test("failed sessions reopen too; an older one with a newer sibling doesn't", async () => {
    const { threadId, sessionId } = await finishedWorker({
      state: "failed",
      endReason: "failed",
      error: "boom",
    });
    await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "fixer",
      roleId: "agentRoles:x",
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      task: "Fix it again",
      state: "finished",
      driver: { kind: "agent" },
      runAsUserId: USER,
      runnerName: "runner-2",
      costUsd: 0,
      startedAt: 50,
      updatedAt: 50,
    });
    expect(await errorText(run(sessions.resume, { sessionId }))).toBe(
      "@fixer has a newer session. Restart that one instead."
    );
    expect(sessionOf(sessionId).state).toBe("failed");
    expect(scheduledNamed("threadRuns:resumeRun")).toHaveLength(0);
  });

  test("a session that never ran in the runtime can't be restarted", async () => {
    const { sessionId } = await finishedWorker({ runnerName: undefined });
    expect(await errorText(run(sessions.resume, { sessionId }))).toBe(
      "This session never started, so it can't be restarted."
    );
  });

  test("Continue in Claude reopens a failed session in one step", async () => {
    const { sessionId } = await finishedWorker({
      state: "failed",
      endReason: "failed",
      cliSessionId: undefined,
    });
    await db.insert("harnessConnections", {
      organizationId: ORG,
      userId: "workspace",
      scope: "workspace",
      addedByUserId: USER,
      harnessId: "claude-code",
      status: "connected",
      credentialKind: "full",
      connectedAt: 1,
      lastCheckedAt: 1,
      health: "ok",
    });
    await run(sessions.startRemoteControl, { sessionId });
    expect(sessionOf(sessionId)).toMatchObject({
      state: "waiting",
      reopenPending: true,
      driver: { kind: "human", userId: USER },
      remoteControl: { status: "starting" },
    });
    expect(fixerAgent().activity).toBe("Opening in Claude Code");
    // The runtime reopens and starts it together: no separate resume.
    expect(scheduledNamed("threadRuns:resumeRun")).toHaveLength(0);
    expect(scheduledNamed("threadRuns:startRemoteControlRun")).toHaveLength(1);
  });
});

describe("signal dispatch", () => {
  const addSignal = async () =>
    await db.insert("signals", {
      organizationId: ORG,
      sourceId: "signalSources:1",
      source: "sentry",
      kind: "error",
      title: "TypeError in formatAmount",
      severity: "high",
      fingerprint: "fp-1",
      externalId: "SHOP-4F2",
      url: "https://acme.sentry.io/issues/123",
      environment: "production",
      repo: "acme/shop",
      occurredAt: 1,
      attributes: {},
      firstSeenAt: 1,
      lastSeenAt: 1,
      occurrenceCount: 3,
      status: "open",
      payloadExcerpt: "{}",
      decision: {
        kind: "matched",
        action: "open-thread",
        assignRoleId: "agentRoles:7",
        decidedAt: 1,
      },
      dispatch: "pending",
    });

  test("one thread per signal, with its card, link and repository", async () => {
    await db.insert("repositories", {
      organizationId: ORG,
      installationId: "githubInstallations:1",
      githubRepoId: 1,
      owner: "acme",
      name: "other",
      fullName: "acme/other",
      defaultBranch: "main",
      private: true,
      htmlUrl: "https://github.com/acme/other",
      cloneUrl: "https://github.com/acme/other.git",
      addedBy: USER,
      addedAt: 1,
      updatedAt: 1,
      sandboxSize: "small",
    });
    const shopId = await db.insert("repositories", {
      organizationId: ORG,
      installationId: "githubInstallations:1",
      githubRepoId: 2,
      owner: "acme",
      name: "shop",
      fullName: "acme/shop",
      defaultBranch: "main",
      private: true,
      htmlUrl: "https://github.com/acme/shop",
      cloneUrl: "https://github.com/acme/shop.git",
      addedBy: USER,
      addedAt: 1,
      updatedAt: 1,
      sandboxSize: "small",
    });
    const signalId = await addSignal();
    const first = await run(threadDispatch.fromSignal, { signalId });
    const again = await run(threadDispatch.fromSignal, { signalId });
    expect(again).toBe(first);
    expect(rows("threads")).toHaveLength(1);
    const [created] = rows("threads");
    expect(created).toMatchObject({
      status: "todo",
      // Severity high -> priority high (PRIORITY_FOR_SEVERITY).
      priority: "high",
      repositoryId: shopId,
      repoFullName: "acme/shop",
      source: { kind: "sentry", signalId, issueKey: "SHOP-4F2" },
    });
    expect(rows("signals")[0]).toMatchObject({
      threadId: first,
      dispatch: "dispatched",
    });
    const card = rows("threadActivities").find((row) => row.type === "signal");
    expect(card).toMatchObject({
      label: "Sentry error",
      environment: "production",
      issueKey: "SHOP-4F2",
    });
    expect(rows("threadLinks")).toEqual([
      expect.objectContaining({
        kind: "signal",
        provider: "sentry",
        source: true,
      }),
    ]);
    const [wake] = rows("orchestratorEvents");
    expect(wake).toMatchObject({ kind: "signal" });
    expect(
      (wake?.payload as Record<string, unknown> | undefined)?.assignRoleId
    ).toBe("agentRoles:7");
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
  });

  test("manual open returns the existing thread", async () => {
    const signalId = await addSignal();
    const signals = await import("../convex/signals");
    const opened = await run<{ key: string; threadId: string }>(
      signals.openThread,
      { signalId }
    );
    const reopened = await run<{ threadId: string }>(signals.openThread, {
      signalId,
    });
    expect(opened.key).toBe("HND-1");
    expect(reopened.threadId).toBe(opened.threadId);
    expect(rows("threads")).toHaveLength(1);
  });

  test("the signal follows its thread: acknowledged, then resolved when done", async () => {
    const signalId = await addSignal();
    const threadId = await run<string>(threadDispatch.fromSignal, { signalId });
    const signal = () => rows("signals").find((row) => row._id === signalId);
    expect(signal()).toMatchObject({
      status: "acknowledged",
      statusChangedBy: `thread:${threadId}`,
    });
    await run(threads.setStatus, { threadId, status: "failed" });
    expect(signal()?.status).toBe("acknowledged");
    await run(threads.setStatus, { threadId, status: "done" });
    expect(signal()?.status).toBe("resolved");
  });

  test("a status a person set on the signal is kept", async () => {
    const signalId = await addSignal();
    db.patch("signals", signalId, {
      status: "acknowledged",
      statusChangedBy: USER,
    });
    const threadId = await run<string>(threadDispatch.fromSignal, { signalId });
    await run(threads.setStatus, { threadId, status: "done" });
    expect(rows("signals")[0]).toMatchObject({
      status: "acknowledged",
      statusChangedBy: USER,
    });
  });
});

const harnessModels = await import("../convex/harnessModels");
const { agentDisplayName } = await import("../convex/threadModel");
const orchestratorContext = await import("../convex/orchestratorContext");
const { seedFullTeam } = await import("./fixtures/full-team");

describe("worker runs: reuse, harness switch, models, errors", () => {
  const setup = async () => {
    const { threadId } = await createThread();
    await runNext("orchestratorRuntime:turn");
    scheduled = [];
    const repositoryId = await db.insert("repositories", {
      organizationId: ORG,
      installationId: "githubInstallations:1",
      githubRepoId: 2,
      owner: "acme",
      name: "shop",
      fullName: "acme/shop",
      defaultBranch: "main",
      private: true,
      htmlUrl: "https://github.com/acme/shop",
      cloneUrl: "https://github.com/acme/shop.git",
      addedBy: USER,
      addedAt: 1,
      updatedAt: 1,
      sandboxSize: "small",
    });
    const fixer = rows("agentRoles").find((row) => row.slug === "fixer");
    if (!fixer) {
      throw new Error("the seeded team has no fixer role");
    }
    // The HND-2 setup: Cursor with a catalog id Cursor doesn't know.
    db.patch("agentRoles", fixer._id, {
      harnessId: "cursor",
      modelId: "gpt-6.2-sol",
    });
    // A distinct task each time: the same task twice in a row is refused
    // as a repeated call (threadOps.recentDuplicate).
    let delegations = 0;
    const delegate = () => {
      delegations += 1;
      return run<{ agentKey: string; sessionId: string }>(threadOps.delegate, {
        threadId,
        roleSlug: "fixer",
        summary: "Fix the checkout bug",
        task: `Fix the checkout bug and add a test (${delegations}).`,
        repositoryId,
      });
    };
    return { threadId, roleId: fixer._id, delegate };
  };

  const agent = (key: string) =>
    rows("threadAgents").find((row) => row.key === key);

  test("delegating on a closed thread reopens it and clears closedAt", async () => {
    const { threadId, delegate } = await setup();
    await run(threads.setStatus, { threadId, status: "cancelled" });
    expect(typeof thread(threadId).closedAt).toBe("number");
    await delegate();
    expect(thread(threadId).status).toBe("progress");
    expect(thread(threadId).closedAt).toBeUndefined();
  });

  test("a person closing the thread stops its work and wakes nobody", async () => {
    const { threadId, delegate } = await setup();
    const first = await delegate();
    const second = await delegate();
    db.patch("sessions", second.sessionId, {
      state: "suspended",
      suspendReason: "idle",
    });
    // A wake queued behind a running turn.
    await run(orchestratorWake.wake, { threadId, reason: "ci" });
    expect(thread(threadId).orchestrator.running).toBe(true);
    await run(threads.setStatus, { threadId, status: "done" });
    const session = (id: string) =>
      rows("sessions").find((row) => row._id === id);
    for (const id of [first.sessionId, second.sessionId]) {
      expect(session(id)).toMatchObject({
        state: "finished",
        endReason: "stopped",
      });
    }
    expect(
      rows("threadAgents")
        .filter((row) => row.kind === "worker")
        .map((row) => row.status)
    ).toEqual(["done", "done"]);
    expect(
      rows("orchestratorEvents").filter((row) => row.consumedAt === undefined)
    ).toHaveLength(0);
    const texts = rows("threadActivities")
      .filter((row) => row.type === "event")
      .map((row) => row.text);
    expect(texts).toContain(`stopped @${first.agentKey}'s session`);
    expect(texts).toContain(`stopped @${second.agentKey}'s session`);
    // The running turn can't start work again...
    expect(await errorText(delegate())).toContain(
      "the thread was closed during your turn"
    );
    // ...and ends idle with nothing left to run.
    scheduled = [];
    await run(orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq: thread(threadId).orchestrator.turnSeq,
      consumedIds: [],
    });
    expect(thread(threadId).orchestrator.running).toBe(false);
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
    const lead = rows("threadAgents").find(
      (row) => row.kind === "orchestrator"
    );
    expect(lead?.status).not.toBe("working");
    // Reopening works as usual: the lead wakes and can delegate again.
    await run(threads.setStatus, { threadId, status: "todo" });
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
    await runNext("orchestratorRuntime:turn");
    const third = await delegate();
    expect(session(third.sessionId)?.state).toBe("starting");
  });

  describe("parking in Backlog pauses the work", () => {
    const session = (id: string) =>
      rows("sessions").find((row) => row._id === id) as Row;
    const eventTexts = () =>
      rows("threadActivities")
        .filter((row) => row.type === "event")
        .map((row) => row.text);
    const pendingKinds = () =>
      rows("orchestratorEvents")
        .filter((row) => row.consumedAt === undefined)
        .map((row) => row.kind);
    /** In the runtime with its turn running (or idle when `waiting`). */
    const inRuntime = (sessionId: string, state = "running") =>
      db.patch("sessions", sessionId, {
        state,
        runnerName: "runner-1",
        runAsUserId: USER,
      });
    const finishLeadTurn = async (threadId: string) =>
      await run(orchestratorRuntime.finishTurn, {
        threadId,
        turnSeq: thread(threadId).orchestrator.turnSeq,
        consumedIds: [],
      });

    test("a person parking it suspends live workers, stops unstarted ones and wakes nobody", async () => {
      const { threadId, delegate } = await setup();
      const running = await delegate();
      const idle = await delegate();
      const starting = await delegate();
      const pausedByPerson = await delegate();
      const driven = await delegate();
      inRuntime(running.sessionId);
      inRuntime(idle.sessionId, "waiting");
      inRuntime(pausedByPerson.sessionId, "suspended");
      db.patch("sessions", pausedByPerson.sessionId, {
        suspendReason: "manual",
        suspendedBy: USER,
      });
      inRuntime(driven.sessionId);
      db.patch("sessions", driven.sessionId, {
        driver: { kind: "human", userId: USER },
      });
      // A wake queued behind a running turn.
      await run(orchestratorWake.wake, { threadId, reason: "ci" });
      expect(thread(threadId).orchestrator.running).toBe(true);
      scheduled = [];
      await run(threads.setStatus, { threadId, status: "backlog" });

      expect(session(running.sessionId)).toMatchObject({
        state: "suspended",
        suspendReason: "parked",
      });
      expect(session(idle.sessionId)).toMatchObject({
        state: "suspended",
        suspendReason: "parked",
      });
      expect(agent(running.agentKey)).toMatchObject({
        status: "paused",
        activity: threadOps.PARKED_MID_TURN_ACTIVITY,
      });
      expect(agent(idle.agentKey)?.activity).toBe(threadOps.PARKED_ACTIVITY);
      // Never reached the runtime: nothing to save, so it is stopped.
      expect(session(starting.sessionId)).toMatchObject({
        state: "finished",
        endReason: "stopped",
      });
      // A person's pause and a person's session are theirs.
      expect(session(pausedByPerson.sessionId)).toMatchObject({
        state: "suspended",
        suspendReason: "manual",
      });
      expect(session(driven.sessionId).state).toBe("running");
      expect(
        scheduledNamed("threadRuns:suspendRun").map((job) => job.args.sessionId)
      ).toEqual([running.sessionId, idle.sessionId]);
      expect(eventTexts()).toEqual(
        expect.arrayContaining([
          `paused @${running.agentKey}'s session mid-turn (workspace saved)`,
          `paused @${idle.agentKey}'s session (workspace saved)`,
          `stopped @${starting.agentKey}'s session: it hadn't started yet, so it couldn't be paused`,
        ])
      );
      expect(pendingKinds()).toEqual([]);
      expect(thread(threadId).status).toBe("backlog");

      // The turn already running can't start or resume work...
      expect(await errorText(delegate())).toContain(
        "parked in Backlog during your turn"
      );
      expect(
        await errorText(
          run(threadOps.messageWorker, {
            threadId,
            agentKey: running.agentKey,
            text: "Go on.",
          })
        )
      ).toContain("parked in Backlog during your turn");
      expect(
        await errorText(
          run(threadOps.setStatus, { threadId, status: "progress" })
        )
      ).toContain("Only a person moves it out of Backlog");
      expect(session(running.sessionId).state).toBe("suspended");
      // ...and ends idle, showing nothing as working.
      await finishLeadTurn(threadId);
      expect(thread(threadId).orchestrator.running).toBe(false);
      expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
      const lead = rows("threadAgents").find(
        (row) => row.kind === "orchestrator"
      );
      expect(lead?.status).not.toBe("working");
      expect(thread(threadId).status).toBe("backlog");
    });

    test("reports queue while parked; a message holds a parked turn that reads only it", async () => {
      const { threadId, delegate } = await setup();
      const fixer = await delegate();
      inRuntime(fixer.sessionId);
      await finishLeadTurn(threadId);
      await run(threads.setStatus, { threadId, status: "backlog" });
      scheduled = [];
      // The turn finished just before the suspend reached the runtime.
      await runEvent(fixer.sessionId, {
        event: "turn-finished",
        result: { text: "Found it: a missing currency guard.", pushed: true },
      });
      await postUpdates();
      const sent = await run<{ wokeOrchestrator: boolean }>(
        threads.sendMessage,
        { threadId, body: "Also check refunds when you're back." }
      );
      // The lead answers in a parked turn (after the debounce); the worker's
      // report stays queued until the thread leaves Backlog.
      expect(sent.wokeOrchestrator).toBe(true);
      expect(pendingKinds()).toEqual(["worker-finished", "human-message"]);
      expect(thread(threadId).orchestrator).toMatchObject({
        running: false,
        pendingWakes: 2,
      });
      expect(thread(threadId).orchestrator.heldUntil).toBeDefined();
      expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
      expect(scheduledNamed("orchestratorWake:releaseHold")).toHaveLength(1);
      expect(thread(threadId).status).toBe("backlog");
      // The runtime confirms the suspend: still parked, resumable.
      await runEvent(fixer.sessionId, { event: "suspended", reason: "manual" });
      expect(session(fixer.sessionId)).toMatchObject({
        state: "suspended",
        suspendReason: "parked",
      });
    });

    test("leaving Backlog wakes the lead with the paused workers, and they resume", async () => {
      const { threadId, delegate } = await setup();
      const fixer = await delegate();
      const other = await delegate();
      inRuntime(fixer.sessionId);
      inRuntime(other.sessionId, "waiting");
      await finishLeadTurn(threadId);
      await run(threads.setStatus, { threadId, status: "backlog" });
      await run(threads.sendMessage, { threadId, body: "Pick this up later." });
      scheduled = [];
      await run(threads.setStatus, { threadId, status: "progress" });

      expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
      expect(pendingKinds()).toEqual(["human-message", "status"]);
      const wake = rows("orchestratorEvents").at(-1);
      expect(String(wake?.text)).toContain(
        "moved the thread out of Backlog to In progress"
      );
      expect(String(wake?.text)).toContain(
        `@${fixer.agentKey} (mid-turn), @${other.agentKey}.`
      );
      expect(thread(threadId).orchestrator).toMatchObject({
        running: true,
        pendingWakes: 2,
      });
      // The next turn resumes the cut one with a follow-up...
      await runNext("orchestratorRuntime:turn");
      await run(threadOps.messageWorker, {
        threadId,
        agentKey: fixer.agentKey,
        text: "Go on where you left off.",
      });
      expect(session(fixer.sessionId)).toMatchObject({ state: "running" });
      expect(session(fixer.sessionId).suspendReason).toBeUndefined();
      expect(agent(fixer.agentKey)?.status).toBe("working");
      expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(1);
      // ...and new work for the idle one goes to its saved session.
      const again = await delegate();
      expect(again).toMatchObject({
        agentKey: other.agentKey,
        followUp: true,
        sessionId: other.sessionId,
      });
      expect(session(other.sessionId).state).toBe("running");
      // A person can also start a parked session from the session sheet.
      await run(threads.setStatus, { threadId, status: "backlog" });
      expect(session(fixer.sessionId).state).toBe("suspended");
      await run(sessions.resume, { sessionId: fixer.sessionId });
      expect(session(fixer.sessionId).state).toBe("waiting");
    });

    test("resuming a parked worker after Backlog -> Todo moves the thread to In progress", async () => {
      const { threadId, delegate } = await setup();
      const fixer = await delegate();
      inRuntime(fixer.sessionId);
      await finishLeadTurn(threadId);
      await run(threads.setStatus, { threadId, status: "backlog" });
      await run(threads.setStatus, { threadId, status: "todo" });
      expect(thread(threadId).status).toBe("todo");
      await runNext("orchestratorRuntime:turn");
      await run(threadOps.messageWorker, {
        threadId,
        agentKey: fixer.agentKey,
        text: "Go on where you left off.",
      });
      expect(session(fixer.sessionId).state).toBe("running");
      expect(thread(threadId).status).toBe("progress");
      expect(eventTexts().slice(-2)).toEqual([
        "moved the thread to In progress",
        `passed a message to @${fixer.agentKey}`,
      ]);
    });

    test("the orchestrator parking it pauses the workers and keeps what queues", async () => {
      const { threadId, delegate } = await setup();
      const fixer = await delegate();
      inRuntime(fixer.sessionId);
      await run(orchestratorWake.wake, { threadId, reason: "ci" });
      const result = await run(threadOps.setStatus, {
        threadId,
        status: "backlog",
        note: "Parking this until the API freeze ends.",
      });
      expect(result).toEqual({
        stoppedWorkers: [],
        pausedWorkers: [fixer.agentKey],
      });
      expect(session(fixer.sessionId).suspendReason).toBe("parked");
      // Its own turn: the queued event stays, but no turn starts.
      scheduled = [];
      await finishLeadTurn(threadId);
      expect(pendingKinds()).toEqual(["ci"]);
      expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
      // A person moving it out runs one turn with both events.
      await run(threads.setStatus, { threadId, status: "todo" });
      expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
      expect(pendingKinds()).toEqual(["ci", "status"]);
    });

    test("closing a parked thread stops its paused workers; reopening starts fresh", async () => {
      const { threadId, delegate } = await setup();
      const fixer = await delegate();
      inRuntime(fixer.sessionId);
      await finishLeadTurn(threadId);
      await run(threads.setStatus, { threadId, status: "backlog" });
      await run(threads.sendMessage, { threadId, body: "Never mind." });
      await run(threads.setStatus, { threadId, status: "cancelled" });
      expect(session(fixer.sessionId)).toMatchObject({
        state: "finished",
        endReason: "stopped",
      });
      expect(pendingKinds()).toEqual([]);
      scheduled = [];
      await run(threads.setStatus, { threadId, status: "todo" });
      expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
      await runNext("orchestratorRuntime:turn");
      const next = await delegate();
      expect(next.agentKey).toBe(fixer.agentKey);
      expect(session(next.sessionId).state).toBe("starting");
    });
  });

  test("catalog ids map to each CLI; unknown ones run on the harness default", () => {
    expect(harnessModels.cliModelFor("claude-code", "claude-sonnet-5-5")).toBe(
      "claude-sonnet-5-5"
    );
    expect(
      harnessModels.cliModelFor("github-copilot", "claude-sonnet-5-5")
    ).toBe("claude-sonnet-5.5");
    expect(harnessModels.cliModelFor("github-copilot", "gpt-6.2-sol")).toBe(
      "gpt-6.2-sol"
    );
    expect(harnessModels.cliModelFor("antigravity", "gemini-4-neon")).toBe(
      "gemini-4-neon"
    );
    expect(
      harnessModels.cliModelFor("gemini-cli", "gemini-3.1-pro-preview")
    ).toBe("gemini-3.1-pro-preview");
    expect(harnessModels.runLabel("antigravity", "gemini-4-neon")).toBe(
      "Google Antigravity (Gemini Neon)"
    );
    expect(harnessModels.cliModelFor("cursor", "gpt-6.2-sol")).toBeUndefined();
    expect(harnessModels.cliModelFor("cursor", "default")).toBeUndefined();
    expect(harnessModels.runModelId("cursor", "gpt-6.2-sol")).toBe("default");
    expect(harnessModels.runModelId("claude-code", "claude-opus-5-5")).toBe(
      "claude-opus-5-5"
    );
    expect(harnessModels.isHarnessModel("cursor", "claude-sonnet-5-5")).toBe(
      false
    );
  });

  test("run errors become one short sentence", () => {
    const cursor = { harnessId: "cursor", model: "gpt-6.2-sol" };
    expect(
      harnessModels.summarizeRunError(
        "The CLI exited with code 1: ude-opus-4-7-high, claude-opus-4-7-high-fast, claude-opus-4-7-xhigh, claude-opus-4-7-xhigh-fast, claude-opus-4-7-max, claude-opus-4-7-max-fast",
        cursor
      )
    ).toBe("Cursor rejected the model gpt-6.2-sol");
    expect(
      harnessModels.summarizeRunError(
        "The CLI exited with code 1: Cannot use this model: gpt-6.2-sol",
        cursor
      )
    ).toBe("Cursor rejected the model gpt-6.2-sol");
    expect(
      harnessModels.summarizeRunError(
        "The CLI exited with code 1: Error: 401 Unauthorized",
        { harnessId: "claude-code" }
      )
    ).toBe(
      "Claude Agent rejected the connected login; reconnect it in Settings > Harnesses"
    );
    expect(
      harnessModels.summarizeRunError(
        "The CLI exited with code 2: Too many requests, slow down",
        { harnessId: "github-copilot" }
      )
    ).toBe("GitHub Copilot hit a rate or usage limit");
    expect(
      harnessModels.summarizeRunError(
        "The CLI exited with code 1: segfault at 0x0",
        cursor
      )
    ).toBe("The Cursor CLI exited with code 1");
    expect(
      harnessModels.summarizeRunError(
        "Nobody in this workspace has connected Cursor yet. Connect it first.",
        cursor
      )
    ).toBe("Nobody in this workspace has connected Cursor yet.");
  });

  test("display names number only parallel workers", () => {
    expect(agentDisplayName("Fixer", "fixer")).toBe("Fixer");
    expect(agentDisplayName("Fixer", "fixer-2")).toBe("Fixer 2");
    expect(agentDisplayName("Fixer", "fixer-1")).toBe("Fixer");
    expect(agentDisplayName("Fixer 2", "fixer-2")).toBe("Fixer 2");
    expect(agentDisplayName("Test writer", "test-writer")).toBe("Test writer");
  });

  test("a failed worker is reused on its next run and says it switched", async () => {
    const { threadId, roleId, delegate } = await setup();
    const first = await delegate();
    expect(first.agentKey).toBe("fixer");
    const firstSession = rows("sessions").find(
      (row) => row._id === first.sessionId
    );
    // gpt-6.2-sol isn't a Cursor model: the run records (and uses) the default.
    expect(firstSession).toMatchObject({
      harnessId: "cursor",
      modelId: "default",
    });
    await runEvent(first.sessionId, {
      event: "failed",
      error:
        "The CLI exited with code 1: Cannot use this model: x. Available models: a-b-c, d-e-f",
    });
    expect(agent("fixer")).toMatchObject({
      status: "error",
      activity: "The Cursor CLI exited with code 1",
    });
    const failed = rows("sessions").find((row) => row._id === first.sessionId);
    expect(String(failed?.error)).toContain("Available models");
    expect(
      rows("sessionItems").some(
        (row) => row.sessionId === first.sessionId && row.type === "tool-result"
      )
    ).toBe(true);

    db.patch("agentRoles", roleId, {
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
    });
    const second = await delegate();
    expect(second.agentKey).toBe("fixer");
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(
      rows("threadAgents").filter((row) => row.kind === "worker")
    ).toHaveLength(1);
    expect(agent("fixer")).toMatchObject({
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      sessionId: second.sessionId,
      status: "working",
      name: "Builder",
    });
    const switched = rows("threadActivities").find(
      (row) =>
        row.type === "event" &&
        String(row.text).startsWith("switched from Cursor")
    );
    expect(switched).toMatchObject({
      actorId: "fixer",
      kind: "status",
      text: "switched from Cursor (Default model) to Claude Agent (Claude Sonnet 5.5)",
    });
    // Both runs stay as sessions of @fixer.
    expect(
      rows("sessions").filter(
        (row) => row.threadId === threadId && row.agentKey === "fixer"
      )
    ).toHaveLength(2);

    // While @fixer runs, more work on the role is parallel: a second worker.
    const parallel = await delegate();
    expect(parallel.agentKey).toBe("fixer-2");
    expect(agent("fixer-2")).toMatchObject({ name: "Builder 2" });
  });

  test("a person stopping the only worker settles the lead and wakes it", async () => {
    const { delegate } = await setup();
    await delegate();
    const threadId = rows("threads")[0]?._id;
    const before = rows("orchestratorEvents").length;
    await run(threadOps.stopWorker, {
      threadId,
      agentKey: "fixer",
      actorKey: `user:${USER}`,
    });
    expect(agent("handoff")?.activity ?? "").not.toContain("@fixer");
    const events = rows("orchestratorEvents");
    expect(events).toHaveLength(before + 1);
    expect(events.at(-1)).toMatchObject({ kind: "worker-stopped" });
    expect(String(events.at(-1)?.text)).toContain("nothing else is running");
  });

  test("an old run's late failure doesn't touch the worker's new run", async () => {
    const { delegate } = await setup();
    const first = await delegate();
    // Stop it (finished), then run again.
    await run(threadOps.stopWorker, {
      threadId: rows("threads")[0]?._id,
      agentKey: "fixer",
    });
    const second = await delegate();
    expect(second.agentKey).toBe("fixer");
    const old = rows("sessions").find((row) => row._id === first.sessionId);
    if (!old) {
      throw new Error("missing session");
    }
    await sessions.failSession(
      ctx as never,
      old as never,
      "The CLI exited with code 1"
    );
    expect(agent("fixer")).toMatchObject({
      status: "working",
      sessionId: second.sessionId,
    });
  });

  test("a legacy update_role approval still unlocks the thread override", async () => {
    const { threadId } = await setup();
    const gate = () =>
      run<{ approvalId: string | null; approvedBy: string | null }>(
        orchestratorContext.workspaceChangeGate,
        {
          threadId,
          tool: "roles_set_thread_override",
          inputHash: "h",
          legacyRole: "fixer",
        }
      );
    const approval = (fields: Record<string, unknown>) =>
      db.insert("threadActivities", {
        threadId,
        organizationId: ORG,
        at: Date.now(),
        type: "approval",
        authorKey: "handoff",
        authorId: "handoff",
        question: "OK?",
        detail: "",
        state: "approved",
        resolvedBy: `user:${USER}`,
        resolvedAt: Date.now() + 1,
        ...fields,
      });
    // A yes for something else (a PR, a free-form plan, another role) doesn't.
    await approval({ question: "Open the PR?" });
    await approval({ purpose: { kind: "open_pr", agent: "fixer" } });
    await approval({ purpose: { kind: "update_role", role: "investigator" } });
    expect(await gate()).toMatchObject({ approvalId: null });
    const approvalId = await approval({
      purpose: { kind: "update_role", role: "fixer", harness: "claude-code" },
    });
    expect(await gate()).toMatchObject({ approvalId, approvedBy: USER });
    await run(threadOps.consumeApproval, { activityId: approvalId });
    expect(await gate()).toMatchObject({ approvalId: null });
  });

  /** The session row of a delegation. */
  const sessionRow = (id: string) => {
    const row = rows("sessions").find((session) => session._id === id);
    if (!row) {
      throw new Error(`missing session ${id}`);
    }
    return row;
  };

  /** The run started in the runtime and its first turn finished (idle). */
  const finishFirstTurn = async (sessionId: string) => {
    db.patch("sessions", sessionId, { runnerName: `session:${sessionId}` });
    await runEvent(sessionId, {
      event: "turn-finished",
      result: {
        text: "Fixed it.",
        pushed: true,
        branch: "handoff/hnd-1-fixer",
        commitSha: "a".repeat(40),
        newCommits: [{ sha: "a".repeat(40), subject: "Fix checkout" }],
        turnFilesChanged: 1,
        turnAdditions: 3,
        turnDeletions: 1,
      },
    });
    await postUpdates();
  };

  test("a worker a person paused isn't woken by its orchestrator; new work goes to a new worker", async () => {
    const { threadId, roleId, delegate } = await setup();
    db.patch("agentRoles", roleId, {
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
    });
    const first = await delegate();
    await finishFirstTurn(first.sessionId);
    db.patch("sessions", first.sessionId, { runAsUserId: USER });
    await run(sessions.suspend, { sessionId: first.sessionId });
    expect(sessionRow(first.sessionId)).toMatchObject({
      state: "suspended",
      suspendedBy: USER,
    });
    expect(
      await errorText(
        run(threadOps.messageWorker, {
          threadId,
          agentKey: first.agentKey,
          text: "Carry on.",
        })
      )
    ).toBe(
      `@${first.agentKey} was paused by Dana Lee. Ask them to start it again, or delegate the work (it goes to a new worker).`
    );
    expect(sessionRow(first.sessionId).state).toBe("suspended");
    expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(0);
    const second = await run<{ agentKey: string; sessionId: string }>(
      threadOps.delegate,
      {
        threadId,
        roleSlug: "fixer",
        summary: "Add a null test",
        task: "Add a null test.",
        repositoryId: sessionRow(first.sessionId).repositoryId,
      }
    );
    expect(second.agentKey).not.toBe(first.agentKey);
    expect(second.sessionId).not.toBe(first.sessionId);
    // The paused session is left as it was.
    expect(sessionRow(first.sessionId).state).toBe("suspended");
  });

  test("an idle-suspended worker still takes follow-ups from its orchestrator", async () => {
    const { threadId, roleId, delegate } = await setup();
    db.patch("agentRoles", roleId, {
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
    });
    const first = await delegate();
    await finishFirstTurn(first.sessionId);
    await runEvent(first.sessionId, { event: "suspended", reason: "idle" });
    expect(sessionRow(first.sessionId).state).toBe("suspended");
    scheduled = [];
    const second = await run<{ followUp: boolean; sessionId: string }>(
      threadOps.delegate,
      {
        threadId,
        roleSlug: "fixer",
        summary: "Add a null test",
        task: "Add a null test.",
        repositoryId: sessionRow(first.sessionId).repositoryId,
      }
    );
    expect(second).toMatchObject({
      followUp: true,
      sessionId: first.sessionId,
    });
    expect(sessionRow(first.sessionId).state).toBe("running");
    expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(1);
  });

  test("an idle worker takes the next task in its open session, then switches runs on the same branch", async () => {
    const { threadId, roleId, delegate } = await setup();
    db.patch("agentRoles", roleId, {
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
    });
    const first = await delegate();
    await finishFirstTurn(first.sessionId);
    expect(sessionRow(first.sessionId)).toMatchObject({ state: "waiting" });
    db.patch("sessions", first.sessionId, {
      prNumber: 20,
      prUrl: "https://github.com/acme/shop/pull/20",
    });
    scheduled = [];

    // Same harness and model: a follow-up turn in the same session.
    const second = await run<{
      agentKey: string;
      followUp: boolean;
      sessionId: string;
    }>(threadOps.delegate, {
      threadId,
      roleSlug: "fixer",
      summary: "Add a null test",
      task: "Add a test for truncate(null, 5).",
    });
    expect(second).toMatchObject({
      agentKey: "fixer",
      followUp: true,
      sessionId: first.sessionId,
    });
    expect(rows("sessions")).toHaveLength(1);
    expect(scheduledNamed("threadRuns:messageRun")).toEqual([
      expect.objectContaining({
        args: {
          sessionId: first.sessionId,
          text: "Add a test for truncate(null, 5).",
        },
      }),
    ]);
    expect(scheduledNamed("threadRuns:startSessionRun")).toHaveLength(0);
    expect(
      rows("threadActivities").filter((row) => row.type === "delegation")
    ).toHaveLength(2);
    expect(sessionRow(first.sessionId)).toMatchObject({ state: "running" });

    // Busy (running): parallel work gets a numbered worker.
    const parallel = await delegate();
    expect(parallel.agentKey).toBe("fixer-2");
    await run(threadOps.stopWorker, { threadId, agentKey: "fixer-2" });

    // The turn finishes; the role switches model; the next task is a new run
    // of the same @fixer on the same branch, and the PR carries over.
    await runEvent(first.sessionId, {
      event: "turn-finished",
      result: { text: "Added it.", pushed: false, newCommits: [] },
    });
    db.patch("agentRoles", roleId, { modelId: "claude-haiku-5-5" });
    scheduled = [];
    const third = await delegate();
    expect(third.agentKey).toBe("fixer");
    expect(third.sessionId).not.toBe(first.sessionId);
    expect(sessionRow(first.sessionId)).toMatchObject({
      state: "finished",
      endReason: "completed",
    });
    expect(sessionRow(third.sessionId)).toMatchObject({
      branch: "handoff/hnd-1-fixer",
      modelId: "claude-haiku-5-5",
      prNumber: 20,
    });
    expect(scheduledNamed("threadRuns:stopRun")).toHaveLength(0); // no runAsUserId
    expect(scheduledNamed("threadRuns:startSessionRun")).toHaveLength(1);
    expect(
      rows("threadActivities").find(
        (row) => row.type === "event" && String(row.text).startsWith("switched")
      )
    ).toMatchObject({
      actorId: "fixer",
      text: "switched from Claude Sonnet 5.5 to Claude Haiku 5.5 on Claude Agent",
    });
  });

  test("a worker a person drives is busy, even while waiting", async () => {
    const { delegate } = await setup();
    const first = await delegate();
    db.patch("sessions", first.sessionId, {
      state: "waiting",
      driver: { kind: "human", userId: USER },
      runnerName: "r",
    });
    const second = await delegate();
    expect(second.agentKey).toBe("fixer-2");
    expect(threadOps.isBusySession(sessionRow(first.sessionId) as never)).toBe(
      true
    );
  });

  test("turns without new commits get no facts", async () => {
    const { delegate, roleId } = await setup();
    db.patch("agentRoles", roleId, {
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
    });
    const first = await delegate();
    await finishFirstTurn(first.sessionId);
    await runEvent(first.sessionId, {
      event: "turn-finished",
      result: {
        text: "Tests pass, nothing to change.",
        pushed: false,
        branch: "handoff/hnd-1-fixer",
        filesChanged: 3,
        additions: 51,
        deletions: 0,
        newCommits: [],
      },
    });
    await postUpdates();
    const updates = rows("threadActivities").filter(
      (row) => row.type === "update"
    );
    expect(updates).toHaveLength(2);
    expect(updates[0]?.facts).toEqual([
      { label: "Branch", value: "handoff/hnd-1-fixer", mono: true },
      { label: "Files changed", value: "1" },
      { label: "Diff", value: "+3 -1", mono: true },
      { label: "Commit", value: "aaaaaaa", mono: true },
    ]);
    expect(updates[1]?.facts).toBeUndefined();
  });

  test("a person's pushes while driving are posted and reported on hand-back", async () => {
    const { delegate, roleId } = await setup();
    db.patch("agentRoles", roleId, {
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
    });
    const first = await delegate();
    await finishFirstTurn(first.sessionId);
    // Driving (Continue in Claude): the person's messages still go in.
    db.patch("sessions", first.sessionId, {
      driver: { kind: "human", userId: USER },
      driverCommits: [],
    });
    await run(sessionQueue.send, {
      sessionId: first.sessionId,
      text: "Add a one-line JSDoc above truncate(), then commit.",
    });
    const sha = "c4e5728".padEnd(40, "0");
    await runEvent(first.sessionId, {
      event: "turn-finished",
      result: {
        text: "Added the JSDoc.",
        pushed: true,
        branch: "handoff/hnd-1-fixer",
        commitSha: sha,
        newCommits: [{ sha, subject: "docs(utils): document truncate" }],
        turnFilesChanged: 1,
        turnAdditions: 1,
        turnDeletions: 0,
      },
    });
    await postUpdates();
    expect(rows("threadActivities").at(-1)).toMatchObject({
      type: "update",
      authorId: "fixer",
      summary:
        "Pushed c4e5728 while @dana drove: docs(utils): document truncate",
    });
    expect(sessionRow(first.sessionId).driverCommits).toEqual([
      { sha, subject: "docs(utils): document truncate" },
    ]);
    await run(sessions.handBack, { sessionId: first.sessionId });
    const wake = rows("orchestratorEvents").find(
      (row) => row.kind === "handback"
    );
    expect(wake?.text).toBe(
      'Dana Lee handed back @fixer. While they drove, it pushed c4e5728 "docs(utils): document truncate". Their last instruction to it: "Add a one-line JSDoc above truncate(), then commit."'
    );
    expect(sessionRow(first.sessionId).driverCommits).toEqual([]);
  });

  test("messages typed in a burst are stored once each, in order, across a retried call", async () => {
    const { threadId } = await setup();
    const sent = await run<{ activityId: string }[]>(threads.sendMessages, {
      threadId,
      messages: [
        { body: "one", clientId: "c1" },
        { body: "two", clientId: "c2" },
      ],
    });
    const again = await run<{ activityId: string }[]>(threads.sendMessages, {
      threadId,
      messages: [
        { body: "two", clientId: "c2" },
        { body: "three", clientId: "c3" },
      ],
    });
    expect(again[0]?.activityId).toBe(sent[1]?.activityId);
    const bodies = db
      .rows("threadActivities")
      .filter((row) => row.type === "message" && row.threadId === threadId)
      .map((row) => row.body);
    expect(bodies.slice(-3)).toEqual(["one", "two", "three"]);
  });

  test("humans who take part are recorded for My threads", async () => {
    const { threadId } = await setup();
    expect(thread(threadId).humanUserIds).toEqual([USER]);
    await run(threads.sendMessage, { threadId, body: "@sam can you look?" });
    expect(thread(threadId).humanUserIds).toEqual([USER, "user_sam"]);
    const [row] = await run<{ involvesViewer: boolean }[]>(threads.list, {});
    expect(row?.involvesViewer).toBe(true);
  });
});

describe("pull requests", () => {
  test("the PR card and link are the orchestrator's, naming the worker's branch", async () => {
    const threadRuns = await import("../convex/threadRuns");
    const { sessionId } = await withWorker();
    await run(threadRuns.recordPullRequest, {
      sessionId,
      number: 20,
      url: "https://github.com/acme/shop/pull/20",
      title: "fix: truncate",
      additions: 3,
      deletions: 1,
      files: 1,
      draft: true,
    });
    expect(
      rows("threadActivities").find((row) => row.type === "pr")
    ).toMatchObject({
      authorKey: "handoff",
      authorId: "handoff",
      state: "draft",
    });
    expect(rows("threadLinks")[0]).toMatchObject({
      linkedByKey: "handoff",
      how: "opened the PR from @fixer's branch",
    });
  });
});

describe("live read models", () => {
  test("listForThread carries each session's latest item; live rows live apart", async () => {
    const { threadId, sessionId } = await withWorker();
    await runEvent(sessionId, {
      event: "items",
      items: [
        { type: "thought", text: "Looking around" },
        {
          type: "tool-call",
          tool: "Bash",
          command: `npx jest ${"x".repeat(300)}`,
        },
      ],
    });
    const [view] = await run<{ lastItem?: Record<string, string> }[]>(
      sessions.listForThread,
      { threadId }
    );
    expect(view?.lastItem?.type).toBe("tool-call");
    expect(view?.lastItem?.tool).toBe("Bash");
    expect(view?.lastItem?.command?.length).toBeLessThanOrEqual(120);
    await run(threadOps.setLive, {
      threadId,
      live: { phase: "thinking", label: "Thinking", at: 1, step: 1 },
    });
    const live = { phase: "thinking", label: "Thinking", at: 1, step: 1 };
    expect(await run(threads.liveFor, { threadId })).toEqual([
      { threadId, agentKey: "handoff", live },
    ]);
    expect(await run(threads.liveForWorkspace, {})).toEqual([
      { threadId, agentKey: "handoff", live },
    ]);
    // Live steps stay out of the agent rows (threads.get / list).
    const [row] = await run<{ agents: Record<string, unknown>[] }[]>(
      threads.list,
      {}
    );
    expect(
      row?.agents.find((agent) => agent.key === "handoff")
    ).not.toHaveProperty("live");
    await run(threadOps.setLive, {
      threadId,
      live: { ...live, label: "Writing a message", step: 2 },
    });
    expect(rows("agentLive")).toHaveLength(1);
    await run(threadOps.setLive, { threadId });
    expect(rows("agentLive")).toHaveLength(0);
    expect(await run(threads.liveFor, { threadId })).toEqual([]);
  });

  test("a turn's steps ride on its live row, then stay as its summary", async () => {
    const { threadId } = await withWorker();
    const thinking = {
      label: "Thinking",
      phase: "thinking" as const,
      startedAt: 1000,
      endedAt: 3000,
    };
    const designing = {
      label: "Designing the app",
      phase: "tool" as const,
      startedAt: 3000,
    };
    const live = {
      phase: "tool",
      label: "Designing the app",
      at: 3000,
      step: 2,
    };
    await run(threadOps.setLive, {
      threadId,
      agentKey: "handoff",
      live,
      work: { startedAt: 1000, total: 2, steps: [thinking, designing] },
      visible: true,
    });
    expect(await run(threads.liveFor, { threadId })).toEqual([
      {
        threadId,
        agentKey: "handoff",
        live,
        work: { startedAt: 1000, total: 2, steps: [thinking, designing] },
      },
    ]);
    // The workspace read (list typing dots) stays small: no steps.
    expect(await run(threads.liveForWorkspace, {})).toEqual([
      { threadId, agentKey: "handoff", live },
    ]);
    // The turn ends: its final steps are kept and the live row goes.
    const saving = {
      label: "Saving records",
      phase: "tool" as const,
      startedAt: 9000,
      endedAt: 9500,
      count: 3,
    };
    const final = {
      startedAt: 1000,
      total: 3,
      steps: [thinking, { ...designing, endedAt: 9000 }, saving],
    };
    await run(threadOps.setLive, {
      threadId,
      agentKey: "handoff",
      work: final,
      endedAt: 73_000,
    });
    expect(rows("agentLive")).toHaveLength(0);
    expect(await run(threads.turnWorkFor, { threadId })).toEqual([
      expect.objectContaining({
        agentKey: "handoff",
        startedAt: 1000,
        endedAt: 73_000,
        total: 3,
        steps: final.steps,
      }),
    ]);
    // No reasoning came: the step has none, and nothing stands in for it.
    const [turn] = await run<{ _id: string }[]>(threads.turnWorkFor, {
      threadId,
    });
    expect(
      await run(threads.turnReasoningFor, { turnWorkId: turn?._id })
    ).toEqual([null, null, null]);
    // A turn that only thought and wrote leaves no summary.
    await run(threadOps.setLive, {
      threadId,
      agentKey: "handoff",
      work: { startedAt: 80_000, total: 1, steps: [thinking] },
      endedAt: 81_000,
    });
    expect(rows("turnWork")).toHaveLength(1);
  });

  test("a step's reasoning is stored with it, read only when opened", async () => {
    const { threadId } = await withWorker();
    const thought = "They want members and renewals.\n\nA members table first.";
    const thinking = {
      label: "Thinking",
      phase: "thinking" as const,
      startedAt: 1000,
      endedAt: 3000,
      reasoning: thought,
    };
    const designing = {
      label: "Designing the app",
      phase: "tool" as const,
      startedAt: 3000,
      endedAt: 9000,
    };
    const work = { startedAt: 1000, total: 2, steps: [thinking, designing] };
    const live = {
      phase: "tool",
      label: "Designing the app",
      at: 3000,
      step: 2,
    };
    await run(threadOps.setLive, {
      threadId,
      agentKey: "handoff",
      live,
      work,
      visible: true,
    });
    // Live: the open step list shows it as the turn goes.
    const [row] = await run<{ work?: typeof work }[]>(threads.liveFor, {
      threadId,
    });
    expect(row?.work?.steps[0]?.reasoning).toBe(thought);
    await run(threadOps.setLive, {
      threadId,
      agentKey: "handoff",
      work,
      endedAt: 10_000,
    });
    // Stored on the step itself.
    const [stored] = rows("turnWork") as unknown as { steps: unknown[] }[];
    expect(stored?.steps[0]).toEqual(thinking);
    // The chat's list of turns stays small: a flag, not the text.
    const turns = await run<{ _id: string; steps: unknown[] }[]>(
      threads.turnWorkFor,
      { threadId }
    );
    const { reasoning: _text, ...flagged } = thinking;
    expect(turns[0]?.steps).toEqual([
      { ...flagged, reasoned: true },
      designing,
    ]);
    // Opening the turn reads its reasoning, step by step.
    expect(
      await run(threads.turnReasoningFor, { turnWorkId: turns[0]?._id })
    ).toEqual([thought, null]);
  });
});

describe("approval requests", () => {
  test("a new ask supersedes the asker's older pending one and lands last", async () => {
    const { threadId } = await createThread();
    const ask = (role: string) =>
      run<{ activityId: string; superseded: number }>(
        threadOps.requestApproval,
        {
          threadId,
          question: `Switch ${role}?`,
          detail: "",
          purpose: { kind: "update_role", role },
        }
      );
    const first = await ask("fixer");
    expect(first.superseded).toBe(0);
    // A different action: the stranded older ask is superseded, not blocking.
    const second = await ask("investigator");
    expect(second.superseded).toBe(1);
    // The same action again: re-surfaced at the bottom as a fresh card.
    const third = await ask("investigator");
    expect(third.superseded).toBe(1);
    const approvals = rows("threadActivities").filter(
      (row) => row.type === "approval"
    );
    expect(approvals.map((row) => row.state)).toEqual([
      "superseded",
      "superseded",
      "pending",
    ]);
    expect(approvals[0]?.supersededBy).toBe(second.activityId);
    expect(approvals[1]?.supersededBy).toBe(third.activityId);
    const latest = approvals.at(-1);
    expect(latest?._id).toBe(third.activityId);
    expect(
      Math.max(...rows("threadActivities").map((row) => row.at as number))
    ).toBe(latest?.at);
    expect(rows("threads")[0]?.attention).toBe("needs-you");
  });

  test("a superseded ask can't be answered; the newest one can", async () => {
    const { threadId } = await createThread();
    const ask = async () =>
      (
        await run<{ activityId: string }>(threadOps.requestApproval, {
          threadId,
          question: "Delegate the fix?",
          detail: "",
          purpose: { kind: "delegate" },
        })
      ).activityId;
    const old = await ask();
    const fresh = await ask();
    expect(
      await errorText(
        run(threads.resolveApproval, { activityId: old, approve: true })
      )
    ).toContain("replaced by a newer one");
    await run(threads.resolveApproval, { activityId: fresh, approve: true });
    const row = rows("threadActivities").find((item) => item._id === fresh);
    expect(row?.state).toBe("approved");
  });

  test("a PR-scoped ask is deduped per purpose and PR head", async () => {
    const { threadId } = await createThread();
    const sessionId = await db.insert("sessions", {
      threadId,
      agentKey: "fixer",
      ci: { seq: 1, state: "polling", since: 1, attempt: 0, headSha: "sha1" },
    });
    await db.insert("threadAgents", {
      threadId,
      key: "fixer",
      kind: "worker",
      status: "working",
      sessionId,
    });
    await db.insert("threadAgents", {
      threadId,
      key: "security",
      kind: "orchestrator",
      status: "working",
    });
    const ask = async (purpose: Record<string, unknown>, authorKey?: string) =>
      await run<{ activityId: string; existing?: boolean; superseded: number }>(
        threadOps.requestApproval,
        {
          threadId,
          question: "Merge despite failing CI?",
          detail: "",
          purpose,
          ...(authorKey ? { authorKey } : {}),
        }
      );
    const first = await ask({ kind: "merge", agent: "fixer" });
    expect(first.existing).toBeUndefined();
    // Same purpose and head (another wording, overrideCi, another asker): the same card.
    const again = await ask({
      kind: "merge",
      agent: "@fixer",
      overrideCi: true,
    });
    expect(again).toEqual({
      activityId: first.activityId,
      superseded: 0,
      existing: true,
    });
    expect(
      (await ask({ kind: "merge", agent: "fixer" }, "security")).activityId
    ).toBe(first.activityId);
    // Another purpose for the same worker is its own card.
    const ready = await ask({ kind: "mark_ready", agent: "fixer" }, "security");
    expect(ready.activityId).not.toBe(first.activityId);
    expect(
      rows("threadActivities").find((row) => row._id === first.activityId)
        ?.state
    ).toBe("pending");
    const approvals = () =>
      rows("threadActivities").filter((row) => row.type === "approval");
    expect(approvals()).toHaveLength(2);
    // A new push: asking again replaces the card with one for the new head.
    db.patch("sessions", sessionId as never, {
      ci: { seq: 2, state: "polling", since: 2, attempt: 0, headSha: "sha2" },
    });
    const fresh = await ask({ kind: "merge", agent: "fixer" });
    expect(fresh.activityId).not.toBe(first.activityId);
    expect(approvals().find((row) => row._id === first.activityId)?.state).toBe(
      "superseded"
    );
  });

  test("only the asker's own pending asks are superseded", async () => {
    const { threadId } = await createThread();
    await run(threadOps.requestApproval, {
      threadId,
      question: "Lead asks?",
      detail: "",
    });
    await db.insert("threadAgents", {
      threadId,
      key: "security",
      kind: "orchestrator",
      status: "working",
    });
    const { superseded } = await run<{ superseded: number }>(
      threadOps.requestApproval,
      {
        threadId,
        question: "Security asks?",
        detail: "",
        authorKey: "security",
      }
    );
    expect(superseded).toBe(0);
    expect(
      rows("threadActivities")
        .filter((row) => row.type === "approval")
        .map((row) => row.state)
    ).toEqual(["pending", "pending"]);
  });
});

describe("Never ask mode turns approvals off", () => {
  const workspaceChange = {
    kind: "workspace_change" as const,
    tool: "update_budget",
    summary: "Raise the budget to $50",
    inputHash: "hash",
    input: { limitUsd: 50 },
    capability: "member",
  };

  /** A thread whose creation turn has finished (later wakes start a turn). */
  const idleThread = async () => {
    const created = await createThread();
    await runNext("orchestratorRuntime:turn");
    scheduled = [];
    return created;
  };

  const approvals = () =>
    rows("threadActivities").filter((row) => row.type === "approval");

  test("request_approval is refused in Bypass, allowed in Edit freely; workspace changes still ask", async () => {
    const { threadId } = await idleThread();
    // The seeded lead's default is Edit freely: asking works.
    await run(threadOps.requestApproval, {
      threadId,
      question: "Merge PR #20?",
      detail: "CI is green.",
      purpose: { kind: "open_pr", agent: "fixer" },
    });
    expect(approvals().map((row) => row.state)).toEqual(["pending"]);
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    for (const purpose of [
      { kind: "open_pr", agent: "fixer" },
      { kind: "delegate" },
      undefined,
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one ask at a time.
      const error = await errorText(
        run(threadOps.requestApproval, {
          threadId,
          question: "OK to go?",
          detail: "",
          ...(purpose ? { purpose } : {}),
        })
      );
      expect(error).toContain("Don't ask mode: approvals are off");
    }
    const { activityId } = await run<{ activityId: string }>(
      threadOps.requestApproval,
      {
        threadId,
        question: "Raise the budget to $50?",
        detail: "",
        purpose: workspaceChange,
      }
    );
    expect(approvals().find((row) => row._id === activityId)?.state).toBe(
      "pending"
    );
    // The merge gate asks a person for risky merges in every mode.
    const merge = await run<{ activityId: string }>(threadOps.requestApproval, {
      threadId,
      question: "Merge PR #20 (it changes the lockfile)?",
      detail: "",
      purpose: { kind: "merge", agent: "fixer" },
    });
    expect(approvals().find((row) => row._id === merge.activityId)?.state).toBe(
      "pending"
    );
  });

  test("in Bypass a merge approval the lead asks for reaches the merge gate", async () => {
    const { threadId } = await withWorker();
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    const { activityId } = await run<{ activityId: string }>(
      threadOps.requestApproval,
      {
        threadId,
        question: "Merge PR #20 (it changes the lockfile)?",
        detail: "",
        purpose: { kind: "merge", agent: "fixer" },
      }
    );
    const gate = () =>
      run<{ approval: { id: string } | null; pending: boolean }>(
        orchestratorMerge.mergeGate,
        { threadId, agentKey: "@fixer" }
      );
    expect(await gate()).toMatchObject({ approval: null, pending: true });
    await run(threads.resolveApproval, { activityId, approve: true });
    expect(await gate()).toMatchObject({
      approval: { id: activityId },
      pending: false,
    });
  });

  test("switching to Bypass withdraws a pending PR ask and wakes the lead", async () => {
    const { threadId } = await idleThread();
    await run(threadOps.requestApproval, {
      threadId,
      question: "Open the PR for the fix?",
      detail: "Lint also fails on main.",
      purpose: { kind: "open_pr", agent: "fixer" },
    });
    expect(thread(threadId).attention).toBe("needs-you");
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    expect(approvals().map((row) => row.state)).toEqual(["superseded"]);
    expect(approvals()[0]?.supersededReason).toBe("bypass");
    expect(thread(threadId).attention).toBe("none");
    const lead = rows("threadAgents").find((row) => row.key === "handoff");
    expect(lead?.status).toBe("working");
    const wake = rows("orchestratorEvents").at(-1);
    expect(wake).toMatchObject({ kind: "approval" });
    expect(wake?.text).toContain("switched the task to Don't ask");
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
    // Picking Bypass again changes nothing and wakes nobody.
    scheduled = [];
    const events = rows("orchestratorEvents").length;
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    expect(rows("orchestratorEvents")).toHaveLength(events);
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
  });

  test("a pending workspace change survives the switch and keeps the thread flagged", async () => {
    const { threadId } = await idleThread();
    await run(threadOps.requestApproval, {
      threadId,
      question: "Open the PR?",
      detail: "",
      purpose: { kind: "open_pr", agent: "fixer" },
    });
    await db.insert("threadAgents", {
      threadId,
      key: "security",
      kind: "orchestrator",
      status: "needs-you",
    });
    await run(threadOps.requestApproval, {
      threadId,
      question: "Raise the budget to $50?",
      detail: "",
      authorKey: "security",
      purpose: workspaceChange,
    });
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    expect(approvals().map((row) => row.state)).toEqual([
      "superseded",
      "pending",
    ]);
    expect(thread(threadId).attention).toBe("needs-you");
    expect(
      rows("threadAgents").find((row) => row.key === "security")?.status
    ).toBe("needs-you");
  });

  test("a closed thread withdraws the asks but wakes nobody", async () => {
    const { threadId } = await idleThread();
    await run(threadOps.requestApproval, {
      threadId,
      question: "Merge PR #20?",
      detail: "",
      purpose: { kind: "open_pr", agent: "fixer" },
    });
    await db.patch("threads", threadId, { status: "done" });
    const events = rows("orchestratorEvents").length;
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    expect(approvals().map((row) => row.state)).toEqual(["superseded"]);
    expect(rows("orchestratorEvents")).toHaveLength(events);
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
  });

  test("a plain yes/no question stays open: withdrawing it would read as a yes", async () => {
    const { threadId } = await idleThread();
    await run(threadOps.requestApproval, {
      threadId,
      question: "Should the fix also cover guest checkout?",
      detail: "",
    });
    const events = rows("orchestratorEvents").length;
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    expect(approvals().map((row) => row.state)).toEqual(["pending"]);
    expect(thread(threadId).attention).toBe("needs-you");
    expect(rows("orchestratorEvents")).toHaveLength(events);
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(0);
  });

  test("answering a withdrawn ask says approvals are off", async () => {
    const { threadId } = await idleThread();
    const { activityId } = await run<{ activityId: string }>(
      threadOps.requestApproval,
      {
        threadId,
        question: "Merge PR #20?",
        detail: "",
        purpose: { kind: "open_pr", agent: "fixer" },
      }
    );
    await run(threads.setPermissionMode, {
      threadId,
      mode: "bypassPermissions",
    });
    expect(
      await errorText(
        run(threads.resolveApproval, { activityId, approve: true })
      )
    ).toContain("withdrawn: approvals are off in Don't ask mode");
  });

  test("a lead whose default becomes Bypass withdraws asks on threads that follow it", async () => {
    const { threadId: follows } = await idleThread();
    const { threadId: overridden } = await idleThread();
    const ask = async (threadId: string) =>
      await run(threadOps.requestApproval, {
        threadId,
        question: "Open the PR?",
        detail: "",
        purpose: { kind: "open_pr", agent: "fixer" },
      });
    await ask(follows);
    await run(threads.setPermissionMode, {
      threadId: overridden,
      mode: "acceptEdits",
    });
    await ask(overridden);
    const lead = rows("orchestrators").find((row) => row.isLead);
    if (!lead) {
      throw new Error("no lead");
    }
    scheduled = [];
    await run(orchestratorsModule.update, {
      id: lead._id,
      expectedRevision: lead.revision,
      patch: { defaultPermissionMode: "bypassPermissions" },
    });
    expect(
      scheduledNamed("threads:withdrawApprovalsForLeadDefault")
    ).toHaveLength(1);
    // Runs page by page, status by status, until every open status is read.
    while (scheduledNamed("threads:withdrawApprovalsForLeadDefault").length) {
      // biome-ignore lint/performance/noAwaitInLoops: batches run in order.
      await runNext("threads:withdrawApprovalsForLeadDefault");
    }
    const stateOf = (threadId: string) =>
      approvals().find((row) => row.threadId === threadId)?.state;
    expect(stateOf(follows)).toBe("superseded");
    expect(stateOf(overridden)).toBe("pending");
    expect(
      rows("orchestratorEvents").filter(
        (row) => row.threadId === follows && row.kind === "approval"
      )
    ).toHaveLength(1);
  });
});

describe("worker reports (handoff MCP worker tools)", () => {
  const workerActor = (threadId: string, sessionId: string) => ({
    kind: "worker" as const,
    organizationId: ORG,
    threadId,
    sessionId,
    agentKey: "fixer",
  });

  test("report_result becomes the update card verbatim, posted once, and wakes with the report", async () => {
    const { threadId, sessionId } = await withWorker();
    const actor = workerActor(threadId, sessionId);
    await run(workerReports.recordReport, {
      actor,
      status: "done",
      summary: "First draft.",
      facts: [],
      findings: [],
    });
    // The last call of the turn wins.
    const answer = await run(workerReports.recordReport, {
      actor,
      status: "done",
      summary: "`formatAmount` now guards the currency. Tests pass.",
      facts: [{ label: "Root cause", value: "missing currency check" }],
      findings: [
        { title: "No test for EUR", severity: "low", ref: "src/money.ts:12" },
      ],
    });
    expect(answer).toBe(workerReports.REPORT_RECORDED);
    await runEvent(sessionId, {
      event: "turn-finished",
      result: {
        text: "A long closing note the summarizer would have rewritten.",
        pushed: true,
        branch: "handoff/hnd-1-fixer",
        filesChanged: 2,
        additions: 10,
        deletions: 1,
      },
    });
    // No summary model: nothing scheduled, the card is there already.
    expect(
      scheduledNamed("threadSummaries:summarizeAndPostUpdate")
    ).toHaveLength(0);
    const updates = rows("threadActivities").filter(
      (row) => row.type === "update"
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]?.summary).toBe(
      "`formatAmount` now guards the currency. Tests pass."
    );
    expect(
      ((updates[0]?.facts ?? []) as { label: string }[]).map(
        (fact) => fact.label
      )
    ).toEqual(["Root cause", "Branch", "Files changed", "Diff"]);
    expect(
      rows("threadAgents").find((row) => row.key === "fixer")
    ).toMatchObject({
      status: "done",
    });
    const wake = rows("orchestratorEvents").at(-1);
    expect(wake?.kind).toBe("worker-finished");
    expect(String(wake?.text)).toStartWith(
      "@fixer finished (done): `formatAmount` now guards the currency. Tests pass."
    );
    expect(String(wake?.text)).toContain("Root cause: missing currency check");
    expect(String(wake?.text)).toContain(
      "No test for EUR (low, src/money.ts:12)"
    );
    expect(wake?.payload).toMatchObject({ status: "done" });
    // Consumed: the next turn without a report falls back to the summarizer.
    expect(rows("workerReports")).toHaveLength(0);
    await runEvent(sessionId, {
      event: "turn-finished",
      result: { text: "Second turn note.", pushed: false },
    });
    expect(
      scheduledNamed("threadSummaries:summarizeAndPostUpdate")
    ).toHaveLength(1);
    await postUpdates();
    expect(
      rows("threadActivities").filter((row) => row.type === "update")
    ).toHaveLength(2);
  });

  test("a worker stopped after it reported counts as completed; before, as stopped", async () => {
    const session = (id: string) =>
      rows("sessions").find((row) => row._id === id) as Row & {
        endReason?: "completed" | "failed" | "stopped";
        reportedAt?: number;
        state: "finished";
      };
    const { threadId, sessionId } = await withWorker();
    await run(workerReports.recordReport, {
      actor: workerActor(threadId, sessionId),
      status: "done",
      summary: "Listed the dependencies.",
      facts: [],
      findings: [],
    });
    await runEvent(sessionId, {
      event: "turn-finished",
      result: { text: "Done.", pushed: false },
    });
    const { reportedAt } = session(sessionId);
    expect(typeof reportedAt).toBe("number");
    // The orchestrator then stops it: the stop keeps its time, not the outcome.
    await run(threadOps.stopWorker, { threadId, agentKey: "fixer" });
    expect(session(sessionId)).toMatchObject({
      state: "finished",
      endReason: "stopped",
      reportedAt,
    });
    expect(sessionEndOutcome(session(sessionId))).toBe("completed");

    // The summarizer path (no report_result) records it too.
    const summarized = await withWorker();
    await runEvent(summarized.sessionId, {
      event: "turn-finished",
      result: { text: "Fixed it.", pushed: false },
    });
    expect(session(summarized.sessionId).reportedAt).toBeUndefined();
    await postUpdates();
    expect(typeof session(summarized.sessionId).reportedAt).toBe("number");

    // Stopped mid-turn, before any result: stopped.
    const cut = await withWorker();
    await run(threadOps.stopWorker, {
      threadId: cut.threadId,
      agentKey: "fixer",
    });
    expect(session(cut.sessionId)).toMatchObject({ endReason: "stopped" });
    expect(sessionEndOutcome(session(cut.sessionId))).toBe("stopped");
  });

  test("blocked and needs_input leave the worker waiting on someone", async () => {
    const { threadId, sessionId } = await withWorker();
    await run(workerReports.recordReport, {
      actor: workerActor(threadId, sessionId),
      status: "blocked",
      summary: "Can't reproduce: the staging DB is down.",
      facts: [],
      findings: [],
    });
    await runEvent(sessionId, {
      event: "turn-finished",
      result: { text: "", pushed: false },
    });
    expect(
      rows("threadAgents").find((row) => row.key === "fixer")
    ).toMatchObject({
      status: "needs-you",
    });
    expect(String(rows("orchestratorEvents").at(-1)?.text)).toStartWith(
      "@fixer finished (blocked):"
    );
  });

  test("ask_orchestrator wakes the owner; post_progress sets the live line", async () => {
    const { threadId, sessionId } = await withWorker();
    const actor = workerActor(threadId, sessionId);
    await run(workerReports.postProgress, { actor, text: "Running the suite" });
    // The tool call itself doesn't overwrite the line.
    await runEvent(sessionId, {
      event: "items",
      items: [
        {
          type: "tool-call",
          tool: "mcp__handoff__post_progress",
          command: "{}",
        },
      ],
    });
    expect(
      rows("threadAgents").find((row) => row.key === "fixer")
    ).toMatchObject({
      status: "working",
      activity: "Running the suite",
    });
    const sent = await run(workerReports.askOrchestrator, {
      actor,
      question: "Should EUR round half-even?",
    });
    expect(sent).toBe(workerReports.QUESTION_SENT);
    expect(
      rows("threadAgents").find((row) => row.key === "fixer")
    ).toMatchObject({
      status: "working",
      activity: "Waiting on @handoff",
    });
    const wake = rows("orchestratorEvents").at(-1);
    expect(wake?.kind).toBe("worker-question");
    expect(String(wake?.text)).toContain("Should EUR round half-even?");
    expect(String(wake?.text)).toContain("request_human");
    // The question reaches only the orchestrator: no card, inbox item or flag.
    expect(rows("inboxItems")).toHaveLength(0);
    expect(
      rows("threadActivities").some((row) =>
        String(row.body ?? "").includes("Should EUR round half-even?")
      )
    ).toBe(false);
    expect(rows("threads").find((row) => row._id === threadId)?.attention).toBe(
      "none"
    );
  });

  test("worker tools only work for the caller's own live session", async () => {
    const { threadId, sessionId } = await withWorker();
    const other = await withWorker();
    const report = {
      status: "done",
      summary: "x",
      facts: [],
      findings: [],
    };
    expect(
      await errorText(
        run(workerReports.recordReport, {
          actor: { ...workerActor(other.threadId, sessionId) },
          ...report,
        })
      )
    ).toBe("This session doesn't exist.");
    expect(
      await errorText(
        run(workerReports.recordReport, {
          actor: {
            kind: "user",
            organizationId: ORG,
            userId: USER,
          },
          ...report,
        })
      )
    ).toBe("Only a worker session can do that.");
    await run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: USER,
      sessionId,
      event: "failed",
      error: "boom",
    });
    expect(
      await errorText(
        run(workerReports.recordReport, {
          actor: workerActor(threadId, sessionId),
          ...report,
        })
      )
    ).toBe("This session has ended.");
  });
});

describe("worker session tokens", () => {
  const TOKEN_A = "hnds_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const TOKEN_B = "hnds_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  const authenticate = async (token: string) =>
    await run<{ ok: boolean; kind?: string; sessionId?: string }>(
      apiTokens.authenticate,
      { hash: await hashToken(token), ipKey: "ip:test" }
    );

  test("each turn's token replaces the last, and the session's end revokes it", async () => {
    const { sessionId } = await withWorker();
    const store = async (token: string) =>
      await run(apiTokens.storeSessionToken, {
        sessionId,
        hash: await hashToken(token),
        prefix: token.slice(0, 9),
      });
    expect(await store(TOKEN_A)).toBe(true);
    expect(await authenticate(TOKEN_A)).toMatchObject({
      ok: true,
      kind: "session",
      sessionId,
    });
    expect(rows("apiTokens")[0]).toMatchObject({
      kind: "session",
      scopes: ["worker"],
    });
    expect(JSON.stringify(rows("apiTokens"))).not.toContain(TOKEN_A);
    await store(TOKEN_B);
    expect(await authenticate(TOKEN_A)).toMatchObject({ ok: false });
    expect(await authenticate(TOKEN_B)).toMatchObject({ ok: true });
    await run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: USER,
      sessionId,
      event: "failed",
      error: "boom",
    });
    expect(rows("apiTokens")).toHaveLength(0);
    expect(await authenticate(TOKEN_B)).toMatchObject({
      ok: false,
      reason: "unauthorized",
    });
    expect(await store(TOKEN_A)).toBe(false);
  });
});

const PICK_ERROR = /lead or a specialist that takes hand-offs/u;
const MODEL_ERROR = /Unknown orchestrator model/u;
const EFFORT_ERROR = /doesn't take an effort/u;

describe("threads.create hand-off picks (orchestrator, model, effort)", () => {
  const SPECIALIST_MODEL = "z-ai/glm-5.3-flash";
  const CLAUDE = "anthropic/claude-sonnet-5.5";

  type TurnSetupView = {
    modelId: string;
    reasoningEffort?: string;
    specialistKey?: string;
  } | null;

  /** Seeds the lead, the specialists and their roles; returns them by slug. */
  const seedTeam = async () => {
    await seedFullTeam(ctx as never, ORG);
    await createThread();
    scheduled = [];
    return (slug: string) => {
      const row = rows("orchestrators").find((item) => item.slug === slug);
      if (!row) {
        throw new Error(`no orchestrator ${slug}`);
      }
      return row;
    };
  };

  const createWith = async (pick: Record<string, unknown>) =>
    await run<{ key: string; threadId: string }>(threads.create, {
      title: "Audit the login flow",
      brief: "Check the session cookies.",
      ...pick,
    });

  const agentsOf = (threadId: string) =>
    rows("threadAgents").filter((row) => row.threadId === threadId);

  const setupFor = async (threadId: string, agentKey?: string) =>
    await run<TurnSetupView>(orchestratorContext.load, {
      threadId,
      now: Date.now(),
      agentKey,
    });

  test("without picks the lead wakes on its configured model", async () => {
    const bySlug = await seedTeam();
    const { threadId } = await createWith({});
    const [lead] = agentsOf(threadId);
    expect(lead).toMatchObject({ key: "handoff", kind: "orchestrator" });
    expect(lead?.modelPinned).toBeUndefined();
    expect(scheduledNamed("orchestratorRuntime:turn")).toHaveLength(1);
    const setup = await setupFor(threadId);
    expect(setup?.modelId).toBe(bySlug("handoff").modelId as string);
    expect(setup?.reasoningEffort).toBeUndefined();
  });

  test("the lead runs on the picked model for this thread only", async () => {
    const bySlug = await seedTeam();
    const lead = bySlug("handoff");
    const { threadId } = await createWith({
      orchestratorId: lead._id,
      modelId: CLAUDE,
    });
    expect((await setupFor(threadId))?.modelId).toBe(CLAUDE);
    // The workspace orchestrator keeps its own model.
    expect(bySlug("handoff").modelId).not.toBe(CLAUDE);
  });

  test("a specialist gets the thread as a hand-off; the lead stays idle", async () => {
    const bySlug = await seedTeam();
    const qa = bySlug("qa");
    const { threadId } = await createWith({
      orchestratorId: qa._id,
      modelId: SPECIALIST_MODEL,
      effort: "high",
    });
    const agents = agentsOf(threadId);
    expect(agents.map((agent) => agent.key)).toEqual(["handoff", "qa"]);
    expect(agents[1]).toMatchObject({
      orchestratorId: qa._id,
      modelId: SPECIALIST_MODEL,
      modelPinned: true,
      reasoningEffort: "high",
      delegatedByKey: `user:${USER}`,
    });
    expect(agents[0]?.status).not.toBe("working");
    const handoff = rows("threadActivities").find(
      (row) => row.threadId === threadId && row.type === "handoff"
    );
    expect(handoff).toMatchObject({ fromId: `user:${USER}`, toId: "qa" });
    // Only the specialist's turn is scheduled.
    const turns = scheduledNamed("orchestratorRuntime:turn");
    expect(turns).toHaveLength(1);
    expect(turns[0]?.args.agentKey).toBe("qa");
    expect(thread(threadId).orchestrator.running).toBe(false);
    const setup = await setupFor(threadId, "qa");
    expect(setup).toMatchObject({
      modelId: SPECIALIST_MODEL,
      reasoningEffort: "high",
      specialistKey: "qa",
    });
    // The lead's own turns still follow its configured model.
    expect((await setupFor(threadId))?.modelId).toBe(
      bySlug("handoff").modelId as string
    );
  });

  test("rejects archived, foreign and closed orchestrators", async () => {
    const bySlug = await seedTeam();
    const qa = bySlug("qa");
    await db.patch("orchestrators", qa._id, { archivedAt: Date.now() });
    expect(await errorText(createWith({ orchestratorId: qa._id }))).toMatch(
      PICK_ERROR
    );
    const release = bySlug("release");
    await db.patch("orchestrators", release._id, { acceptsHandoffs: false });
    expect(
      await errorText(createWith({ orchestratorId: release._id }))
    ).toMatch(PICK_ERROR);
    const { _id: _ignored, ...security } = bySlug("security");
    const foreignId = await db.insert("orchestrators", {
      ...security,
      organizationId: "org_other",
    });
    expect(await errorText(createWith({ orchestratorId: foreignId }))).toMatch(
      PICK_ERROR
    );
    expect(rows("threads")).toHaveLength(1);
  });

  test("rejects unknown models and an effort the model can't take", async () => {
    await seedTeam();
    expect(await errorText(createWith({ modelId: "gpt-9" }))).toMatch(
      MODEL_ERROR
    );
    expect(
      await errorText(createWith({ modelId: CLAUDE, effort: "high" }))
    ).toMatch(EFFORT_ERROR);
    expect(rows("threads")).toHaveLength(1);
  });
});

describe("thread references (threads.refs)", () => {
  const insertThread = async (organizationId: string, number: number) =>
    await db.insert("threads", {
      organizationId,
      number,
      title: `Thread ${number}`,
      status: "progress",
      attention: number === 2 ? "needs-you" : "none",
      source: { kind: "manual", label: "Manual" },
      leadOrchestratorId: "orchestrators:lead",
      costUsd: 0,
      orchestrator: { running: false, pendingWakes: 0 },
      createdAt: number,
      updatedAt: number,
    });

  test("resolves known keys in order, drops unknown, malformed and other-workspace keys", async () => {
    await insertThread(ORG, 1);
    await insertThread(ORG, 2);
    await insertThread("org_other", 50);
    const refs = await run<unknown[]>(threads.refs, {
      keys: ["HND-2", "nope", "hnd-1", "HND-1", "HND-99", "HND-50", "HND-x"],
    });
    expect(refs).toEqual([
      {
        key: "HND-2",
        title: "Thread 2",
        status: "progress",
        attention: "needs-you",
      },
      {
        key: "HND-1",
        title: "Thread 1",
        status: "progress",
        attention: "none",
      },
    ]);
  });

  test("resolves at most 40 keys", async () => {
    const keys: string[] = [];
    for (let number = 1; number <= 45; number += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: rows in order
      await insertThread(ORG, number);
      keys.push(`HND-${number}`);
    }
    const refs = await run<{ key: string }[]>(threads.refs, { keys });
    expect(refs).toHaveLength(40);
    expect(refs.at(-1)?.key).toBe("HND-40");
  });
});
