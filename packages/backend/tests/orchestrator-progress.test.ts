import { describe, expect, test } from "bun:test";
import { createLiveReporter, knownLiveLabel } from "../convex/orchestratorLive";
import {
  activityOf,
  createTurnProgress,
  humanizeToolName,
  REASONING_STEP_MAX,
  REASONING_TURN_MAX,
  tidyReasoning,
  WORK_STEPS_MAX,
} from "../convex/orchestratorProgress";

// The step list people watch while an orchestrator works
// (orchestratorProgress.ts): built from the model stream's own events and
// each tool's own definition, never from what the model says.

const clock = (start = 1000) => {
  let at = start;
  return {
    now: () => at,
    tick: (ms: number) => {
      at += ms;
    },
  };
};

const tools: Record<string, { metadata?: unknown }> = {
  create_app: { metadata: { activity: "Designing the app" } },
  write_app_records: { metadata: { activity: "Saving records" } },
  list_app_templates: {},
};

const labelFor = (name: string, input: unknown) =>
  activityOf(name, tools[name], knownLiveLabel(name, input)?.label);

const QUIET = new Set(["wait"]);

describe("tool labels", () => {
  test("a tool's own label, else its name in words", () => {
    expect(labelFor("create_app", undefined)).toBe("Designing the app");
    // No label declared: the name says it.
    expect(labelFor("list_app_templates", undefined)).toBe(
      "List app templates"
    );
    // A tool nobody listed anywhere still gets a sensible line.
    expect(labelFor("fetch_weatherReport", { city: "Rabat" })).toBe(
      "Fetch weather report"
    );
    expect(humanizeToolName("github__list_pull_requests")).toBe(
      "List pull requests"
    );
    expect(humanizeToolName("")).toBe("Working");
  });

  test("the orchestrator's own tools use their arguments", () => {
    expect(labelFor("delegate", { role: "fixer" })).toBe(
      "Delegating to @fixer"
    );
    expect(labelFor("post_message", { text: "Hi" })).toBe("Writing a message");
  });
});

describe("turn progress", () => {
  test("thinking, tools as they start and end, back-to-back calls folded", () => {
    const time = clock();
    let changes = 0;
    const progress = createTurnProgress({
      labelFor,
      now: time.now,
      quiet: QUIET,
      onChange: () => {
        changes += 1;
      },
    });
    progress.thinking();
    progress.thinking();
    time.tick(4000);
    // The model starts writing create_app's (long) input: shown at once.
    progress.toolInput("c1", "create_app");
    expect(progress.latest()).toEqual({
      label: "Designing the app",
      phase: "tool",
      running: true,
    });
    time.tick(20_000);
    progress.toolStart("c1", "create_app", { app: {} });
    time.tick(500);
    progress.toolEnd("c1", false);
    expect(progress.latest()?.running).toBe(false);
    progress.stepDone();
    progress.thinking();
    time.tick(1000);
    for (const id of ["r1", "r2", "r3"]) {
      progress.toolInput(id, "write_app_records");
      progress.toolStart(id, "write_app_records", { add: [] });
      time.tick(200);
      progress.toolEnd(id, id === "r2");
    }
    progress.toolInput("w", "wait");
    progress.toolStart("w", "wait", { on: "person" });
    const endedAt = progress.finish();
    const work = progress.snapshot();
    expect(work.startedAt).toBe(1000);
    expect(work.total).toBe(4);
    expect(work.steps).toEqual([
      { label: "Thinking", phase: "thinking", startedAt: 1000, endedAt: 5000 },
      {
        label: "Designing the app",
        phase: "tool",
        startedAt: 5000,
        endedAt: 25_500,
        tool: "create_app",
      },
      {
        label: "Thinking",
        phase: "thinking",
        startedAt: 25_500,
        endedAt: 26_500,
      },
      {
        label: "Saving records",
        phase: "tool",
        startedAt: 26_500,
        endedAt,
        count: 3,
        failed: true,
        tool: "write_app_records",
      },
    ]);
    expect(progress.didWork()).toBe(true);
    expect(changes).toBeGreaterThan(5);
    // Nothing moves once the turn ended.
    progress.thinking();
    expect(progress.snapshot().total).toBe(4);
  });

  test("a tool labels itself once it knows what it does", () => {
    const progress = createTurnProgress({ labelFor, quiet: QUIET });
    progress.toolInput("m1", "merge_pull_request");
    expect(progress.latest()?.label).toBe("Merge pull request");
    expect(progress.relabel("Merging feedbackr#20")).toBe(true);
    expect(progress.latest()?.label).toBe("Merging feedbackr#20");
    progress.toolEnd("m1", false);
    expect(progress.relabel("Too late")).toBe(false);
  });

  test("a reply-only turn did no work; long turns keep the newest steps", () => {
    const time = clock();
    const progress = createTurnProgress({
      labelFor,
      now: time.now,
      quiet: QUIET,
    });
    progress.thinking();
    progress.toolInput("p", "post_message");
    expect(progress.latest()).toMatchObject({
      label: "Writing a message",
      phase: "writing",
    });
    expect(progress.didWork()).toBe(false);
    for (let at = 0; at < WORK_STEPS_MAX + 6; at += 1) {
      progress.thinking();
      progress.toolInput(
        `t${at}`,
        at % 2 ? "create_app" : "list_app_templates"
      );
      progress.toolEnd(`t${at}`, false);
    }
    const work = progress.snapshot();
    expect(work.steps).toHaveLength(WORK_STEPS_MAX);
    expect(work.total).toBeGreaterThan(WORK_STEPS_MAX);
  });
});

