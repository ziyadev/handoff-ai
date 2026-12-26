import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { Id } from "../convex/_generated/dataModel";
import type { ActionCtx } from "../convex/_generated/server";
import type { TurnSetup } from "../convex/orchestratorContext";
import type { ContextRole, TurnContext } from "../convex/orchestratorPrompt";
import { FakeDb } from "./fake-db";

// The orchestrator's team roster (orchestratorPrompt.buildRoster, loaded by
// orchestratorContext.load every turn) and the narration that keeps a
// thread from going quiet: action notes with what the turn waits for, and
// the CI-running line on an open PR. Same in-memory harness as
// specialists.test.ts.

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
const orchestratorContext = await import("../convex/orchestratorContext");
const threadCi = await import("../convex/threadCi");
const threadCiPoll = await import("../convex/threadCiPoll");
const {
  APPROVAL_GATES_NOTE,
  buildInstructions,
  buildRoster,
  turnStateMessage,
} = await import("../convex/orchestratorPrompt");
const { actionNote, waitingLine } = await import("../convex/orchestratorAgent");
const { newTurnState, runTool } = await import("../convex/orchestratorTools");
const { seedFullTeam } = await import("./fixtures/full-team");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;

const callRef = (_ref: unknown, args: unknown) => {
  const config = (args as { config?: { rate?: unknown } } | undefined)?.config;
  if (config?.rate !== undefined) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  const keys = Object.keys((args ?? {}) as object);
  if (keys.length === 1 && keys[0] === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  throw new Error(`Unexpected call ${getFunctionName(_ref as never)}`);
};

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
  };
  await seedFullTeam(ctx as never, ORG);
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;
const rows = (table: string) => db.rows(table) as Row[];
const orchestratorId = (slug: string) =>
  rows("orchestrators").find((row) => row.slug === slug)?._id as string;

const LONG_PURPOSE = `Checks every change for accessibility regressions ${"and more ".repeat(60)}END_OF_PURPOSE`;

/** A role row like the seeded ones, owned by `owner`. */
const insertRole = async (
  slug: string,
  owner: string,
  fields: Record<string, unknown> = {}
) =>
  await db.insert("agentRoles", {
    organizationId: ORG,
    createdBy: USER,
    updatedBy: USER,
    createdAt: 1,
    updatedAt: 1,
    slug,
    orchestratorId: orchestratorId(owner),
    name: slug,
    purpose: `Does ${slug} work.`,
    instructions: "",
    harnessId: "claude-code",
    modelId: "default",
    integrationIds: [],
    permission: "read-only",
    approvals: [],
    budgetPerSessionUsd: 0,
    ...fields,
  });

const insertRepository = async (allowedRoleIds?: string[]) =>
  await db.insert("repositories", {
    organizationId: ORG,
    installationId: "githubInstallations:1",
    githubRepoId: 1,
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
    ...(allowedRoleIds ? { allowedRoleIds } : {}),
  });

/** A thread on the seeded default team, with acme/shop as its repository. */
const seededThread = async (allowedRoleSlugs?: string[]) => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });
  const roleId = (slug: string) =>
    rows("agentRoles").find((row) => row.slug === slug)?._id as string;
  const repoId = await insertRepository(allowedRoleSlugs?.map(roleId));
  await db.patch("threads", threadId, {
    repositoryId: repoId,
    repoFullName: "acme/shop",
  });
  return threadId;
};

const setupOf = async (threadId: string) => {
  const setup = await run<TurnSetup | null>(orchestratorContext.load, {
    threadId,
    now: Date.now(),
  });
  if (!setup) {
    throw new Error("no turn setup");
  }
  return setup;
};

