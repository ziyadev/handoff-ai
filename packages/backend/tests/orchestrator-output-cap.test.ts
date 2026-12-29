import { expect, test } from "bun:test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import {
  simulateReadableStream,
  streamText,
  tool,
  wrapLanguageModel,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { refuseInvalidToolCallWith } from "../convex/orchestratorHistory";
import {
  MAX_STEP_OUTPUT_TOKENS,
  MIN_STEP_OUTPUT_TOKENS,
  modelMaxOutputTokens,
  orchestratorMaxOutputTokens,
  stepOutputCap,
} from "../convex/orchestratorOutputCap";
import {
  createToolCallCutOffs,
  cutOffToolCallText,
  toolCallCutOffMiddleware,
} from "../convex/toolCallCutOff";

test("the step cap is the model's own max output, within the bounds", () => {
  expect(stepOutputCap(20_000)).toBe(20_000);
  expect(stepOutputCap(128_000)).toBe(MAX_STEP_OUTPUT_TOKENS);
  expect(stepOutputCap(2048)).toBe(MIN_STEP_OUTPUT_TOKENS);
  // Unknown model: today's fixed cap, which every provider accepts.
  expect(stepOutputCap(undefined)).toBe(MIN_STEP_OUTPUT_TOKENS);
  expect(MIN_STEP_OUTPUT_TOKENS).toBe(4096);
});

test("OpenRouter slugs read pi-ai's OpenRouter registry", () => {
  expect(modelMaxOutputTokens("anthropic/claude-opus-5.5", false)).toBe(
    128_000
  );
  expect(modelMaxOutputTokens("z-ai/glm-5.3", false)).toBeGreaterThan(
    MAX_STEP_OUTPUT_TOKENS
  );
  expect(
    orchestratorMaxOutputTokens("anthropic/claude-sonnet-5.5", false)
  ).toBe(MAX_STEP_OUTPUT_TOKENS);
  expect(modelMaxOutputTokens("nobody/unknown-model", false)).toBeUndefined();
  expect(orchestratorMaxOutputTokens("nobody/unknown-model", false)).toBe(
    MIN_STEP_OUTPUT_TOKENS
  );
});

test("gateway slugs read the subscription provider's registry", () => {
  expect(modelMaxOutputTokens("anthropic/claude-sonnet-5-6", true)).toBe(
    128_000
  );
  // OpenRouter-style Claude versions are looked up dashed, as the gateway does.
  expect(modelMaxOutputTokens("anthropic/claude-opus-5.5", true)).toBe(128_000);
  expect(modelMaxOutputTokens("openai-codex/gpt-6.2-sol", true)).toBe(128_000);
  expect(modelMaxOutputTokens("github-copilot/claude-sonnet-5.5", true)).toBe(
    128_000
  );
  expect(orchestratorMaxOutputTokens("anthropic/claude-haiku-5-5", true)).toBe(
    MAX_STEP_OUTPUT_TOKENS
  );
  // Served by the runtime's own Google provider: not in pi-ai, the floor.
  expect(
    orchestratorMaxOutputTokens("google-antigravity/gemini-4-neon", true)
  ).toBe(MIN_STEP_OUTPUT_TOKENS);
  expect(orchestratorMaxOutputTokens("no-slash", true)).toBe(
    MIN_STEP_OUTPUT_TOKENS
  );
});

const usage = (output: number) => ({
  inputTokens: {
    total: 100,
    noCache: 100,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: output, text: output, reasoning: undefined },
});

/** A step that starts a create_app call and hits the output cap inside it. */
const cutOffStep: LanguageModelV4StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "tool-input-start", id: "call-1", toolName: "create_app" },
  {
    type: "tool-input-delta",
    id: "call-1",
    delta: '{"app":{"kind":"custom","html":"<html><body><div>',
  },
  {
    type: "finish",
    finishReason: { unified: "length", raw: "length" },
    usage: usage(32_768),
  },
];

