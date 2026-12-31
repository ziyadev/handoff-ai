import { beforeEach, describe, expect, mock, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Run callbacks applied once (sessions.applyRunEventTo dedupes by `seq`),
// pushes that failed (sessions.finishTurn), follow-ups that never reached the
// worker (threadRuns.noteDeliveryFailure) and failed runs whose start was
// never confirmed (still stopped). Handlers run against an in-memory db;
// scheduled functions are queued and run by hand; the runtime Worker and
// GitHub are faked.

const ORG = "org_1";
/** Bodies of `/run/start` requests (the browser tests read them). */
const starts: Record<string, unknown>[] = [];
const DANA = "user_dana";
const WORKSPACE = "workspace";

const MEMBER_ROWS = [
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

const active = () => ({
  userId: DANA,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"], member: ["manage"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const realGithub = await import("../convex/github");
mock.module("../convex/github", () => ({
  ...realGithub,
  requireGithubAppConfig: () => ({ appId: "1", privateKey: "k" }),
  installationToken: () => Promise.resolve("ghs_test"),
}));

const realWorker = await import("../convex/harnessWorker");
mock.module("../convex/harnessWorker", () => ({
  ...realWorker,
  workerConfigured: () => true,
  requirePlanModeSupport: () => Promise.resolve(),
  startRunRequest: (
    _identity: unknown,
    body: { sessionId: string } & Record<string, unknown>
  ) => {
    starts.push(body);
    return Promise.resolve({ runnerName: `session:${body.sessionId}` });
  },
}));

const realWorkerMcp = await import("../convex/workerMcp");
mock.module("../convex/workerMcp", () => ({
  ...realWorkerMcp,
  workerMcpForSession: () => Promise.resolve({ servers: [], names: [] }),
}));

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const threadRuns = await import("../convex/threadRuns");
const sessions = await import("../convex/sessions");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const threadSummaries = await import("../convex/threadSummaries");
const sessionWatchdog = await import("../convex/sessionWatchdog");
const workerReports = await import("../convex/workerReports");
const harnesses = await import("../convex/harnesses");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  threadRuns,
  sessions,
  orchestratorWake,
  orchestratorRuntime,
  threadSummaries,
  workerReports,
  harnesses,
};

type Row = Record<string, unknown> & { _id: string };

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
    return Promise.resolve(MEMBER_ROWS);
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
const sessionRow = (id: string) => {
  const row = rows("sessions").find((session) => session._id === id);
  if (!row) {
    throw new Error(`missing session ${id}`);
  }
  return row;
};
const wakes = (kind: string) =>
  rows("orchestratorEvents").filter((event) => event.kind === kind);
const statusEvents = (prefix: string) =>
  rows("threadActivities").filter(
    (row) =>
      row.type === "event" &&
      row.kind === "status" &&
      String(row.text).startsWith(prefix)
  );
const updateCards = () =>
  rows("threadActivities").filter((row) => row.type === "update");

/** Runs (and drops) every queued summary job: the update cards get posted. */
const postCards = async () => {
  const jobs = scheduledNamed("threadSummaries:summarizeAndPostUpdate");
  scheduled = scheduled.filter((job) => !jobs.includes(job));
  await Promise.all(
    jobs.map((job) =>
      handlerOf("threadSummaries:summarizeAndPostUpdate")(ctx, job.args)
    )
  );
};

/** Dana's thread with a running fixer session on the workspace connection. */
const runningWorker = async (rolePatch: Record<string, unknown> = {}) => {
  await db.insert("harnessConnections", {
    organizationId: ORG,
    userId: WORKSPACE,
    scope: "workspace",
    credentialKind: "full",
    addedByUserId: DANA,
    harnessId: "claude-code",
    status: "connected",
    connectedAt: 1,
    lastCheckedAt: 1,
    health: "ok",
  });
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });
  const installationId = await db.insert("githubInstallations", {
    installationId: 4242,
  });
  const repositoryId = await db.insert("repositories", {
    organizationId: ORG,
    installationId,
    githubRepoId: 2,
    owner: "acme",
    name: "shop",
    fullName: "acme/shop",
    defaultBranch: "main",
    private: true,
    htmlUrl: "https://github.com/acme/shop",
    cloneUrl: "https://github.com/acme/shop.git",
    addedBy: DANA,
    addedAt: 1,
    updatedAt: 1,
    sandboxSize: "small",
  });
  const fixer = rows("agentRoles").find((row) => row.slug === "fixer");
  if (!fixer) {
    throw new Error("the seeded team has no fixer role");
  }
  db.patch("agentRoles", fixer._id, {
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
    ...rolePatch,
  });
  const { sessionId, agentKey } = await run<{
    agentKey: string;
    sessionId: string;
  }>(threadOps.delegate, {
    threadId,
    roleSlug: "fixer",
    summary: "Fix the checkout bug.",
    task: "Fix the checkout bug.",
    repositoryId,
  });
  await handlerOf("threadRuns:startSessionRun")(ctx, { sessionId });
  await callback(sessionId, { event: "started" });
  scheduled = [];
  return { threadId, sessionId, agentKey };
};

const callback = async (sessionId: string, body: Record<string, unknown>) =>
  await run<string>(sessions.applyRunEvent, {
    organizationId: ORG,
    userId: sessionRow(sessionId).runAsUserId,
    sessionId,
    ...body,
  });

const turnFinished = async (
  sessionId: string,
  extra: Record<string, unknown> = {},
  result: Record<string, unknown> = {}
) => {
  await sleep(2); // A turn's card is keyed by its end time.
  return await callback(sessionId, {
    event: "turn-finished",
    result: { text: "Fixed the checkout bug.", pushed: false, ...result },
    ...extra,
  });
};

beforeEach(() => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
});