describe("team roster", () => {
  test("the lead sees the seeded team, custom roles and the specialists with their roles", async () => {
    const threadId = await seededThread();
    await insertRole("a11y-auditor", "handoff", {
      name: "Accessibility auditor",
      purpose: LONG_PURPOSE,
      instructions: "Run axe on every changed page.",
    });
    await insertRole("old-role", "handoff", { archivedAt: 5 });
    const { context } = await setupOf(threadId);
    const roster = buildRoster(context);
    const slugs = context.roles.map((role) => role.slug);
    expect(slugs).toEqual(
      expect.arrayContaining([
        "investigator",
        "fixer",
        "reviewer",
        "test-writer",
        "a11y-auditor",
      ])
    );
    expect(slugs).not.toContain("old-role");
    // Specialists' roles ride on their orchestrator's line, not the lead's list.
    expect(slugs).not.toContain("vuln-scanner");
    expect(roster).toContain(
      "- reviewer (Reviewer) [read-only; claude-code/claude-opus-5-5]: Reviews agent and human PRs for correctness, risk and missing tests."
    );
    expect(roster).toContain('Works by: "Run axe on every changed page."');
    expect(roster).toContain(
      "- handoff (Handoff; you, the lead). Scope: Triage"
    );
    expect(roster).toContain(
      "- security (Security; specialist, hand_off): Audits risky changes"
    );
    expect(roster).toContain(
      "Its roles: vuln-scanner (read-only), secret-scanner (read-only)."
    );
    expect(roster).toContain("Scope: Vulnerabilities, CVEs, Secrets");
    // Long descriptions are clipped.
    expect(roster).not.toContain("END_OF_PURPOSE");
    const a11y = roster
      .split("\n")
      .find((line) => line.startsWith("- a11y-auditor"));
    expect(a11y?.length).toBeLessThan(420);
    expect(a11y).toContain("…");
    // It is part of the system prompt every turn.
    expect(buildInstructions(context)).toContain(roster);
  });

  test("a role owned by an orchestrator the lead can't hand off to is the lead's to use", async () => {
    const threadId = await seededThread();
    await db.patch("orchestrators", orchestratorId("qa"), {
      acceptsHandoffs: false,
    });
    const { context } = await setupOf(threadId);
    const slugs = context.roles.map((role) => role.slug);
    expect(slugs).toContain("smoke-tester");
    expect(context.specialists.map((item) => item.slug)).not.toContain("qa");
  });

  test("a paused specialist is marked so the lead doesn't hand off to it", async () => {
    const threadId = await seededThread();
    await db.patch("orchestrators", orchestratorId("release"), {
      status: "paused",
    });
    const roster = buildRoster((await setupOf(threadId)).context);
    expect(roster).toContain(
      "- release (Release; specialist, hand_off, paused: takes no hand-offs now)"
    );
  });

  test("the turn state names the roles the thread's repository allows", async () => {
    const threadId = await seededThread(["investigator", "fixer"]);
    const { context } = await setupOf(threadId);
    const state = turnStateMessage(context);
    expect(state).toContain(
      "Roles allowed on acme/shop: investigator, fixer. Delegating"
    );
    expect(state).toContain("reviewer");
    expect(state).toContain("is refused");
  });

  test("no repository line when every role may work there", async () => {
    const threadId = await seededThread();
    const state = turnStateMessage((await setupOf(threadId)).context);
    expect(state).not.toContain("Roles allowed on");
  });

  test("a specialist sees only its own roles and no orchestrator list", async () => {
    const context = {
      ...(await setupOf(await seededThread())).context,
      specialist: { budgetCapUsd: 5, leadKey: "handoff", spentUsd: 0 },
      roles: [],
    } satisfies TurnContext;
    const roster = buildRoster(context);
    expect(roster).toContain("Your roles (you can delegate only to these):");
    expect(roster).toContain("- none (report from what the thread");
    expect(roster).not.toContain("Orchestrators:");
  });

  test("caps the role list and lifts approval gates in Never ask mode", async () => {
    const { context } = await setupOf(await seededThread());
    const many: ContextRole[] = Array.from({ length: 30 }, (_, index) => ({
      slug: `role-${index}`,
      name: `Role ${index}`,
      purpose: "Does things.",
      harnessId: "claude-code",
      modelId: "default",
      permission: "edit-code",
      approvals: ["migrations"],
    }));
    const capped = buildRoster({ ...context, roles: many });
    expect(capped).toContain("- role-24 (Role 24)");
    expect(capped).not.toContain("- role-25 (Role 25)");
    expect(capped).toContain("+5 more roles not shown");
    expect(capped).toContain("approval gates migrations");
    const bypass = buildRoster({
      ...context,
      roles: many,
      thread: {
        ...context.thread,
        permission: { mode: "bypassPermissions", explicit: true },
      },
    });
    expect(bypass).not.toContain("approval gates");
    expect(capped).toContain(APPROVAL_GATES_NOTE);
    expect(bypass).not.toContain(APPROVAL_GATES_NOTE);
  });

  test("the desktop app drops the pull-request gate", async () => {
    const { context } = await setupOf(await seededThread());
    const roles: ContextRole[] = [
      {
        slug: "fixer",
        name: "Fixer",
        purpose: "Fixes things.",
        harnessId: "claude-code",
        modelId: "default",
        permission: "edit-code",
        approvals: ["pr-ready"],
      },
    ];
    const before = process.env.HANDOFF_DESKTOP;
    try {
      process.env.HANDOFF_DESKTOP = "1";
      const desktop = buildRoster({ ...context, roles });
      expect(desktop).not.toContain("approval gates");
      expect(desktop).not.toContain(APPROVAL_GATES_NOTE);
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_DESKTOP;
      } else {
        process.env.HANDOFF_DESKTOP = before;
      }
    }
    expect(buildRoster({ ...context, roles })).toContain(
      "approval gates pr-ready"
    );
  });
});

