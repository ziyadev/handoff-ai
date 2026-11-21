import { describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import type { ActionCtx } from "../convex/_generated/server";
import {
  finalStepOverride,
  isIdleTurn,
  MAX_STEPS,
  reportStalled,
  stepsCostUsd,
} from "../convex/orchestratorAgent";
import {
  checkOrchestratorModelId,
  DEFAULT_ORCHESTRATOR_MODEL,
  ORCHESTRATOR_MODELS,
  toOpenRouterSlug,
  toolChoiceFor,
} from "../convex/orchestratorModels";
import type { TurnContext } from "../convex/orchestratorPrompt";
import {
  buildTurnContext,
  formatEvents,
  TIMELINE_TAIL,
} from "../convex/orchestratorPrompt";
import type { ToolScope } from "../convex/orchestratorTools";
import {
  ALREADY_POSTED,
  newTurnState,
  normalizeMessage,
  runTool,
  toolErrorMessage,
} from "../convex/orchestratorTools";

// Orchestrator runtime (docs/threads-runtime-design.md): model id mapping,
// the per-turn context builder and tool error handling (every failure comes
// back to the model as `{ ok: false, error }`, never as a thrown error).

const THREAD_ID = "thread_1" as Id<"threads">;
const NOW = 1_000_000_000;

describe("toOpenRouterSlug", () => {
  test("keeps catalog slugs", () => {
    for (const model of ORCHESTRATOR_MODELS) {
      expect(toOpenRouterSlug(model.id)).toBe(model.id);
    }
  });

  test("maps legacy ids", () => {
    expect(toOpenRouterSlug("claude-opus-5-5")).toBe(
      "anthropic/claude-opus-5.5"
    );
    expect(toOpenRouterSlug("claude-sonnet-5-5")).toBe(
      "anthropic/claude-sonnet-5.5"
    );
    expect(toOpenRouterSlug("claude-haiku-5-5")).toBe(
      "anthropic/claude-haiku-5.5"
    );
  });

  test("falls back to the default", () => {
    expect(DEFAULT_ORCHESTRATOR_MODEL).toBe("z-ai/glm-5.3");
    expect(toOpenRouterSlug("gpt-6.2-sol")).toBe(DEFAULT_ORCHESTRATOR_MODEL);
    expect(toOpenRouterSlug("")).toBe(DEFAULT_ORCHESTRATOR_MODEL);
    expect(toOpenRouterSlug(undefined)).toBe(DEFAULT_ORCHESTRATOR_MODEL);
  });

  test("update validation accepts catalog and legacy ids only", () => {
    expect(checkOrchestratorModelId(" z-ai/glm-5.3-flash ")).toBe(
      "z-ai/glm-5.3-flash"
    );
    expect(checkOrchestratorModelId("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(() => checkOrchestratorModelId("openai/gpt-9")).toThrow(ConvexError);
  });
});

const baseContext = (overrides: Partial<TurnContext> = {}): TurnContext => ({
  now: NOW,
  thread: {
    key: "HND-7",
    title: "Checkout crash",
    status: "progress",
    attention: "none",
    sourceLabel: "Sentry error",
    repoFullName: "acme/shop",
    budgetLimitUsd: 10,
    costUsd: 2.5,
    permission: { mode: "acceptEdits", explicit: false },
  },
  lead: {
    key: "handoff",
    name: "Handoff",
    charter: "Triages and delegates.",
    scope: ["Triage"],
  },
  roles: [
    {
      slug: "investigator",
      name: "Investigator",
      purpose: "Finds the root cause.",
      harnessId: "claude-code",
      permission: "read-only",
      approvals: ["prod-queries"],
    },
  ],
  repositories: [
    {
      fullName: "acme/shop",
      defaultBranch: "main",
      snapshotReady: true,
      allowedRoles: [],
    },
  ],
  specialists: [],
  agents: [
    {
      key: "handoff",
      kind: "orchestrator",
      name: "Handoff",
      status: "working",
    },
    {
      key: "investigator",
      kind: "worker",
      name: "Investigator",
      roleSlug: "investigator",
      status: "done",
      session: {
        state: "waiting",
        driver: "agent",
        branch: "handoff/hnd-7-investigator",
        prNumber: 12,
        checks: { done: 2, total: 3, state: "running" },
      },
    },
  ],
  people: [{ userId: "u1", handle: "dana", name: "Dana Lee" }],
  timeline: [
    {
      type: "message",
      at: NOW - 5 * 60_000,
      authorKey: "user:u1",
      authorId: "user:u1",
      body: "Checkout is broken for some users.",
    },
    {
      type: "update",
      at: NOW - 30_000,
      authorKey: "investigator",
      authorId: "investigator",
      summary: "Null cart id in the payment webhook.",
      facts: [{ label: "Files", value: "2" }],
    },
  ],
  ...overrides,
});

describe("buildTurnContext", () => {
  test("renders state, team, budget and the timeline compactly", () => {
    const text = buildTurnContext(baseContext());
    expect(text).toContain('Thread HND-7 "Checkout crash". Status In progress');
    expect(text).toContain("You are @handoff");
    expect(text).toContain(
      "Permission mode: Auto-accept edits (the lead's default)."
    );
    expect(text).toContain("request_approval before opening a pull request");
    expect(text).toContain("$2.50 of $10.00 spent, $7.50 left");
    expect(text).toContain("- investigator (Investigator)");
    expect(text).toContain("Approval gates: prod-queries");
    expect(text).toContain("- acme/shop (default branch main, sandbox ready");
    expect(text).toContain(
      "@investigator (worker, role investigator): done, session idle, can take follow-ups (message_worker), branch handoff/hnd-7-investigator, PR #12, checks running 2/3"
    );
    expect(text).toContain(
      "[5m ago] @dana: Checkout is broken for some users."
    );
    expect(text).toContain(
      "[just now] @investigator reported: Null cart id in the payment webhook. (Files: 2)"
    );
  });

  test("keeps only the timeline tail and clips long lines", () => {
    const timeline = Array.from({ length: 30 }, (_, index) => ({
      type: "message" as const,
      at: NOW - (30 - index) * 1000,
      authorKey: "handoff",
      authorId: "handoff",
      body: `message ${index} ${"x".repeat(index === 29 ? 400 : 0)}`,
    }));
    const text = buildTurnContext(baseContext({ timeline }));
    expect(text).not.toContain("message 14\n");
    expect(text).toContain("message 15\n");
    const lines = text.split("\n").filter((line) => line.startsWith("["));
    expect(lines).toHaveLength(TIMELINE_TAIL);
    expect(lines.at(-1)?.endsWith("…")).toBe(true);
  });

  test("Ask before acting asks before delegating; Plan mode says no side effects", () => {
    const context = baseContext();
    const text = buildTurnContext({
      ...context,
      thread: {
        ...context.thread,
        permission: { mode: "default", explicit: true },
      },
    });
    expect(text).toContain(
      "Permission mode: Ask before acting (set on this thread)."
    );
    expect(text).toContain(
      "Before you delegate any work, call request_approval"
    );
    const plan = buildTurnContext({
      ...context,
      thread: {
        ...context.thread,
        permission: { mode: "plan", explicit: true },
      },
    });
    expect(plan).toContain(
      "Permission mode: Plan mode (set on this thread). no side effects"
    );
  });

  test("Bypass, overridden or the lead's default, merges without asking", () => {
    const context = baseContext();
    for (const explicit of [false, true]) {
      const text = buildTurnContext({
        ...context,
        thread: {
          ...context.thread,
          permission: { mode: "bypassPermissions", explicit },
        },
      });
      expect(text).toContain("never ask for confirmation");
      expect(text).toContain("don't call request_approval");
      expect(text).toContain("CI must pass");
      expect(text).not.toContain("Merging still needs");
    }
  });

  test("formats new events as the user message", () => {
    const text = formatEvents(
      [{ at: NOW - 120_000, kind: "worker-finished", text: "@fixer done" }],
      NOW
    );
    expect(text).toContain("- [worker-finished, 2m ago] @fixer done");
    expect(text).toContain("finish with wait");
  });
});

interface FakeCalls {
  mutations: { args: unknown; name: string }[];
}

const fakeCtx = (
  calls: FakeCalls,
  behaviour: {
    mutation?: (name: string, args: unknown) => unknown;
    query?: (name: string, args: unknown) => unknown;
  } = {}
) =>
  ({
    runMutation: (ref: never, args: unknown) => {
      const name = getFunctionName(ref);
      calls.mutations.push({ name, args });
      return Promise.resolve(behaviour.mutation?.(name, args) ?? null);
    },
    runQuery: (ref: never, args: unknown) =>
      Promise.resolve(behaviour.query?.(getFunctionName(ref), args) ?? null),
    runAction: () => Promise.resolve(null),
  }) as unknown as ActionCtx;

const scopeFor = (): ToolScope => ({
  threadId: THREAD_ID,
  turn: newTurnState(),
  describeState: () => Promise.resolve("state"),
});

describe("tool error handling", () => {
  test("a too-long message comes back as an error without posting", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = scopeFor();
    const result = await runTool("post_message", fakeCtx(calls), scope, {
      text: "x".repeat(300),
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("limit is 280");
    expect(calls.mutations).toHaveLength(0);
    expect(scope.turn.posted).toBe(0);
  });

  test("a list is rejected, a short message is posted", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = scopeFor();
    const ctx = fakeCtx(calls);
    const list = await runTool("post_message", ctx, scope, {
      text: "- one\n- two",
    });
    expect(list.ok).toBe(false);
    const ok = await runTool("post_message", ctx, scope, {
      text: "Looking into it now.",
    });
    expect(ok).toEqual({ ok: true, posted: true });
    expect(calls.mutations.map((call) => call.name)).toEqual([
      "threadOps:postMessage",
    ]);
    expect(scope.turn.posted).toBe(1);
  });

  test("ConvexError data and wrapped server errors become readable text", async () => {
    const calls: FakeCalls = { mutations: [] };
    const ctx = fakeCtx(calls, {
      mutation: () => {
        throw new ConvexError({
          code: "not_found",
          message: 'No active agent role "fixr".',
        });
      },
      query: () => ({
        policy: "allow",
        approved: false,
        pendingApproval: false,
        repositoryId: null,
      }),
    });
    const result = await runTool("delegate", ctx, scopeFor(), {
      role: "fixr",
      task: "Fix it",
    });
    expect(result).toEqual({
      ok: false,
      error: 'No active agent role "fixr".',
    });
    expect(
      toolErrorMessage(
        new Error(
          "[Request ID: abc] Server Error\nUncaught Error: @fixer's session has ended.\n    at handler (convex/threadOps.ts:1:1)"
        )
      )
    ).toBe("@fixer's session has ended.");
  });

  test("Plan mode refuses delegate and message_worker without side effects", async () => {
    const calls: FakeCalls = { mutations: [] };
    const ctx = fakeCtx(calls, {
      query: (name) =>
        name === "orchestratorContext:workerMessageGate"
          ? "This thread is in Plan mode, so messaging is off."
          : {
              policy: "refuse",
              refusal: "This thread is in Plan mode, so delegating is off.",
              approved: false,
              pendingApproval: false,
              repositoryId: null,
            },
    });
    const delegated = await runTool("delegate", ctx, scopeFor(), {
      role: "fixer",
      task: "Fix it",
    });
    expect(delegated.ok === false && delegated.error).toContain("Plan mode");
    const messaged = await runTool("message_worker", ctx, scopeFor(), {
      agent: "@fixer",
      text: "Change the guard",
    });
    expect(messaged.ok === false && messaged.error).toContain("Plan mode");
    expect(calls.mutations).toHaveLength(0);
  });

  test("Ask before edits refuses to delegate without an approval", async () => {
    const calls: FakeCalls = { mutations: [] };
    const ctx = fakeCtx(calls, {
      query: () => ({
        policy: "approval",
        approved: false,
        pendingApproval: false,
        repositoryId: null,
      }),
    });
    const result = await runTool("delegate", ctx, scopeFor(), {
      role: "investigator",
      task: "Look",
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("request_approval");
    expect(calls.mutations).toHaveLength(0);
  });

  test("open_pull_request waits for an approval when it needs one", async () => {
    const calls: FakeCalls = { mutations: [] };
    const ctx = fakeCtx(calls, {
      query: () => ({
        sessionId: "s1",
        roleGate: false,
        needsApproval: true,
        approved: false,
        pendingApproval: true,
      }),
    });
    const result = await runTool("open_pull_request", ctx, scopeFor(), {
      agent: "@fixer",
      title: "Fix",
      body: "Body",
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("still pending");
  });

  test('rewrites an "@handle:" prefix into chat voice', () => {
    expect(normalizeMessage("@dana: no, it's unused.")).toBe(
      "@dana, no, it's unused."
    );
    expect(normalizeMessage("Thanks @dana: done.")).toBe("Thanks @dana: done.");
  });

  test("wait marks the turn as waiting", async () => {
    const scope = scopeFor();
    const result = await runTool("wait", fakeCtx({ mutations: [] }), scope, {
      reason: "@investigator to report",
    });
    expect(result.ok).toBe(true);
    expect(scope.turn.waited).toBe(true);
    expect(scope.turn.toolCalls).toEqual(["wait"]);
  });
});

describe("stepsCostUsd", () => {
  test("sums OpenRouter usage cost across steps", () => {
    expect(
      stepsCostUsd([
        { providerMetadata: { openrouter: { usage: { cost: 0.002 } } } },
        { providerMetadata: { openrouter: { usage: { cost: 0.0005 } } } },
        { providerMetadata: undefined },
        { providerMetadata: { openrouter: { usage: "n/a" } } },
      ])
    ).toBeCloseTo(0.0025);
  });
});

describe("toolChoiceFor", () => {
  test("forces tools for GLM, auto for Anthropic and legacy ids", () => {
    expect(toolChoiceFor("z-ai/glm-5.3")).toBe("required");
    expect(toolChoiceFor("anthropic/claude-sonnet-5.5")).toBe("auto");
    expect(toolChoiceFor("claude-opus-5-5")).toBe("auto");
  });
});

describe("one message per turn", () => {
  test("a second post or a set_status note after a post is refused", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = scopeFor();
    const ctx = fakeCtx(calls);
    expect(
      await runTool("post_message", ctx, scope, { text: "Sent it to @fixer." })
    ).toEqual({ ok: true, posted: true });
    const again = await runTool("post_message", ctx, scope, {
      text: "CI red is pre-existing.",
    });
    expect(again).toEqual({ ok: false, error: ALREADY_POSTED });
    const noted = await runTool("set_status", ctx, scope, {
      status: "review",
      note: "PR is up.",
    });
    expect(noted.ok).toBe(false);
    expect(calls.mutations.map((call) => call.name)).toEqual([
      "threadOps:postMessage",
    ]);
    // Without the note the status change goes through.
    expect(
      (await runTool("set_status", ctx, scope, { status: "review" })).ok
    ).toBe(true);
  });

  test("a set_status note counts as the turn's message", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = scopeFor();
    const ctx = fakeCtx(calls);
    await runTool("set_status", ctx, scope, {
      status: "done",
      note: "Answered, closing.",
    });
    const post = await runTool("post_message", ctx, scope, { text: "Bye." });
    expect(post.ok).toBe(false);
  });
});

describe("step cap", () => {
  // HND-4: 5 handoff_call (2 schema retries) + 3 post_message (2 refused for
  // length, 281 > 280) used all 8 steps, so the turn hit the cap without wait.
  test("the last step can only wait (lead) or report/wait (specialist)", () => {
    const turn = newTurnState();
    for (let step = 0; step < MAX_STEPS - 1; step += 1) {
      expect(finalStepOverride(step, turn, false)).toBeUndefined();
    }
    expect(finalStepOverride(MAX_STEPS - 1, turn, false)).toEqual({
      activeTools: ["wait"],
      toolChoice: "required",
    });
    expect(finalStepOverride(MAX_STEPS - 1, turn, true)).toEqual({
      activeTools: ["report", "wait"],
      toolChoice: "required",
    });
    expect(
      finalStepOverride(MAX_STEPS - 1, { ...turn, waited: true }, false)
    ).toBeUndefined();
  });

  test("refused posts don't count; a landed post still blocks the next", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = scopeFor();
    const ctx = fakeCtx(calls);
    const tooLong = await runTool("post_message", ctx, scope, {
      text: "x".repeat(281),
    });
    expect(tooLong.ok === false && tooLong.error).toContain(
      "281 characters; the limit is 280"
    );
    expect(scope.turn.posted).toBe(0);
    expect(
      (await runTool("post_message", ctx, scope, { text: "QA was blocked." }))
        .ok
    ).toBe(true);
    // The idle-turn nudge reuses the same turn state, so it can't post twice.
    const retry = await runTool("post_message", ctx, scope, {
      text: "Also: CI is green.",
    });
    expect(retry).toEqual({ ok: false, error: ALREADY_POSTED });
    expect(calls.mutations.map((call) => call.name)).toEqual([
      "threadOps:postMessage",
    ]);
  });
});

describe("approval purposes", () => {
  test("request_approval stores the purpose and needs its target", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = scopeFor();
    const ctx = fakeCtx(calls);
    await runTool("request_approval", ctx, scope, {
      question: "Open @fixer's PR?",
      detail: "",
      purpose: { kind: "open_pr", agent: "@fixer" },
    });
    expect(calls.mutations[0]?.args).toMatchObject({
      purpose: { kind: "open_pr", agent: "fixer" },
    });
    const missing = await runTool("request_approval", ctx, scopeFor(), {
      question: "Open it?",
      detail: "",
      purpose: { kind: "open_pr" },
    });
    expect(missing.ok).toBe(false);
  });

  test("update_role needs the thread's workspace tools access", async () => {
    const ctx = fakeCtx({ mutations: [] });
    const result = await runTool("update_role", ctx, scopeFor(), {
      role: "fixer",
      model: "claude-haiku-5-5",
    });
    expect(result.ok === false && result.error).toContain(
      "Workspace tools aren't available"
    );
  });
});

describe("idle turns", () => {
  test("a turn with no tool call is idle; any tool call or wait isn't", () => {
    const turn = newTurnState();
    expect(isIdleTurn(turn)).toBe(true);
    turn.toolCalls.push("thread_state");
    expect(isIdleTurn(turn)).toBe(false);
    expect(isIdleTurn({ ...newTurnState(), waited: true })).toBe(false);
  });

  test("a stalled specialist reports blocked with what it said", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = { ...scopeFor(), agentKey: "qa" };
    await reportStalled(
      fakeCtx(calls, { mutation: () => "report_1" }),
      scope,
      "My smoke-tester role isn't allowed on ziyadev/feedbackr, so I can't run the review. ".repeat(
        4
      )
    );
    const [call] = calls.mutations;
    expect(call?.name).toBe("threadOps:postReport");
    const args = call?.args as { summary: string; verdict: string };
    expect(args.verdict).toBe("blocked");
    expect(args.summary.length).toBeLessThanOrEqual(200);
    expect(args.summary).toStartWith("My smoke-tester role");
    expect(scope.turn).toMatchObject({ waited: true, reportId: "report_1" });
  });
});

describe("action notes", () => {
  test("a delegation records what it did for the turn's one message", async () => {
    const scope = scopeFor();
    const ctx = fakeCtx(
      { mutations: [] },
      {
        query: () => ({
          autonomy: "ask",
          approved: false,
          approvalId: null,
          pendingApproval: false,
          repositoryId: null,
        }),
        mutation: (name) =>
          name === "threadOps:delegate"
            ? { agentKey: "fixer", branch: "b", followUp: true, sessionId: "s" }
            : null,
      }
    );
    const result = await runTool("delegate", ctx, scope, {
      role: "fixer",
      summary: "Add a test",
      task: "Add a null test.",
    });
    expect(result.ok).toBe(true);
    expect(scope.turn.actions).toEqual(["Sent it to @fixer's open session."]);
  });
});

describe("one approval per turn", () => {
  test("a second request_approval in the same turn is refused", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = scopeFor();
    const ctx = fakeCtx(calls, {
      mutation: () => ({ activityId: "a1", superseded: 1 }),
    });
    const ask = () =>
      runTool("request_approval", ctx, scope, {
        question: "Open @fixer's PR?",
        detail: "",
        purpose: { kind: "open_pr", agent: "fixer" },
      });
    const first = await ask();
    expect(first.ok).toBe(true);
    // The older pending ask it replaced is reported back.
    expect(JSON.stringify(first)).toContain("older pending request");
    expect((await ask()).ok).toBe(false);
    expect(calls.mutations).toHaveLength(1);
  });
});