describe("run callbacks are applied once (seq)", () => {
  test("the same turn-finished twice adds cost, a card and a wake once", async () => {
    const { sessionId } = await runningWorker();
    const event = { seq: 7 };
    const result = { costUsd: 0.25 };
    expect(await turnFinished(sessionId, event, result)).toBe("ok");
    expect(await turnFinished(sessionId, event, result)).toBe("ok");
    await postCards();
    expect(sessionRow(sessionId)).toMatchObject({ costUsd: 0.25 });
    expect(rows("sessionRunSeqs")).toMatchObject([{ sessionId, seq: 7 }]);
    expect(updateCards()).toHaveLength(1);
    expect(wakes("worker-finished")).toHaveLength(1);
  });

  test("a lower seq is ignored; an event without seq still applies", async () => {
    const { sessionId } = await runningWorker();
    await turnFinished(sessionId, { seq: 7 }, { costUsd: 0.25 });
    await turnFinished(sessionId, { seq: 5 }, { costUsd: 1 });
    expect(sessionRow(sessionId)).toMatchObject({ costUsd: 0.25 });
    expect(rows("sessionRunSeqs")).toMatchObject([{ sessionId, seq: 7 }]);
    await turnFinished(sessionId, {}, { costUsd: 1 });
    await postCards();
    expect(sessionRow(sessionId)).toMatchObject({ costUsd: 1.25 });
    expect(rows("sessionRunSeqs")).toMatchObject([{ sessionId, seq: 7 }]);
    expect(updateCards()).toHaveLength(2);
    expect(wakes("worker-finished")).toHaveLength(2);
  });
});

describe("streaming progress leaves the session row alone", () => {
  const items = (sessionId: string, seq: number, text: string) =>
    callback(sessionId, {
      event: "items",
      seq,
      items: [{ type: "message", text }],
    });

  test("flushes inside the window store items and seq, not the session", async () => {
    const { sessionId } = await runningWorker();
    const before = structuredClone(sessionRow(sessionId));
    await items(sessionId, 2, "Reading the code.");
    await items(sessionId, 3, "Running the tests.");
    expect(sessionRow(sessionId)).toEqual(before);
    expect(rows("sessionRunSeqs")).toMatchObject([{ sessionId, seq: 3 }]);
    const stored = rows("sessionItems").length;
    // A replayed flush is still dropped.
    await items(sessionId, 3, "Running the tests.");
    expect(rows("sessionItems")).toHaveLength(stored);
  });

  test("an older session's own lastRunSeq still guards against replays", async () => {
    const { sessionId } = await runningWorker();
    await db.patch("sessions", sessionId, { lastRunSeq: 6 });
    const stored = rows("sessionItems").length;
    await items(sessionId, 6, "Old news.");
    expect(rows("sessionItems")).toHaveLength(stored);
    await items(sessionId, 7, "New.");
    expect(rows("sessionItems")).toHaveLength(stored + 1);
  });

  test("the heartbeat moves once the window is over", async () => {
    const { sessionId } = await runningWorker();
    const old = Date.now() - sessions.PROGRESS_TOUCH_MS;
    await db.patch("sessions", sessionId, { updatedAt: old });
    await items(sessionId, 2, "Still here.");
    expect(sessionRow(sessionId).updatedAt as number).toBeGreaterThan(old);
  });

  test("a new state or CLI conversation is written at once", async () => {
    const { sessionId } = await runningWorker();
    await db.patch("sessions", sessionId, { state: "waiting" });
    await items(sessionId, 2, "Back at it.");
    expect(sessionRow(sessionId).state).toBe("running");
    await callback(sessionId, {
      event: "items",
      seq: 3,
      items: [],
      cliSessionId: "cli_2",
    });
    expect(sessionRow(sessionId).cliSessionId).toBe("cli_2");
  });

  test("the watchdog looks minutes later than the throttle", () => {
    expect(sessions.PROGRESS_TOUCH_MS * 10).toBeLessThan(
      Math.min(
        sessionWatchdog.STARTING_STALE_MS,
        sessionWatchdog.RUNNING_SILENT_MS
      )
    );
  });
});