describe("narration", () => {
  test("the wait reason becomes a short 'Waiting for' line", () => {
    expect(waitingLine("@investigator to report")).toBe(
      "Waiting for @investigator to report."
    );
    expect(waitingLine("Waiting on CI for PR #84.")).toBe(
      "Waiting for CI for PR #84."
    );
    expect(waitingLine("for the approval")).toBe("Waiting for the approval.");
    expect(waitingLine("  ")).toBeNull();
    expect(waitingLine(undefined)).toBeNull();
  });

  test("an action note says what changed and what the turn waits for", () => {
    const turn = newTurnState();
    expect(actionNote(turn)).toBeNull();
    turn.actions.push("Opened PR #84 as a draft.");
    turn.waited = true;
    turn.waitReason = "CI on PR #84";
    expect(actionNote(turn)).toBe(
      "Opened PR #84 as a draft. Waiting for CI on PR #84."
    );
    turn.posted = 1;
    expect(actionNote(turn)).toBeNull();
  });

  test("a wait with nothing changed posts nothing", () => {
    const turn = newTurnState();
    turn.waited = true;
    turn.waitReason = "CI";
    expect(actionNote(turn)).toBeNull();
  });

  test("delegating to a worker whose last run failed is noted as a retry", async () => {
    const scope = {
      threadId: "threads:1" as Id<"threads">,
      turn: newTurnState(),
    };
    const fake = {
      runQuery: () =>
        Promise.resolve({
          policy: "allow",
          approved: false,
          approvalId: null,
          pendingApproval: false,
          repositoryId: null,
        }),
      runMutation: () =>
        Promise.resolve({
          agentKey: "fixer",
          branch: "handoff/hnd-1-fixer",
          followUp: false,
          retry: true,
          sessionId: "sessions:2",
          linkedTodos: [],
          unknownTodos: [],
          stillOpenTodos: [],
        }),
    } as unknown as ActionCtx;
    const result = await runTool("delegate", fake, scope, {
      role: "fixer",
      summary: "Retry the fix",
      task: "Apply the fix again.",
    });
    expect(result.ok).toBe(true);
    expect(scope.turn.actions).toEqual([
      "Retrying @fixer after its last run failed.",
    ]);
  });
});

