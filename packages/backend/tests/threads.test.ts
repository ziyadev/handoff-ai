import { beforeEach, describe, expect, mock, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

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

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const sessions = await import("../convex/sessions");
const threadDispatch = await import("../convex/threadDispatch");
const threadSummaries = await import("../convex/threadSummaries");
const workerReports = await import("../convex/workerReports");
const apiTokens = await import("../convex/apiTokens");
const { hashToken } = await import("../convex/apiTokenModel");
const { parseMentions, checkOrchestratorMessage, clampSummary, memberHandles } =
  await import("../convex/threadModel");
const { parseRunEvent } = await import("../convex/runProtocol");
const { parseCiEvent } = await import("../convex/threadCi");
const { parseLinkUrl } = await import("../convex/threadLinkParse");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  orchestratorWake,
  orchestratorRuntime,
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
  rows("threads").find((row) => row._id === id) as Row & {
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
    const pending = await run<{ _id: string }[]>(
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
    await db.patch("threads", threadId, {
      orchestrator: { ...current.orchestrator, turnStartedAt: 0 },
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
    const pending = await run<{ _id: string }[]>(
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
    const delegate = () =>
      run<{ agentKey: string; sessionId: string }>(threadOps.delegate, {
        threadId,
        roleSlug: "fixer",
        summary: "Fix the checkout bug",
        task: "Fix the checkout bug and add a test.",
        repositoryId,
      });
    return { threadId, roleId: fixer._id, delegate };
  };

  const agent = (key: string) =>
    rows("threadAgents").find((row) => row.key === key);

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
      "Claude Code rejected the connected login; reconnect it in Harnesses"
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
      name: "Fixer",
    });
    const switched = rows("threadActivities").find(
      (row) =>
        row.type === "event" &&
        String(row.text).startsWith("switched from Cursor")
    );
    expect(switched).toMatchObject({
      actorId: "fixer",
      kind: "status",
      text: "switched from Cursor (Harness default) to Claude Code (Claude Sonnet 5.5)",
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
    expect(agent("fixer-2")).toMatchObject({ name: "Fixer 2" });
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
      text: "switched from Claude Sonnet 5.5 to Claude Haiku 5.5 on Claude Code",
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
    await run(sessions.takeOver, { sessionId: first.sessionId });
    await run(sessions.sendAsDriver, {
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
});

describe("approval requests", () => {
  test("the same pending ask isn't posted twice", async () => {
    const { threadId } = await createThread();
    const ask = (role: string) =>
      run(threadOps.requestApproval, {
        threadId,
        question: `Switch ${role}?`,
        detail: "",
        purpose: { kind: "update_role", role },
      });
    await ask("fixer");
    expect(await errorText(ask("fixer"))).toContain("still pending");
    await ask("investigator");
    expect(
      rows("threadActivities").filter((row) => row.type === "approval")
    ).toHaveLength(2);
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
      status: "needs-you",
      activity: "Waiting on @handoff",
    });
    const wake = rows("orchestratorEvents").at(-1);
    expect(wake?.kind).toBe("worker-question");
    expect(String(wake?.text)).toContain("Should EUR round half-even?");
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

  /** Seeds the default team (the first create does) and returns it by slug. */
  const seedTeam = async () => {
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