describe("a push that failed is reported", () => {
  test("stored, shown, the lead told, CI not polled; a later push clears it", async () => {
    const { sessionId, agentKey } = await runningWorker();
    await db.patch("sessions", sessionId, {
      ci: { seq: 3, state: "polling", since: 1, attempt: 2 },
    });
    await turnFinished(
      sessionId,
      { error: "Push rejected: the remote has commits you don't." },
      {
        commitSha: "abc1234",
        pushState: "failed",
        pushErrorCode: "rejected",
      }
    );
    const session = sessionRow(sessionId);
    expect(session.pushError).toMatchObject({
      code: "rejected",
      message: "Push rejected: the remote has commits you don't.",
    });
    expect(session.ci).toMatchObject({ seq: 3, state: "timeout" });
    expect(scheduledNamed("threadCiPoll:poll")).toEqual([]);
    expect(statusEvents("couldn't push to")).toHaveLength(1);
    const [pushWake] = wakes("worker-push-failed");
    expect(wakes("worker-push-failed")).toHaveLength(1);
    expect(String(pushWake?.text)).toContain(
      `@${agentKey}'s commits from this turn are NOT on GitHub`
    );
    expect(String(pushWake?.text)).toContain(
      `git merge origin/${String(session.branch)}`
    );
    expect(pushWake?.payload).toMatchObject({ code: "rejected", agentKey });
    await postCards();
    expect(String(updateCards()[0]?.summary)).toStartWith("(not pushed) ");
    const agent = rows("threadAgents").find((row) => row.key === agentKey);
    expect(agent).toMatchObject({
      status: "error",
      activity: "Couldn't push its work",
    });

    await turnFinished(
      sessionId,
      {},
      { pushed: true, commitSha: "def5678", pushState: "pushed" }
    );
    expect(sessionRow(sessionId).pushError).toBeUndefined();
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(1);
    expect(sessionRow(sessionId).ci).toMatchObject({
      seq: 4,
      state: "polling",
    });
  });

  test("access problems go to a person; unknown codes retry once", async () => {
    const { sessionId } = await runningWorker();
    await turnFinished(
      sessionId,
      {},
      { pushState: "failed", pushErrorCode: "protected" }
    );
    await turnFinished(sessionId, { error: "git push exited 1" });
    const texts = wakes("worker-push-failed").map((row) => String(row.text));
    expect(texts[0]).toContain("The push failed. Do not tell anyone");
    expect(texts[0]).toContain("fix repository access: use request_human");
    expect(texts[1]).toContain("end a turn with no changes");
  });

  test("a read-only role's discarded changes are a note, not a push failure", async () => {
    const { sessionId } = await runningWorker();
    await turnFinished(
      sessionId,
      {},
      { pushed: false, pushState: "nothing", discardedChanges: true }
    );
    expect(
      statusEvents("uncommitted changes discarded (read-only role)")
    ).toHaveLength(1);
    expect(statusEvents("couldn't push to")).toEqual([]);
    expect(wakes("worker-push-failed")).toEqual([]);
    expect(sessionRow(sessionId).pushError).toBeUndefined();
  });

  test("a rewritten history that was pushed is noted without a wake", async () => {
    const { sessionId } = await runningWorker();
    await turnFinished(
      sessionId,
      {},
      { pushed: true, commitSha: "abc1234", historyRewritten: true }
    );
    expect(statusEvents("rewrote history")).toHaveLength(1);
    expect(wakes("worker-push-failed")).toEqual([]);
  });
});