describe("CI lines", () => {
  /** A thread with a worker session that has a PR (draft by default). */
  const sessionWithPr = async (
    prState = "draft",
    ci: Record<string, unknown> = {}
  ) => {
    const threadId = await seededThread();
    const thread = rows("threads").find((row) => row._id === threadId);
    const sessionId = await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "fixer",
      roleId: rows("agentRoles").find((row) => row.slug === "fixer")?._id,
      harnessId: "claude-code",
      modelId: "default",
      task: "Fix it.",
      repositoryId: thread?.repositoryId,
      branch: "handoff/hnd-1-fixer",
      prNumber: 84,
      state: "waiting",
      driver: { kind: "agent" },
      costUsd: 0,
      startedAt: 1,
      updatedAt: 1,
      ci: { seq: 1, state: "polling", since: 1, attempt: 0, ...ci },
    });
    await db.insert("threadActivities", {
      organizationId: ORG,
      threadId,
      at: 2,
      type: "pr",
      authorKey: "handoff",
      authorId: "handoff",
      number: 84,
      title: "Fix checkout",
      state: prState,
      files: 1,
      additions: 1,
      deletions: 0,
      checks: { done: 0, total: 0, state: "running" },
    });
    return { sessionId: sessionId as Id<"sessions">, threadId };
  };

  const statusLines = () =>
    rows("threadActivities")
      .filter((row) => row.type === "event" && row.kind === "status")
      .map((row) => row.text as string);
  const ciLines = () =>
    statusLines().filter((text) => text.startsWith("CI is running"));

  const running = { done: 1, total: 3, state: "running" as const };
  const runEvent = (headSha: string, runKey: string, status: string) => ({
    event: {
      kind: "run",
      repo: "acme/shop",
      branch: "handoff/hnd-1-fixer",
      // Check runs are per commit: their ids never repeat across pushes.
      runKey: `${headSha}-${runKey}`,
      headSha,
      name: runKey,
      status,
    },
  });

  test("the poll posts once per head commit while CI runs on an open PR", async () => {
    const { sessionId } = await sessionWithPr();
    const mctx = { db } as never;
    const head = { isHead: true };
    expect(
      await threadCi.announceCiRunning(mctx, sessionId, "abc", running, head)
    ).toBe(true);
    expect(
      await threadCi.announceCiRunning(
        mctx,
        sessionId,
        "abc",
        { ...running, done: 2 },
        head
      )
    ).toBe(false);
    expect(ciLines()).toEqual([
      "CI is running on PR #84 (3 checks); waiting for it to finish",
    ]);
    // A new push (new head commit) is a new state change.
    expect(
      await threadCi.announceCiRunning(mctx, sessionId, "def", running, head)
    ).toBe(true);
    // Back to an already announced commit: never again.
    expect(
      await threadCi.announceCiRunning(mctx, sessionId, "abc", running, head)
    ).toBe(false);
    expect(ciLines()).toHaveLength(2);
  });

  test("interleaved webhooks for an older push don't re-announce", async () => {
    // Second push: the session's head is now `new`.
    await sessionWithPr("draft", { headSha: "new" });
    const events = [
      runEvent("old", "lint", "running"),
      runEvent("new", "lint", "running"),
      runEvent("new", "test", "running"),
      runEvent("old", "test", "running"),
      runEvent("new", "lint", "running"),
      runEvent("old", "lint", "running"),
      runEvent("new", "build", "running"),
    ];
    for (const args of events) {
      // biome-ignore lint/performance/noAwaitInLoops: events apply in order.
      await run(threadCi.onGithubEvent, args);
    }
    expect(ciLines()).toEqual([
      "CI is running on PR #84 (1 check); waiting for it to finish",
    ]);
  });

  test("nothing for finished CI or a merged PR", async () => {
    const mctx = { db } as never;
    const merged = await sessionWithPr("merged");
    expect(
      await threadCi.announceCiRunning(mctx, merged.sessionId, "abc", running, {
        isHead: true,
      })
    ).toBe(false);
    const open = await sessionWithPr();
    expect(
      await threadCi.announceCiRunning(
        mctx,
        open.sessionId,
        "abc",
        { done: 3, total: 3, state: "passing" },
        { isHead: true }
      )
    ).toBe(false);
    expect(ciLines()).toHaveLength(0);
  });

  /** The chain's last poll, past the time limit, failing with `error`. */
  const timeOut = async (
    sessionId: Id<"sessions">,
    error: string,
    now = 1 + threadCiPoll.POLL_MAX_MS
  ) =>
    await threadCiPoll.applyPollResult(ctx as never, {
      checks: [],
      seq: 1,
      sessionId,
      now,
      error,
    });

  test("a poll that times out says so on an open PR", async () => {
    const end = 1 + threadCiPoll.SLOW_POLL_MAX_MS;
    const { sessionId } = await sessionWithPr("draft", {
      readAt: end - 60_000,
    });
    expect(await timeOut(sessionId, "GitHub 502", end)).toBe("timeout");
    expect(statusLines()).toEqual([
      "CI on PR #84 didn't finish within 6 hours; stopped watching it",
    ]);
  });

  test("when no poll could read the branch it says CI status was unreadable", async () => {
    const { sessionId } = await sessionWithPr();
    expect(await timeOut(sessionId, "GitHub 502")).toBe("timeout");
    expect(statusLines()).toEqual([
      "couldn't read CI status for PR #84; stopped watching it",
    ]);
  });

  test("a merged PR or a closed thread ends the poll without a line", async () => {
    const merged = await sessionWithPr("merged");
    expect(await timeOut(merged.sessionId, "GitHub 502")).toBe("complete");
    const cancelled = await sessionWithPr();
    await db.patch("threads", cancelled.threadId, { status: "cancelled" });
    expect(await timeOut(cancelled.sessionId, "GitHub 502")).toBe("complete");
    expect(statusLines()).toEqual([]);
  });
});

