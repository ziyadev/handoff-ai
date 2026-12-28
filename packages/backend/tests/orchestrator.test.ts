import { describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import type { ActionCtx } from "../convex/_generated/server";
import { GATEWAY_DEFAULT_MODEL } from "../convex/llmGateway";
import {
  finalStepOverride,
  isIdleTurn,
  MAX_STEPS,
  reportStalled,
  stepsCostUsd,
} from "../convex/orchestratorAgent";
import { liveLabelFor } from "../convex/orchestratorLive";
import {
  checkOrchestratorModelId,
  DEFAULT_ORCHESTRATOR_MODEL,
  defaultOrchestratorModel,
  ORCHESTRATOR_MODELS,
  supportsReasoningEffort,
  toModelSlug,
  toOpenRouterSlug,
  toolChoiceFor,
} from "../convex/orchestratorModels";
import type { TurnContext } from "../convex/orchestratorPrompt";
import {
  baseInstructions,
  buildInstructions,
  buildTurnContext,
  buildTurnState,
  CLIP_MARKER,
  codeWork,
  EVENTS_TOTAL_MAX,
  expandEventText,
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
  toolNamesFor,
} from "../convex/orchestratorTools";

// Orchestrator runtime (docs/threads-runtime-design.md): model id mapping,
// the per-turn context builder and tool error handling (every failure comes
// back to the model as `{ ok: false, error }`, never as a thrown error).

const THREAD_ID = "thread_1" as Id<"threads">;
const NOW = 1_000_000_000;

describe("toOpenRouterSlug", () => {
  test("keeps catalog slugs", () => {
    for (const model of ORCHESTRATOR_MODELS) {
      if (model.via === "openrouter") {
        expect(toOpenRouterSlug(model.id)).toBe(model.id);
      }
    }
  });

  test("maps subscription ids to OpenRouter models", () => {
    expect(toOpenRouterSlug("anthropic/claude-sonnet-5-6")).toBe(
      "anthropic/claude-sonnet-5.5"
    );
    expect(toOpenRouterSlug("openai-codex/gpt-6.2-sol")).toBe(
      DEFAULT_ORCHESTRATOR_MODEL
    );
  });
});

describe("toModelSlug (desktop gateway)", () => {
  test("Claude and GPT ids pass; GLM and unknown run on the default", () => {
    expect(toModelSlug("anthropic/claude-opus-5-6", true)).toBe(
      "anthropic/claude-opus-5-6"
    );
    expect(toModelSlug("anthropic/claude-opus-5.5", true)).toBe(
      "anthropic/claude-opus-5.5"
    );
    expect(toModelSlug("claude-haiku-5-5", true)).toBe(
      "anthropic/claude-haiku-5.5"
    );
    expect(toModelSlug("openai-codex/gpt-6.2-sol", true)).toBe(
      "openai-codex/gpt-6.2-sol"
    );
    expect(toModelSlug("google-antigravity/gemini-4-neon", true)).toBe(
      "google-antigravity/gemini-4-neon"
    );
    expect(toModelSlug("google-gemini-cli/gemini-3.8-flash", true)).toBe(
      "google-gemini-cli/gemini-3.8-flash"
    );
    expect(toModelSlug(DEFAULT_ORCHESTRATOR_MODEL, true)).toBe(
      GATEWAY_DEFAULT_MODEL
    );
    expect(toModelSlug(undefined, true)).toBe(GATEWAY_DEFAULT_MODEL);
    expect(toModelSlug("anthropic/claude-sonnet-5-6", false)).toBe(
      "anthropic/claude-sonnet-5.5"
    );
  });

  test("effort, tool choice and default follow the mode", () => {
    expect(supportsReasoningEffort("openai-codex/gpt-6.2-sol", true)).toBe(
      true
    );
    expect(supportsReasoningEffort("anthropic/claude-sonnet-5-6", true)).toBe(
      false
    );
    // GLM runs on the gateway default (Claude) there: no effort, "auto".
    expect(supportsReasoningEffort("z-ai/glm-5.3", true)).toBe(false);
    expect(toolChoiceFor("z-ai/glm-5.3", true)).toBe("auto");
    expect(toolChoiceFor("z-ai/glm-5.3", false)).toBe("required");
    expect(defaultOrchestratorModel(true)).toBe(GATEWAY_DEFAULT_MODEL);
    expect(defaultOrchestratorModel(false)).toBe(DEFAULT_ORCHESTRATOR_MODEL);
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
    permission: { mode: "acceptEdits", explicit: false },
    askFirst: ["spending money", "posting anything public"],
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
      askFirst: ["spending money", "deleting things"],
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
  test("renders state, team and the timeline compactly", () => {
    const text = buildTurnContext(baseContext());
    expect(text).toContain('Thread HND-7 "Checkout crash". Status In progress');
    expect(text).toContain("You are @handoff");
    expect(text).toContain(
      "Permission mode: Work, ask before big steps (the lead's default)."
    );
    expect(text).toContain(
      "A person says yes first to merges, workspace changes and anything on their Ask me first list"
    );
    expect(text).toContain(
      "Ask me first: spending money; posting anything public."
    );
    expect(text.toLowerCase()).not.toContain("budget");
    expect(text).toContain("- investigator (Investigator) [read-only;");
    expect(text).toContain("ask first: spending money; deleting things");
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
    const total = TIMELINE_TAIL + 15;
    const timeline = Array.from({ length: total }, (_, index) => ({
      type: "message" as const,
      at: NOW - (total - index) * 1000,
      authorKey: "handoff",
      authorId: "handoff",
      body: `message ${index} ${"x".repeat(index === total - 1 ? 400 : 0)}`,
    }));
    const text = buildTurnContext(baseContext({ timeline }));
    expect(text).not.toContain("message 14\n");
    expect(text).toContain("message 15\n");
    const lines = text.split("\n").filter((line) => line.startsWith("["));
    expect(lines).toHaveLength(TIMELINE_TAIL);
    expect(lines.at(-1)?.endsWith("…")).toBe(true);
  });

  test("Ask first asks before delegating; Plan only mode says no side effects", () => {
    const context = baseContext();
    const text = buildTurnContext({
      ...context,
      thread: {
        ...context.thread,
        permission: { mode: "default", explicit: true },
      },
    });
    expect(text).toContain(
      "Permission mode: Ask before every change (set on this thread)."
    );
    expect(text).toContain(
      "delegating and every step that changes something need a person's yes first"
    );
    // Every step asks in this mode: the list isn't what decides.
    expect(text).not.toContain("Ask me first:");
    const plan = buildTurnContext({
      ...context,
      thread: {
        ...context.thread,
        permission: { mode: "plan", explicit: true },
      },
    });
    expect(plan).toContain(
      "Permission mode: Plan first (set on this thread). no side effects"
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
      expect(text).toContain("don't ask for confirmation");
      expect(text).toContain(
        "request_approval is refused for every purpose except merge"
      );
      expect(text).toContain("Never ask before opening a PR");
      expect(text).not.toContain("Ask me first:");
      expect(text.toLowerCase()).not.toContain("budget");
      expect(text).toContain("The merge gate still asks a person");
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

describe("no silent truncation", () => {
  const LAST = "The export must keep the legacy CSV column order.";
  const brief = `${"Context about the export. ".repeat(240)}${LAST}`;

  test("a 6,000-character brief is whole in the turn's events", () => {
    expect(brief.length).toBeGreaterThan(6000);
    const prefix = 'Dana Lee opened HND-3 "Export":';
    // The event row keeps only its first 2,000 characters.
    const stored = `${prefix} ${brief}`.slice(0, 2000);
    const expanded = expandEventText(stored, brief);
    expect(expanded).toBe(`${prefix} ${brief}`);
    const text = formatEvents(
      [{ at: NOW, kind: "thread-created", text: expanded }],
      NOW
    );
    expect(text).toContain(LAST);
    expect(text).not.toContain(CLIP_MARKER);
    // A body that can't be found leaves the text alone.
    expect(expandEventText("Dana: hi", "something else")).toBe("Dana: hi");
  });

  test("over the total, reports are clipped before a person's words, and marked", () => {
    const person = `Dana: ${"p".repeat(7000)} END-OF-ASK`;
    const reports = Array.from({ length: 10 }, (_, index) => ({
      at: NOW - (20 - index) * 1000,
      kind: "worker-finished",
      text: `@w${index} done ${"r".repeat(3900)}`,
    }));
    const text = formatEvents(
      [...reports, { at: NOW, kind: "human-message", text: person }],
      NOW
    );
    expect(text).toContain("END-OF-ASK");
    expect(text.length).toBeLessThan(EVENTS_TOTAL_MAX + 2000);
    const lines = text.split("\n").filter((line) => line.startsWith("- ["));
    // The oldest report is clipped first; every clip is marked.
    expect(lines[0]?.endsWith(CLIP_MARKER)).toBe(true);
    expect(lines.at(-1)?.endsWith(CLIP_MARKER)).toBe(false);
    for (const line of lines) {
      if (line.length < 3900) {
        expect(line.endsWith(CLIP_MARKER)).toBe(true);
      }
    }
  });

  test("a short event cap is marked too", () => {
    const text = formatEvents(
      [{ at: NOW, kind: "signal", text: "s".repeat(2000) }],
      NOW
    );
    expect(text).toContain(CLIP_MARKER);
  });

  test("the original ask is pinned for the lead and above a specialist's brief", () => {
    const lead = buildTurnState(
      baseContext({ originalAsk: `Please ${brief}` })
    );
    expect(lead).toContain(`Original ask (pinned, verbatim):\nPlease ${brief}`);
    const specialist = buildTurnState(
      baseContext({
        originalAsk: "Ship the export.",
        specialist: {
          leadKey: "handoff",
          handoff: { fromKey: "handoff", reason: "QA", task: "Test it." },
        },
      })
    );
    expect(specialist.indexOf("Original ask (pinned, verbatim):")).toBeLessThan(
      specialist.indexOf("Your brief from @handoff")
    );
  });
});

interface FakeCalls {
  mutations: { args: unknown; name: string }[];
}

/** What mutations return when a test doesn't say (the real return shapes). */
const DEFAULT_MUTATION_RESULTS: Record<string, unknown> = {
  "threadOps:setStatus": { stoppedWorkers: [], pausedWorkers: [] },
};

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
      return Promise.resolve(
        behaviour.mutation?.(name, args) ??
          DEFAULT_MUTATION_RESULTS[name] ??
          null
      );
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

  test("Plan only mode refuses delegate and message_worker without side effects", async () => {
    const calls: FakeCalls = { mutations: [] };
    const ctx = fakeCtx(calls, {
      query: (name) =>
        name === "orchestratorContext:workerMessageGate"
          ? "This thread is in Plan first mode, so messaging is off."
          : {
              policy: "refuse",
              refusal:
                "This thread is in Plan first mode, so delegating is off.",
              approved: false,
              pendingApproval: false,
              repositoryId: null,
            },
    });
    const delegated = await runTool("delegate", ctx, scopeFor(), {
      role: "fixer",
      task: "Fix it",
    });
    expect(delegated.ok === false && delegated.error).toContain(
      "Plan first mode"
    );
    const messaged = await runTool("message_worker", ctx, scopeFor(), {
      agent: "@fixer",
      text: "Change the guard",
    });
    expect(messaged.ok === false && messaged.error).toContain(
      "Plan first mode"
    );
    expect(calls.mutations).toHaveLength(0);
  });

  test("Ask first refuses to delegate without an approval", async () => {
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
    const calls: FakeCalls = { mutations: [] };
    const ctx = fakeCtx(calls, {
      mutation: (name) =>
        name === "orchestratorContext:registerWait"
          ? { ok: true, kind: "worker", minutes: 75, until: NOW }
          : null,
    });
    const result = await runTool("wait", ctx, scope, {
      on: "worker",
      reason: "@investigator to report",
    });
    expect(result.ok).toBe(true);
    expect(calls.mutations[0]?.args).toMatchObject({
      on: "worker",
      postedThisTurn: false,
      forced: false,
    });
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

  test("small talk: a reply, then set_status done without a note", async () => {
    const calls: FakeCalls = { mutations: [] };
    const scope = scopeFor();
    const ctx = fakeCtx(calls);
    await runTool("post_message", ctx, scope, {
      text: "Doing well, thanks! What can I help with?",
    });
    expect(
      (await runTool("set_status", ctx, scope, { status: "done" })).ok
    ).toBe(true);
    expect(calls.mutations.map((call) => call.name)).toEqual([
      "threadOps:postMessage",
      "threadOps:setStatus",
    ]);
    expect(calls.mutations[1]?.args).toMatchObject({ status: "done" });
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
    for (let step = 0; step < MAX_STEPS - 2; step += 1) {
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

  test("the step before the last is reserved for speaking or ending", () => {
    const turn = newTurnState();
    expect(finalStepOverride(MAX_STEPS - 2, turn, false)).toEqual({
      activeTools: [
        "post_message",
        "request_human",
        "request_approval",
        "wait",
      ],
      toolChoice: "required",
    });
    expect(finalStepOverride(MAX_STEPS - 2, turn, true)).toEqual({
      activeTools: [
        "post_message",
        "request_human",
        "request_approval",
        "report",
        "wait",
      ],
      toolChoice: "required",
    });
    // Already posted (or waited): no restriction.
    expect(
      finalStepOverride(MAX_STEPS - 2, { ...turn, posted: 1 }, false)
    ).toBeUndefined();
    expect(
      finalStepOverride(MAX_STEPS - 2, { ...turn, waited: true }, false)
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

describe("thread plan", () => {
  const openGate = () => ({
    policy: "allow",
    approved: false,
    approvalId: null,
    pendingApproval: false,
    repositoryId: null,
  });

  test("update_todos is the lead's tool only", () => {
    expect(toolNamesFor(false)).toContain("update_todos");
    expect(toolNamesFor(true)).not.toContain("update_todos");
  });

  test("update_todos writes the plan and returns it", async () => {
    const calls: FakeCalls = { mutations: [] };
    const todos = [{ id: "t1", title: "Find it", status: "pending" }];
    const ctx = fakeCtx(calls, {
      mutation: (name) => (name === "threadTodos:write" ? { todos } : null),
    });
    const scope = scopeFor();
    const result = await runTool("update_todos", ctx, scope, {
      items: [{ title: "Find it" }],
    });
    expect(result).toEqual({ ok: true, todos });
    expect(calls.mutations).toEqual([
      {
        name: "threadTodos:write",
        args: { threadId: THREAD_ID, items: [{ title: "Find it" }] },
      },
    ]);
    expect(scope.turn.posted).toBe(0);
    expect(scope.turn.actions).toEqual([]);
  });

  test("delegate passes todoIds for the lead and drops them for a specialist", async () => {
    const calls: FakeCalls = { mutations: [] };
    const ctx = fakeCtx(calls, {
      query: openGate,
      mutation: (name) =>
        name === "threadOps:delegate"
          ? {
              agentKey: "fixer",
              branch: "b",
              followUp: false,
              sessionId: "s",
              linkedTodos: ["t2"],
              unknownTodos: ["t9"],
              stillOpenTodos: ["t1"],
            }
          : null,
    });
    const lead = await runTool("delegate", ctx, scopeFor(), {
      role: "fixer",
      summary: "Fix it",
      task: "Fix the null cart id.",
      todoIds: ["t2", "t9"],
    });
    expect(lead.ok).toBe(true);
    expect(JSON.stringify(lead)).toContain(
      "Unknown plan items ignored: t9. t1 is still in progress for @fixer; mark it done or cancelled."
    );
    await runTool(
      "delegate",
      ctx,
      { ...scopeFor(), agentKey: "qa" },
      {
        role: "fixer",
        summary: "Fix it",
        task: "Fix the null cart id.",
        todoIds: ["t2"],
      }
    );
    const sent = calls.mutations.map(
      (call) => (call.args as { todoIds?: string[] }).todoIds
    );
    expect(sent).toEqual([["t2", "t9"], undefined]);
  });

  test("the lead's turn state shows the plan with who is on each item", () => {
    const context = baseContext({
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
          status: "done",
        },
        { key: "fixer", kind: "worker", name: "Fixer", status: "working" },
        { key: "fixer-2", kind: "worker", name: "Fixer", status: "needs-you" },
      ],
      decisions: [
        { key: "ci_scope", text: "Lint is out of scope.", byKey: "handoff" },
      ],
      todos: [
        {
          id: "t1",
          title: "Find why checkout 500s",
          status: "done",
          assigneeKey: "investigator",
        },
        {
          id: "t2",
          title: "Fix it with a regression test",
          status: "in_progress",
          assigneeKey: "fixer",
        },
        {
          id: "t3",
          title: "Cover the cron path",
          status: "in_progress",
          assigneeKey: "fixer-2",
        },
        { id: "t4", title: "Open the PR", status: "pending" },
        {
          id: "t5",
          title: "Review the PR",
          status: "pending",
          plannedRole: "reviewer",
        },
      ],
    });
    const text = buildTurnState(context);
    expect(text).toContain(
      [
        "Plan (people see it; update_todos changes it):",
        "- t1 [done] Find why checkout 500s (@investigator)",
        "- t2 [in_progress] Fix it with a regression test (@fixer, working)",
        "- t3 [in_progress] Cover the cron path (@fixer-2, not working now: needs-you. Read its report, then update this item)",
        "- t4 [pending] Open the PR",
        "- t5 [pending] Review the PR (planned: @reviewer)",
      ].join("\n")
    );
    expect(text.indexOf("Decisions so far")).toBeLessThan(
      text.indexOf("Plan (")
    );
    expect(text.indexOf("Plan (")).toBeLessThan(
      text.indexOf("Agents on this thread:")
    );
    expect(buildTurnState(baseContext())).toContain(
      "Plan: none yet (update_todos creates it for multi-step work)."
    );
    const specialist = buildTurnState(
      baseContext({
        todos: context.todos,
        specialist: { leadKey: "handoff" },
      })
    );
    expect(specialist).not.toContain("update_todos");
  });
});

describe("thread memory tools", () => {
  const withGrant = (grant: { mode: string; tools: string[] }): ToolScope => ({
    ...scopeFor(),
    handoff: {
      grant: grant as never,
      autonomous: false,
      organizationId: "org_1",
      threadKey: "HND-1",
    },
  });

  test("the lead and specialists get search_threads and read_thread", () => {
    for (const names of [toolNamesFor(false), toolNamesFor(true)]) {
      expect(names).toContain("search_threads");
      expect(names).toContain("read_thread");
    }
    const without = toolNamesFor(false, true, false);
    expect(without).not.toContain("search_threads");
    expect(without).not.toContain("read_thread");
  });

  test("search_threads runs threads_search through the registry", async () => {
    const calls: FakeCalls = { mutations: [] };
    const seen: unknown[] = [];
    const ctx = fakeCtx(calls, {
      query: (name, args) => {
        seen.push({ name, args });
        return { threads: [{ key: "HND-12", title: "Checkout crash" }] };
      },
    });
    const result = await runTool(
      "search_threads",
      ctx,
      withGrant({ mode: "read", tools: [] }),
      { query: "checkout crash" }
    );
    expect(result).toMatchObject({
      ok: true,
      result: { threads: [{ key: "HND-12" }] },
    });
    expect(seen).toMatchObject([
      {
        name: "handoffTools/internals:read",
        args: { tool: "threads_search", input: { query: "checkout crash" } },
      },
    ]);
  });

  test("the past-threads guidance is in the prompt only with the memory tools", () => {
    const PAST = "- Past threads:";
    const withRead = buildInstructions(
      baseContext({ handoff: { mode: "read", tools: [] } })
    );
    expect(withRead).toContain(PAST);
    expect(withRead).toContain("haven't read in this thread");
    expect(withRead).toContain("Same question as HND-12");
    // The bullet sits right after the Plan bullet.
    expect(withRead.indexOf(PAST)).toBeGreaterThan(withRead.indexOf("- Plan:"));
    for (const context of [
      baseContext(),
      baseContext({ handoff: { mode: "off", tools: [] } }),
      baseContext({ handoff: { mode: "custom", tools: ["roles_list"] } }),
    ]) {
      const text = buildInstructions(context);
      expect(text).not.toContain(PAST);
      expect(text).not.toContain("HND-12");
    }
    expect(
      buildInstructions(
        baseContext({ handoff: { mode: "custom", tools: ["threads_search"] } })
      )
    ).toContain(PAST);
    const specialist = baseInstructions(true, true);
    expect(specialist).toContain("search_threads once");
    expect(specialist.indexOf("search_threads once")).toBeLessThan(
      specialist.indexOf("- Every turn must call a tool.")
    );
    expect(baseInstructions(true, false)).not.toContain("search_threads");
  });

  test("search_threads is refused when the grant leaves threads_search out", async () => {
    const result = await runTool(
      "search_threads",
      fakeCtx({ mutations: [] }),
      withGrant({ mode: "custom", tools: ["roles_list"] }),
      { query: "checkout" }
    );
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("threads_search");
  });
});

describe("live labels for past threads", () => {
  test("search_threads and read_thread say what they read", () => {
    expect(liveLabelFor("search_threads", { query: "checkout" }).label).toBe(
      "Searching past threads"
    );
    expect(liveLabelFor("read_thread", { thread: "hnd-12" }).label).toBe(
      "Reading HND-12"
    );
    expect(liveLabelFor("read_thread", { thread: "<b>x</b>" }).label).toBe(
      "Reading a past thread"
    );
    expect(liveLabelFor("read_thread", {}).label).toBe("Reading a past thread");
  });
});

describe("team and routing (docs/plans/team-launch.md 2.6)", () => {
  const sara = {
    userId: "u_sara",
    handle: "sara",
    name: "Sara Ali",
    owns: ["billing", "acme/api: src/payments/**"],
    skills: ["postgres"],
    load: 6,
    capacity: 10,
    availability: "available" as const,
    away: false,
  };
  const omar = {
    userId: "u_omar",
    handle: "omar",
    name: "Omar N.",
    owns: ["acme/web"],
    skills: [],
    load: 2,
    capacity: 10,
    availability: "away" as const,
    away: true,
    awayUntil: Date.UTC(2001, 11, 2, 12),
    backupHandle: "sara",
  };

  test("the turn state has the Team block with load, away state and the assignee", () => {
    const text = buildTurnState(
      baseContext({
        people: [sara, omar],
        thread: {
          ...baseContext().thread,
          priority: "high",
          assignee: { handle: "sara", by: "Ziyad", byPerson: true },
        },
      })
    );
    expect(text).toContain(
      "Team (assign with assign_thread; owners first, lightest load among owners):"
    );
    expect(text).toContain(
      "- @sara (Sara Ali) owns billing; acme/api: src/payments/**. Skills: postgres. Load 6/10."
    );
    expect(text).toContain(
      "- @omar (Omar N.) owns acme/web. Load 2/10. Away until Dec 2 (backup @sara)."
    );
    expect(text).toContain("Assigned to: @sara (by Ziyad");
    expect(text).toContain("Priority: high.");
    expect(text).not.toContain("People:");
  });

  test("the person's app language is one line, only when known", () => {
    expect(buildTurnState(baseContext({}))).not.toContain("They read Handoff");
    expect(buildTurnState(baseContext({ personLanguage: "Arabic" }))).toContain(
      "They read Handoff in Arabic: write what they read in it, unless they write to you in another language."
    );
  });

  test("unassigned threads say so; a 30-member roster stays compact", () => {
    const people = Array.from({ length: 30 }, (_, index) => ({
      ...sara,
      userId: `u_${index}`,
      handle: `member${index}`,
      name: `Member ${index}`,
      owns: Array.from({ length: 10 }, (__, area) => `area-${area}`),
    }));
    const text = buildTurnState(baseContext({ people }));
    expect(text).toContain("Assigned to: nobody. Priority: none.");
    const teamLines = text
      .split("\n")
      .filter((line) => line.startsWith("- @member"));
    expect(teamLines).toHaveLength(30);
    for (const line of teamLines) {
      expect(line).toContain("+4 more");
      expect(line.length).toBeLessThan(200);
    }
  });

  test("the lead's instructions carry the three ownership rules", () => {
    const text = baseInstructions(false, false);
    expect(text).toContain("call suggest_owner, then assign_thread");
    expect(text).toContain('"Split from HND-n" first in the brief');
    expect(text).toContain(
      "Never change a person's assignment or a thread's priority"
    );
  });

  test("suggest_owner and assign_thread are lead-only", async () => {
    expect(toolNamesFor(false)).toContain("suggest_owner");
    expect(toolNamesFor(false)).toContain("assign_thread");
    expect(toolNamesFor(true)).not.toContain("suggest_owner");
    expect(toolNamesFor(true)).not.toContain("assign_thread");
    const scope: ToolScope = {
      threadId: THREAD_ID,
      agentKey: "qa",
      turn: newTurnState(),
      describeState: () => Promise.resolve(""),
    };
    const result = await runTool("assign_thread", {} as ActionCtx, scope, {
      user: "@sara",
      reason: "owns payments",
    });
    expect(result).toEqual({
      ok: false,
      error: "assign_thread is the lead's.",
    });
  });

  test("assign_thread passes the refusal back to the model", async () => {
    const calls: string[] = [];
    const ctx = {
      runMutation: (ref: unknown, args: Record<string, unknown>) => {
        calls.push(`${getFunctionName(ref as never)} ${String(args.user)}`);
        return Promise.resolve({
          ok: false,
          error: "@sara was assigned by Ziyad.",
        });
      },
    } as unknown as ActionCtx;
    const scope: ToolScope = {
      threadId: THREAD_ID,
      turn: newTurnState(),
      describeState: () => Promise.resolve(""),
    };
    const result = await runTool("assign_thread", ctx, scope, {
      user: "@omar",
      reason: "lighter load",
    });
    expect(calls).toEqual(["threadAssign:assignByAgent omar"]);
    expect(result).toEqual({
      ok: false,
      error: "@sara was assigned by Ziyad.",
    });
  });
});

const DEV_TEXT =
  /pull request|\bPRs?\b|\bCI\b|merge_|open_pull_request|mark_pr_ready|update_branch|rebase/u;

describe("job-agnostic prompts (code rules only for git repositories)", () => {
  const research = (): TurnContext =>
    baseContext({
      thread: {
        ...baseContext().thread,
        title: "Draft replies to refund emails",
        sourceLabel: "Home chat",
        repoFullName: undefined,
      },
      repositories: [],
    });

  test("a thread without a git repository gets no PR, CI or merge rules", () => {
    const context = research();
    expect(codeWork(context)).toBe(false);
    const text = buildInstructions(context);
    expect(text).not.toMatch(DEV_TEXT);
    expect(text).toContain("- Scope: do only what the people asked.");
    expect(text).toContain("read_worker_report");
  });

  test("a plain folder (no git) gets the plain-folder note, not the code rules", () => {
    const context = baseContext({
      thread: { ...baseContext().thread, repoFullName: "local/invoices" },
      repositories: [
        {
          fullName: "local/invoices",
          defaultBranch: "main",
          snapshotReady: true,
          allowedRoles: [],
          local: true,
          direct: true,
          localPath: "/Users/dana/Invoices",
        },
      ],
    });
    expect(codeWork(context)).toBe(false);
    const text = buildInstructions(context);
    expect(text).not.toMatch(DEV_TEXT);
    expect(text).toContain("their changes are live at once");
  });

  test("a git repository thread still gets the PR, CI and merge rules", () => {
    const context = baseContext();
    expect(codeWork(context)).toBe(true);
    const text = buildInstructions(context);
    for (const phrase of [
      "open_pull_request",
      "mark_pr_ready",
      "read_ci_failures",
      "never merge while changes are requested",
      "update_branch",
    ]) {
      expect(text).toContain(phrase);
    }
  });

  test("with no repository picked, a workspace with a git repository keeps the code rules", () => {
    const context = baseContext({
      thread: { ...baseContext().thread, repoFullName: undefined },
    });
    expect(codeWork(context)).toBe(true);
    expect(buildInstructions(context)).toContain("open_pull_request");
  });

  test("a specialist gets its own code rules only for git work", () => {
    const specialist = { leadKey: "handoff" };
    expect(buildInstructions({ ...research(), specialist })).not.toMatch(
      DEV_TEXT
    );
    expect(buildInstructions({ ...baseContext(), specialist })).toContain(
      "never tell a worker to rebase"
    );
  });
});