describe("a follow-up that never reached the worker wakes its owner", () => {
  const lost = async (sessionId: string, reason?: string) => {
    await run(threadRuns.noteDeliveryFailure, {
      sessionId,
      error: "The harness runtime failed (HTTP 503).",
      ...(reason ? { reason } : {}),
    });
    return wakes("worker-failed").map((row) => String(row.text));
  };

  test("ended and unreachable get their own instructions", async () => {
    const { sessionId, agentKey } = await runningWorker();
    expect((await lost(sessionId, "ended")).at(-1)).toBe(
      `@${agentKey} did not get your message: its session has ended. Delegate to its role again to continue on the same branch.`
    );
    expect((await lost(sessionId, "unreachable")).at(-1)).toBe(
      `@${agentKey} may not have received your message: the harness runtime did not answer (The harness runtime failed (HTTP 503).). Its session is idle now. Send the message again with message_worker; if it fails twice, use request_human.`
    );
    expect(wakes("worker-failed").at(-1)?.payload).toEqual({
      sessionId,
      agentKey,
    });
    expect(sessionRow(sessionId).state).toBe("waiting");
  });

  test("a human-driven session wakes nobody", async () => {
    const { sessionId } = await runningWorker();
    await db.patch("sessions", sessionId, {
      driver: { kind: "human", userId: DANA },
    });
    expect(await lost(sessionId, "ended")).toEqual([]);
  });
});

describe("a failed run is always stopped", () => {
  test("claimed but never confirmed started: stopRun is still scheduled", async () => {
    const { sessionId } = await runningWorker();
    await db.patch("sessions", sessionId, { runnerName: undefined });
    await callback(sessionId, { event: "failed", error: "container died" });
    expect(sessionRow(sessionId).state).toBe("failed");
    expect(scheduledNamed("threadRuns:stopRun")).toEqual([
      { name: "threadRuns:stopRun", args: { sessionId } },
    ]);
  });
});

describe("a cut-off turn is continued", () => {
  test("sent on up to 3 times without waking the lead, then the lead decides", async () => {
    const { sessionId } = await runningWorker();
    for (const expected of [1, 2, 3]) {
      // biome-ignore lint/performance/noAwaitInLoops: turns are sequential.
      await turnFinished(sessionId, {}, { cutOff: "timeout" });
      expect(sessionRow(sessionId)).toMatchObject({
        continuations: expected,
        state: "running",
      });
    }
    expect(scheduledNamed("threadRuns:messageRun")).toHaveLength(3);
    await postCards();
    expect(wakes("worker-finished")).toEqual([]);
    await turnFinished(sessionId, {}, { cutOff: "timeout" });
    await postCards();
    expect(wakes("worker-timeout")).toHaveLength(1);
    expect(wakes("worker-finished")).toHaveLength(1);
    await turnFinished(sessionId);
    expect(sessionRow(sessionId).continuations).toBe(0);
  });
});

describe("files a turn presents (desktop)", () => {
  const clip = {
    path: "/home/dana/out/clip.mp4",
    name: "clip.mp4",
    kind: "video",
    size: 1000,
    mime: "video/mp4",
  };
  const messages = (sessionId: string) =>
    rows("sessionItems").filter(
      (row) => row.sessionId === sessionId && row.type === "message"
    );

  test("go on the final message and the update card", async () => {
    const { sessionId } = await runningWorker();
    await turnFinished(sessionId, {}, { attachments: [clip] });
    await postCards();
    expect(messages(sessionId).at(-1)).toMatchObject({
      text: "Fixed the checkout bug.",
      attachments: [clip],
    });
    expect(updateCards()).toMatchObject([{ attachments: [clip] }]);
  });

  test("an already streamed final message gets them, once", async () => {
    const { sessionId } = await runningWorker();
    await callback(sessionId, {
      event: "items",
      items: [{ type: "message", text: "Fixed the checkout bug." }],
    });
    await turnFinished(sessionId, {}, { attachments: [clip] });
    const stored = messages(sessionId);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ attachments: [clip] });
  });

  test("none: no field", async () => {
    const { sessionId } = await runningWorker();
    await turnFinished(sessionId);
    await postCards();
    expect(messages(sessionId).at(-1)?.attachments).toBeUndefined();
    expect(updateCards()[0]?.attachments).toBeUndefined();
  });
});