describe("the reasoning behind each step", () => {
  test("reasoning text joins the step it streamed in, in order", () => {
    const progress = createTurnProgress({ labelFor, quiet: QUIET });
    progress.chunk({ type: "reasoning-delta", text: "The person wants " });
    progress.chunk({ type: "reasoning-delta", text: "a gym app.\n\n\n\n" });
    progress.chunk({ type: "reasoning-delta", text: "Fields first." });
    progress.chunk({
      type: "tool-input-start",
      id: "c1",
      toolName: "create_app",
    });
    progress.toolEnd("c1", false);
    progress.stepDone();
    // A signature-only (encrypted) delta: a step, but nothing to read.
    progress.chunk({ type: "reasoning-delta", text: "" });
    progress.chunk({
      type: "tool-input-start",
      id: "w1",
      toolName: "write_app_records",
    });
    progress.toolEnd("w1", false);
    const { steps } = progress.snapshot();
    expect(steps.map((step) => [step.label, step.reasoning])).toEqual([
      ["Thinking", "The person wants a gym app.\n\nFields first."],
      ["Designing the app", undefined],
      ["Thinking", undefined],
      ["Saving records", undefined],
    ]);
  });

  test("a provider that sends no reasoning leaves no trace", () => {
    const progress = createTurnProgress({ labelFor, quiet: QUIET });
    progress.chunk({ type: "text-delta", text: "On it." });
    progress.chunk({
      type: "tool-input-start",
      id: "c1",
      toolName: "create_app",
    });
    progress.toolEnd("c1", false);
    const { steps } = progress.snapshot();
    expect(steps.some((step) => "reasoning" in step)).toBe(false);
  });

  test("reasoning while a tool runs belongs to that step", () => {
    const progress = createTurnProgress({ labelFor, quiet: QUIET });
    progress.toolInput("c1", "create_app");
    progress.thinking("Checking the result.");
    expect(progress.snapshot().steps).toMatchObject([
      { label: "Designing the app", reasoning: "Checking the result." },
    ]);
  });

  test("bounded: per step while it streams, and per turn, newest first", () => {
    const progress = createTurnProgress({ labelFor, quiet: QUIET });
    // One long think, streamed in many deltas.
    for (let at = 0; at < 500; at += 1) {
      progress.thinking("0123456789 ");
    }
    const [first] = progress.snapshot().steps;
    expect(first?.reasoning?.length).toBeLessThanOrEqual(REASONING_STEP_MAX);
    expect(first?.reasoning?.endsWith("…")).toBe(true);
    // Many steps that each think a lot: the turn keeps the newest.
    for (let at = 0; at < 6; at += 1) {
      progress.toolInput(`t${at}`, "create_app");
      progress.toolEnd(`t${at}`, false);
      progress.stepDone();
      progress.thinking(`step ${at} `.repeat(600));
    }
    const { steps } = progress.snapshot();
    const total = steps.reduce(
      (sum, step) => sum + (step.reasoning?.length ?? 0),
      0
    );
    expect(total).toBeLessThanOrEqual(REASONING_TURN_MAX);
    expect(steps.at(-1)?.reasoning?.startsWith("step 5")).toBe(true);
    expect(steps[0]?.reasoning).toBeUndefined();
  });

  test("tidy: trimmed, no runs of blank lines, cut ends in an ellipsis", () => {
    expect(tidyReasoning("  a  \n\n\n\nb \n", 100)).toBe("a\n\nb");
    expect(tidyReasoning("   ", 100)).toBe("");
    expect(tidyReasoning("abcdef", 4)).toBe("abc…");
    expect(tidyReasoning("abc", 100, true)).toBe("abc…");
  });
});