describe("Home chat grounding", () => {
  /** A Home chat on the seeded team (chats.ts makes them for real). */
  const openChat = async () => {
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "Chat",
      brief: "Hi!",
    });
    await db.patch("threads", threadId, { kind: "chat" });
    return threadId;
  };

  /** A specialist orchestrator made now (like a task's orchestrators_create). */
  const insertSpecialist = async (slug: string, name: string) => {
    const security = rows("orchestrators").find(
      (row) => row.slug === "security"
    );
    const { _id, _creationTime, ...fields } = security ?? {};
    return await db.insert("orchestrators", {
      ...fields,
      slug,
      name,
      charter: `${name}: makes cartoon explainer Shorts.`,
      scope: [],
    });
  };

  test("roles and orchestrators made after the chat started are marked new", async () => {
    const chatId = await openChat();
    await insertRole("video-editor", "handoff", { name: "Video editor" });
    await insertSpecialist("video-studio", "Video Studio");
    const { context } = await setupOf(chatId);
    const roster = buildRoster(context);
    expect(roster).toContain(
      "- video-editor (Video editor) [read-only; claude-code/default] [new: added after this chat started]:"
    );
    expect(roster).toContain(
      "- video-studio (Video Studio; specialist, hand_off) [new: added after this chat started]:"
    );
    // The seeded team was there before the chat: not marked.
    expect(roster).toContain(
      "- security (Security; specialist, hand_off): Audits risky changes"
    );
    expect(
      context.roles.filter((role) => role.newInChat).map((role) => role.slug)
    ).toEqual(["video-editor"]);
  });

  test("a task thread never marks its roster", async () => {
    const threadId = await seededThread();
    await insertRole("video-editor", "handoff");
    await insertSpecialist("video-studio", "Video Studio");
    const roster = buildRoster((await setupOf(threadId)).context);
    expect(roster).toContain("video-studio");
    expect(roster).not.toContain("[new:");
  });

  test("the chat's turn state lists the tasks it really started", async () => {
    const chatId = await openChat();
    const empty = turnStateMessage((await setupOf(chatId)).context);
    expect(empty).toContain(
      "Tasks started from this chat (newest first; the only tasks you started here):\n- none yet"
    );
    const first = await run<{ threadId: string }>(threads.create, {
      title: "Build a video team",
      brief: "Set up agents that make Shorts.",
    });
    const second = await run<{ threadId: string }>(threads.create, {
      title: "Research thumbnails",
      brief: "What works?",
    });
    await db.patch("threads", first.threadId, {
      parentChatId: chatId,
      status: "done",
    });
    await db.patch("threads", second.threadId, { parentChatId: chatId });
    const numberOf = (id: string) =>
      rows("threads").find((row) => row._id === id)?.number as number;
    const state = turnStateMessage((await setupOf(chatId)).context);
    const lines = state.split("\n").filter((line) => line.startsWith("- HND-"));
    expect(lines[0]).toStartWith(
      `- HND-${numberOf(second.threadId)} "Research thumbnails": `
    );
    expect(lines[1]).toBe(
      `- HND-${numberOf(first.threadId)} "Build a video team": Done (closed)`
    );
    // A task thread has no such block.
    const task = turnStateMessage((await setupOf(first.threadId)).context);
    expect(task).not.toContain("Tasks started from this chat");
  });

  test("the chat's system prompt carries the grounding rules and the roster", async () => {
    const chatId = await openChat();
    const prompt = buildInstructions((await setupOf(chatId)).context);
    expect(prompt).toContain("Stay grounded:");
    expect(prompt).toContain(
      "Never claim an action you didn't take with a tool"
    );
    expect(prompt).toContain("call message_task with its ref");
    expect(prompt).toContain("Your team (the workspace's own roles");
  });
});