describe("the web browser (desktop app)", () => {
  const navigateCall = (url: string) => ({
    type: "tool-call",
    tool: "mcp__browser__browser_navigate",
    command: url,
  });
  /** Playwright MCP's answer: the page the tab is on. */
  const openedAnswer = (url: string) => ({
    type: "tool-result",
    output: `### Ran Playwright code\nawait page.goto('${url}');\n### Page\n- Page URL: ${url}\n- Page Title: Page`,
  });
  const navigate = (sessionId: string, seq: number, urls: string[]) =>
    callback(sessionId, {
      event: "items",
      seq,
      items: urls.flatMap((url) => [navigateCall(url), openedAnswer(url)]),
    });

  test("every agent gets it on the desktop app, guarded by its Ask first list", async () => {
    const before = process.env.HANDOFF_DESKTOP;
    process.env.HANDOFF_DESKTOP = "1";
    try {
      starts.length = 0;
      // An old row's "browser: false" switch is ignored: no per-agent switch.
      await runningWorker({ browser: false, askFirst: ["spending money"] });
      const started = starts.at(-1);
      expect(started?.browser).toBe(true);
      const prompt = String(started?.prompt);
      expect(prompt).toContain("Web browser:");
      // One short line, not a set of browser rules.
      const line = prompt
        .split("\n")
        .find((row) => row.startsWith("Web browser:"));
      expect(line?.length).toBeLessThan(220);
      // What it may do there is guarded by the Ask first rule.
      expect(prompt).toContain("Ask me first:");
      expect(prompt).toContain("spending money");
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_DESKTOP;
      } else {
        process.env.HANDOFF_DESKTOP = before;
      }
    }
  });

  test("a worker's prompt carries the workspace's Ask me first lines", async () => {
    starts.length = 0;
    await runningWorker();
    expect(String(starts.at(-1)?.prompt)).toContain(
      "Ask me first: before any of these, call request_approval and end your turn: spending money; deleting things; sending anything to people outside."
    );
  });

  test("off the desktop app, no browser", async () => {
    starts.length = 0;
    await runningWorker();
    expect(starts.at(-1)?.browser).toBeUndefined();
    expect(String(starts.at(-1)?.prompt)).not.toContain("Web browser:");
  });

  test("the thread gets one line per site the session opens", async () => {
    const { sessionId } = await runningWorker();
    await navigate(sessionId, 2, [
      "https://www.instagram.com/handoffshop/",
      "https://instagram.com/explore",
    ]);
    await navigate(sessionId, 3, [
      "https://competitor.example/pricing",
      "https://www.instagram.com/p/123",
    ]);
    const lines = statusEvents("used the browser").map((row) => row.text);
    expect(lines).toEqual([
      "used the browser · opened instagram.com",
      "used the browser · opened competitor.example",
    ]);
    expect(sessionRow(sessionId).browserSites).toEqual([
      "instagram.com",
      "competitor.example",
    ]);
  });

  test("a refused call opens nothing; an answer in a later callback counts", async () => {
    const { sessionId } = await runningWorker();
    await callback(sessionId, {
      event: "items",
      seq: 2,
      items: [
        navigateCall("https://shop.example/"),
        {
          type: "tool-result",
          exitCode: 1,
          output: "The Browser isn't connected, so nothing was opened.",
        },
        navigateCall("https://menu.example/"),
      ],
    });
    expect(statusEvents("used the browser")).toHaveLength(0);
    expect(sessionRow(sessionId).browserNavigating).toBe(true);
    await callback(sessionId, {
      event: "items",
      seq: 3,
      items: [openedAnswer("https://menu.example/spring")],
    });
    expect(statusEvents("used the browser").map((row) => row.text)).toEqual([
      "used the browser · opened menu.example",
    ]);
    expect(sessionRow(sessionId).browserNavigating).toBeUndefined();
  });

  test("a sign-in request is one card that ends with the request, and the agent waits on you", async () => {
    const { sessionId } = await runningWorker();
    const signin = {
      id: "req-1",
      site: "instagram.com",
      reason: "to read this week's messages",
    };
    await callback(sessionId, {
      event: "items",
      seq: 2,
      items: [],
      signin: { ...signin, state: "waiting" },
    });
    const cards = () =>
      rows("threadActivities").filter(
        (row) => row.type === "event" && row.kind === "browser-signin"
      );
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({
      text: "needs you to sign in to instagram.com",
      signin: { ...signin, state: "waiting", sessionId },
    });
    const agentOf = () =>
      rows("threadAgents").find(
        (row) => row.key === sessionRow(sessionId).agentKey
      );
    expect(agentOf()).toMatchObject({
      status: "needs-you",
      activity: "Waiting for you to sign in to instagram.com",
    });
    // The same request again (a retried delivery): still one card.
    await callback(sessionId, {
      event: "items",
      seq: 3,
      items: [],
      signin: { ...signin, state: "waiting" },
    });
    expect(cards()).toHaveLength(1);
    await callback(sessionId, {
      event: "items",
      seq: 4,
      items: [],
      signin: { ...signin, state: "signed-in", detected: true },
    });
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.signin).toMatchObject({
      state: "signed-in",
      detected: true,
    });
    expect(agentOf()).toMatchObject({
      status: "working",
      activity: "Signed in to instagram.com",
    });
  });
});