const textStep = (text: string): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  {
    type: "finish",
    finishReason: { unified: "stop", raw: "stop" },
    usage: usage(10),
  },
];

const mockModel = (steps: LanguageModelV4StreamPart[][]) => {
  let call = 0;
  return new MockLanguageModelV4({
    doStream: () => {
      const chunks = steps[Math.min(call, steps.length - 1)] ?? [];
      call += 1;
      return Promise.resolve({ stream: simulateReadableStream({ chunks }) });
    },
  });
};

test("a tool call cut off by the output cap gets a clear tool error", async () => {
  const cutOffs = createToolCallCutOffs();
  let ran = false;
  const result = streamText({
    model: wrapLanguageModel({
      model: mockModel([cutOffStep, textStep("Splitting it into files.")]),
      middleware: toolCallCutOffMiddleware(cutOffs),
    }),
    prompt: "Build me an app",
    maxOutputTokens: 32_768,
    tools: {
      create_app: tool({
        inputSchema: z.object({ app: z.unknown() }),
        execute: () => {
          ran = true;
          return "created";
        },
      }),
    },
    repairToolCall: refuseInvalidToolCallWith(cutOffs),
    stopWhen: () => false,
  });
  await result.consumeStream();
  const steps = await result.steps;

  expect(ran).toBe(false);
  expect(cutOffs.count).toBe(1);
  const errors = steps[0]?.content.filter((part) => part.type === "tool-error");
  expect(errors).toHaveLength(1);
  const message = String(errors?.[0]?.error);
  expect(message).toContain(cutOffToolCallText("create_app", 32_768));
  expect(message).toContain("cut off at 32768 output tokens");
  expect(message).toContain("update_app");
  // The model gets that error and acts on it in the same turn.
  expect(steps).toHaveLength(2);
  expect(await result.text).toBe("Splitting it into files.");
});

test("a finished call in the cut-off step still runs", async () => {
  const cutOffs = createToolCallCutOffs();
  const ran: string[] = [];
  const step: LanguageModelV4StreamPart[] = [
    { type: "stream-start", warnings: [] },
    {
      type: "tool-call",
      toolCallId: "call-0",
      toolName: "update_todos",
      input: '{"items":["build the app"]}',
    },
    ...cutOffStep.slice(1),
  ];
  const result = streamText({
    model: wrapLanguageModel({
      model: mockModel([step, textStep("ok")]),
      middleware: toolCallCutOffMiddleware(cutOffs),
    }),
    prompt: "Build me an app",
    tools: {
      update_todos: tool({
        inputSchema: z.object({ items: z.array(z.string()) }),
        execute: () => {
          ran.push("update_todos");
          return "ok";
        },
      }),
      create_app: tool({
        inputSchema: z.object({ app: z.unknown() }),
        execute: () => {
          ran.push("create_app");
          return "created";
        },
      }),
    },
    repairToolCall: refuseInvalidToolCallWith(cutOffs),
  });
  await result.consumeStream();
  expect(ran).toEqual(["update_todos"]);
  expect(cutOffs.count).toBe(1);
});

test("a reply cut off without a tool call is left as it was", async () => {
  const cutOffs = createToolCallCutOffs();
  const step = textStep("A very long reply");
  const finish = step.at(-1);
  if (finish?.type === "finish") {
    finish.finishReason = { unified: "length", raw: "length" };
  }
  const result = streamText({
    model: wrapLanguageModel({
      model: mockModel([step]),
      middleware: toolCallCutOffMiddleware(cutOffs),
    }),
    prompt: "Write a lot",
  });
  await result.consumeStream();
  expect(await result.finishReason).toBe("length");
  expect(cutOffs.count).toBe(0);
});

test("other tools get a generic hint", () => {
  expect(cutOffToolCallText("post_message", 4096)).toBe(
    "Your post_message call was cut off at 4096 output tokens (the most one step can write), so it did not run. Send less in one call: split the work into several smaller calls."
  );
});
