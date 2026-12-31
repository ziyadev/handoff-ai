import { expect, test } from "bun:test";
import type {
  LanguageModelV4Prompt,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import type { ModelMessage } from "ai";
import {
  simulateReadableStream,
  streamText,
  tool,
  wrapLanguageModel,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import type { ModelRequest } from "../convex/contextBreakdown";
import {
  CONTEXT_CATEGORIES,
  contextBreakdown,
  measureRequest,
  requestCaptureMiddleware,
  requestChars,
  roundToTotal,
  toolCallHint,
  toolDisplayName,
  toolGroupOf,
} from "../convex/contextBreakdown";
import {
  COMPACTION_SUMMARY_PREFIX,
  summaryMessage,
} from "../convex/contextCompaction";
import { createHistoryContextHandler } from "../convex/orchestratorHistory";

const STATE = "## Thread state\nTimeline: asked for prices.\nMemory: none.";
const PAGE = `- Page URL: https://shop.test/aisle?aisle=1\n${"- item: oat flour, rye, spelt\n".repeat(200)}`;

/** Every char of the request, measured without the module's own walk. */
const independentTotal = (sent: ModelRequest): number =>
  sent.prompt.reduce(
    (sum, message) => sum + JSON.stringify(message).length,
    0
  ) +
  (sent.tools ?? []).reduce(
    (sum, item) => sum + JSON.stringify(item).length,
    0
  );

const sumOf = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

const requestOf = (prompt: LanguageModelV4Prompt): ModelRequest => ({
  prompt,
  tools: [
    {
      type: "function",
      name: "browser_snapshot",
      description: "Read the page.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "post_message",
      description: "Say something in the chat.",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
    },
  ],
});

const fullPrompt: LanguageModelV4Prompt = [
  { role: "system", content: "You are the lead. Use your tools." },
  {
    role: "user",
    content: [
      {
        type: "text",
        text: `${COMPACTION_SUMMARY_PREFIX}## Goal\nread the shop\n</summary>`,
      },
    ],
  },
  { role: "user", content: [{ type: "text", text: "Price the flour aisle" }] },
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "I should open the page." },
      {
        type: "tool-call",
        toolCallId: "c1",
        toolName: "browser_navigate",
        input: { url: "https://shop.test/aisle?aisle=1" },
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "c1",
        toolName: "browser_navigate",
        output: { type: "text", value: PAGE },
      },
    ],
  },
  {
    role: "assistant",
    content: [{ type: "text", text: "Oat flour is 3 dollars." }],
  },
  {
    role: "user",
    content: [
      { type: "text", text: `${STATE}\n\nAnd the rye? "quoted" \\ too` },
      {
        type: "file",
        mediaType: "image/png",
        data: { type: "data", data: "iVBORw0KGgoAAAANSUhEUgAAAAE=" },
      },
    ],
  },
];

test("every char of the request goes to exactly one category", () => {
  const sent = requestOf(fullPrompt);
  const measured = measureRequest(sent, { state: STATE });
  const chars = sumOf(
    CONTEXT_CATEGORIES.map((key) => measured.categories[key].chars)
  );
  expect(chars).toBe(measured.requestChars);
  expect(measured.requestChars).toBe(independentTotal(sent));
  for (const key of CONTEXT_CATEGORIES) {
    expect(measured.categories[key].chars).toBeGreaterThan(0);
    expect(measured.categories[key].tokens).toBeGreaterThan(0);
  }
  expect(measured.summarized).toBe(true);
  expect(measured.messageCount).toBe(fullPrompt.length);
  expect(measured.toolCount).toBe(2);
  // The state's own chars, apart from the prompt it rides in front of.
  expect(measured.categories.state.chars).toBe(
    JSON.stringify(STATE).length - 2
  );
  expect(measured.toolResults[0]?.label).toBe("browser navigate · shop.test");
});

test("binary file data counts as the base64 a provider gets", () => {
  const bytes = new Uint8Array(30);
  const withBytes = measureRequest({
    prompt: [
      {
        role: "user",
        content: [
          {
            type: "file",
            mediaType: "image/png",
            data: { type: "data", data: bytes },
          },
        ],
      },
    ],
  });
  const asBase64 = measureRequest({
    prompt: [
      {
        role: "user",
        content: [
          {
            type: "file",
            mediaType: "image/png",
            data: { type: "data", data: "A".repeat(40) },
          },
        ],
      },
    ],
  });
  expect(withBytes.requestChars).toBe(asBase64.requestChars);
  expect(withBytes.categories.files.chars).toBe(withBytes.requestChars);
  expect(requestChars(bytes)).toBe(42);
});

test("categories add up to the provider's input tokens when it reported them", () => {
  const measured = measureRequest(requestOf(fullPrompt), { state: STATE });
  const options = {
    compactThreshold: 50_000,
    contextWindow: 200_000,
    outputReserve: 32_768,
  };
  const estimate = sumOf(
    CONTEXT_CATEGORIES.map((key) => measured.categories[key].tokens)
  );
  // A real count: the provider's tokenizer, message wrappers included.
  const counted = Math.round(estimate * 1.37);
  const reported = contextBreakdown(measured, {
    ...options,
    inputTokens: counted,
  });
  expect(reported.estimated).toBe(false);
  expect(reported.totalTokens).toBe(counted);
  expect(sumOf(reported.categories.map((item) => item.tokens))).toBe(counted);
  const results = reported.categories.find(
    (item) => item.key === "toolResults"
  );
  expect(sumOf(reported.toolGroups.map((item) => item.tokens))).toBe(
    results?.tokens ?? -1
  );
  expect(reported.toolGroups[0]).toMatchObject({ group: "browser", count: 1 });
  expect(reported.compactAtTokens).toBeGreaterThan(50_000);

  const estimated = contextBreakdown(measured, options);
  expect(estimated.estimated).toBe(true);
  expect(sumOf(estimated.categories.map((item) => item.tokens))).toBe(
    estimated.totalTokens
  );
  expect(estimated.totalTokens).toBe(
    sumOf(CONTEXT_CATEGORIES.map((key) => measured.categories[key].tokens))
  );
  expect(estimated.categories.map((item) => item.key)).toEqual([
    ...CONTEXT_CATEGORIES,
  ]);
});