describe("live writes carry the steps", () => {
  test("each throttled write sends the newest snapshot", async () => {
    const time = clock();
    const progress = createTurnProgress({
      labelFor,
      now: time.now,
      quiet: QUIET,
    });
    const writes: { label: string; steps: number }[] = [];
    const live = createLiveReporter({
      now: time.now,
      sleep: (ms) => {
        time.tick(ms);
        return Promise.resolve();
      },
      snapshot: () => progress.snapshot(),
      write: (step, work) => {
        writes.push({ label: step.label, steps: work?.steps.length ?? 0 });
        return Promise.resolve();
      },
    });
    progress.thinking();
    live.report("thinking", "Thinking");
    progress.toolInput("c1", "create_app");
    live.report("tool", "Designing the app");
    await live.settle();
    expect(writes.at(-1)).toEqual({ label: "Designing the app", steps: 2 });
  });
});

/** A model that thinks, calls create_app, then answers (two model steps). */
const appModel = () => {
  let calls = 0;
  const finish = (reason: string) => ({
    type: "finish",
    finishReason: reason,
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  });
  return {
    specificationVersion: "v2" as const,
    provider: "fake",
    modelId: "app",
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error("stream only")),
    doStream: () => {
      calls += 1;
      const parts: Record<string, unknown>[] =
        calls === 1
          ? [
              { type: "stream-start", warnings: [] },
              { type: "reasoning-start", id: "r" },
              { type: "reasoning-delta", id: "r", delta: "Fields, pages. " },
              { type: "reasoning-delta", id: "r", delta: "Layout." },
              { type: "reasoning-end", id: "r" },
              {
                type: "tool-input-start",
                id: "call_1",
                toolName: "create_app",
              },
              { type: "tool-input-delta", id: "call_1", delta: '{"name":' },
              { type: "tool-input-delta", id: "call_1", delta: '"Gym"}' },
              { type: "tool-input-end", id: "call_1" },
              {
                type: "tool-call",
                toolCallId: "call_1",
                toolName: "create_app",
                input: '{"name":"Gym"}',
              },
              finish("tool-calls"),
            ]
          : [
              { type: "stream-start", warnings: [] },
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: "Your app is ready." },
              { type: "text-end", id: "t" },
              finish("stop"),
            ];
      return Promise.resolve({
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) {
              controller.enqueue(part);
            }
            controller.close();
          },
        }),
      });
    },
  };
};

describe("from a real model stream", () => {
  test("streamText's events become the steps, labelled by the tool's definition", async () => {
    Object.assign(globalThis, { AI_SDK_LOG_WARNINGS: false });
    const { isStepCount, streamText, tool } = await import("ai");
    const { z } = await import("zod");
    const appTools = {
      create_app: tool({
        description: "Build an app",
        inputSchema: z.object({ name: z.string() }),
        metadata: { activity: "Designing the app" },
        execute: () => Promise.resolve({ ok: true }),
      }),
    };
    const progress = createTurnProgress({
      labelFor: (name, input) =>
        activityOf(
          name,
          (appTools as Record<string, { metadata?: unknown }>)[name],
          knownLiveLabel(name, input)?.label
        ),
      quiet: QUIET,
    });
    const result = streamText({
      model: appModel() as never,
      prompt: "Make me a gym app",
      tools: appTools,
      stopWhen: isStepCount(3),
      onChunk: ({ chunk }) => progress.chunk(chunk as never),
      onToolExecutionStart: progress.onToolExecutionStart as never,
      onToolExecutionEnd: progress.onToolExecutionEnd as never,
      onStepFinish: () => progress.stepDone(),
    });
    await result.consumeStream();
    progress.finish();
    expect(progress.snapshot().steps.map((step) => step.label)).toEqual([
      "Thinking",
      "Designing the app",
      "Writing",
    ]);
    expect(progress.snapshot().steps.every((step) => step.endedAt)).toBe(true);
    // The model's thinking, as the stream carried it, is on its step.
    expect(progress.snapshot().steps[0]?.reasoning).toBe(
      "Fields, pages. Layout."
    );
    expect(progress.didWork()).toBe(true);
  });
});