test("a count far from the estimate isn't trusted", () => {
  const measured = measureRequest(requestOf(fullPrompt), { state: STATE });
  const breakdown = contextBreakdown(measured, {
    compactThreshold: 50_000,
    contextWindow: 200_000,
    outputReserve: 32_768,
    // A gateway's placeholder usage.
    inputTokens: 100,
  });
  expect(breakdown.estimated).toBe(true);
  expect(breakdown.totalTokens).toBeGreaterThan(1000);
});

test("rounding keeps the total", () => {
  expect(sumOf(roundToTotal([1.4, 1.4, 1.2], 4))).toBe(4);
  expect(roundToTotal([0, 0], 0)).toEqual([0, 0]);
});

test("tool groups, names and hints", () => {
  expect(toolGroupOf("browser_snapshot")).toBe("browser");
  expect(toolGroupOf("read_file")).toBe("files");
  expect(toolGroupOf("update_app")).toBe("apps");
  expect(toolGroupOf("read_worker_report")).toBe("tasks");
  expect(toolGroupOf("mcp__github__list_issues")).toBe("integrations");
  expect(toolGroupOf("wait")).toBe("other");
  expect(toolDisplayName("mcp__github__list_issues")).toBe(
    "github list issues"
  );
  expect(toolCallHint({ url: "https://x.com/home" })).toBe("x.com");
  expect(toolCallHint({ path: "src/app.ts" })).toBe("src/app.ts");
  expect(toolCallHint({}, "- Page URL: http://127.0.0.1:8080/a")).toBe(
    "127.0.0.1:8080"
  );
  expect(toolCallHint({})).toBeUndefined();
});

const usage = {
  inputTokens: {
    total: 4321,
    noCache: 4321,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

const steps: LanguageModelV4StreamPart[][] = [
  [
    { type: "stream-start", warnings: [] },
    {
      type: "tool-call",
      toolCallId: "snap-1",
      toolName: "browser_snapshot",
      input: "{}",
    },
    {
      type: "finish",
      finishReason: { unified: "tool-calls", raw: "tool_calls" },
      usage,
    },
  ],
  [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Rye is 4 dollars." },
    { type: "text-end", id: "t" },
    {
      type: "finish",
      finishReason: { unified: "stop", raw: "stop" },
      usage,
    },
  ],
];

test("measured from the request the turn really sends", async () => {
  // The turn's own context hook: compacted memory (summary + history), the
  // state in front of the prompt, then the AI SDK's request as sent.
  const handler = createHistoryContextHandler(
    undefined,
    () => STATE,
    () =>
      Promise.resolve({
        fetchedChars: 0,
        history: [
          summaryMessage("## Goal\nprice the shop"),
          { role: "user", content: "Price the flour aisle" },
          { role: "assistant", content: "On it." },
        ] satisfies ModelMessage[],
      })
  );
  const messages = await handler({} as never, {
    search: [],
    recent: [],
    inputMessages: [],
    inputPrompt: [{ role: "user", content: "And the rye?" }],
    existingResponses: [],
    userId: undefined,
    threadId: undefined,
  });
  const captured: ModelRequest[] = [];
  let call = 0;
  const model = wrapLanguageModel({
    model: new MockLanguageModelV4({
      doStream: () => {
        const chunks = steps[Math.min(call, steps.length - 1)] ?? [];
        call += 1;
        return Promise.resolve({ stream: simulateReadableStream({ chunks }) });
      },
    }),
    middleware: [requestCaptureMiddleware((sent) => captured.push(sent))],
  });
  const result = streamText({
    model,
    system: "You are the lead.",
    messages,
    tools: {
      browser_snapshot: tool({
        description: "Read the page.",
        inputSchema: z.object({}),
        execute: () => PAGE,
      }),
    },
    stopWhen: ({ steps: done }) => done.length >= 2,
  });
  await result.consumeStream();
  expect(captured).toHaveLength(2);
  const [first, second] = captured.map((sent) => ({
    sent,
    measured: measureRequest(sent, { state: STATE }),
  }));
  for (const item of [first, second]) {
    if (!item) {
      throw new Error("a request was not captured");
    }
    expect(
      sumOf(
        CONTEXT_CATEGORIES.map((key) => item.measured.categories[key].chars)
      )
    ).toBe(independentTotal(item.sent));
    expect(item.measured.categories.state.tokens).toBeGreaterThan(0);
    expect(item.measured.categories.summary.tokens).toBeGreaterThan(0);
    expect(item.measured.categories.system.tokens).toBeGreaterThan(0);
    expect(item.measured.categories.tools.tokens).toBeGreaterThan(0);
  }
  expect(first?.measured.categories.toolResults.tokens).toBe(0);
  expect(second?.measured.categories.toolResults.tokens).toBeGreaterThan(400);
  expect(second?.measured.categories.toolCalls.tokens).toBeGreaterThan(0);
  expect(second?.measured.toolResults[0]?.label).toBe(
    "browser snapshot · shop.test"
  );
});
