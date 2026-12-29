import { describe, expect, test } from "bun:test";
import type { ModelMessage, ToolSet } from "ai";
import { InvalidToolInputError, NoSuchToolError } from "ai";
import {
  alternateTurns,
  cacheableInstructions,
  clipTurnMessages,
  createHistoryContextHandler,
  fitHistoryBudget,
  guardToolInputs,
  HISTORY_PART_MAX,
  invalidToolInputText,
  messagesChars,
  ORCHESTRATOR_TEMPERATURE,
  openRouterModelSettings,
  orchestratorTemperature,
  prepareHistory,
  refuseInvalidToolCall,
  rewriteToolError,
  sanitizeMessage,
  TOOL_INPUT_STRING_MAX,
  TURN_END_TEXT,
  turnUsage,
  withoutTurnEnd,
  withTurnState,
} from "../convex/orchestratorHistory";

// Replayed orchestrator history (convex/orchestratorHistory.ts): degenerate
// model output must not reach later prompts verbatim.

const big = (size: number) => "x".repeat(size);
const details = { openrouter: { reasoning_details: [{ text: big(5000) }] } };

const assistantWithCall = (input: unknown): ModelMessage => ({
  role: "assistant",
  content: [
    { type: "reasoning", text: big(50_000), providerOptions: details },
    {
      type: "tool-call",
      toolCallId: "c1",
      toolName: "post_message",
      input,
      providerOptions: details,
    },
  ],
});

const toolResult = (value: string, type = "error-text"): ModelMessage =>
  ({
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "c1",
        toolName: "request_approval",
        output: { type, value },
        providerOptions: details,
      },
    ],
  }) as ModelMessage;

const user = (text: string): ModelMessage => ({ role: "user", content: text });

const partsOf = (message: { content: unknown } | null) =>
  (Array.isArray(message?.content) ? message.content : []) as Record<
    string,
    unknown
  >[];
const firstPart = (message: { content: unknown } | null) =>
  partsOf(message).at(0) ?? {};

describe("sanitizeMessage", () => {
  test("drops reasoning and reasoning_details, clips a huge call input", () => {
    const message = sanitizeMessage(assistantWithCall({ text: big(26_000) }), {
      dropReasoning: true,
    });
    expect(message).not.toBeNull();
    const parts = (message?.content ?? []) as Record<string, unknown>[];
    expect(parts.map((part) => part.type)).toEqual(["tool-call"]);
    expect(parts[0]?.providerOptions).toBeUndefined();
    const size = JSON.stringify(parts[0]?.input).length;
    expect(size).toBeLessThan(HISTORY_PART_MAX + 100);
    expect(JSON.stringify(parts[0]?.input)).toContain("…[clipped");
  });

  test("keeps reasoning when asked (the current turn)", () => {
    const message = sanitizeMessage(assistantWithCall({ text: "hi" }), {
      dropReasoning: false,
    });
    const parts = (message?.content ?? []) as Record<string, unknown>[];
    expect(parts.map((part) => part.type)).toEqual(["reasoning", "tool-call"]);
    expect(parts[1]?.input).toEqual({ text: "hi" });
  });

  test("clips a raw-string (unparsed) call input", () => {
    const message = sanitizeMessage(assistantWithCall(big(265_000)), {
      dropReasoning: true,
    });
    const parts = (message?.content ?? []) as Record<string, unknown>[];
    expect(typeof parts[0]?.input).toBe("string");
    expect(String(parts[0]?.input)).toEndWith("…[clipped 256 KB]");
  });

  test("rewrites an invalid-input error that echoes the raw input", () => {
    const echo = `AI_InvalidToolInputError: Invalid input for tool request_approval: AI_JSONParseError: JSON parsing failed: Text: {"detail": "${big(265_000)}\nError message: SyntaxError: Unterminated string in JSON`;
    const message = sanitizeMessage(toolResult(echo), { dropReasoning: true });
    const part = firstPart(message);
    expect(part?.output).toEqual({
      type: "error-text",
      value: invalidToolInputText("request_approval"),
    });
    expect(part?.providerOptions).toBeUndefined();
  });

  test("clips a large ordinary result and a large JSON result", () => {
    const text = sanitizeMessage(toolResult(big(20_000), "text"), {
      dropReasoning: true,
    });
    const textPart = firstPart(text);
    expect(JSON.stringify(textPart?.output).length).toBeLessThan(
      HISTORY_PART_MAX + 100
    );
    const json = sanitizeMessage(
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "thread_state",
            output: { type: "json", value: { state: big(10_000) } },
          },
        ],
      },
      { dropReasoning: true }
    );
    const jsonPart = firstPart(json);
    expect(jsonPart.output).toMatchObject({ type: "text" });
  });

  test("an assistant message with only reasoning is dropped", () => {
    expect(
      sanitizeMessage(
        { role: "assistant", content: [{ type: "reasoning", text: "hmm" }] },
        { dropReasoning: true }
      )
    ).toBeNull();
  });

  test("leaves small messages untouched", () => {
    const small = toolResult('{"ok":true}', "text");
    const out = sanitizeMessage(small, { dropReasoning: false });
    expect(out).toEqual(small);
  });
});

describe("rewriteToolError", () => {
  test("strips our repair prefix and keeps other errors", () => {
    expect(
      rewriteToolError(
        "wait",
        "Error repairing tool call: Invalid arguments for wait (could not parse). Call it again with valid, short JSON."
      )
    ).toBe(invalidToolInputText("wait"));
    expect(rewriteToolError("wait", "Not found")).toBe("Not found");
  });

  test("schema failures say so", () => {
    expect(
      rewriteToolError(
        "post_message",
        "Invalid input for tool post_message: Type validation failed: Value: {}"
      )
    ).toBe(invalidToolInputText("post_message", false));
  });
});

describe("fitHistoryBudget", () => {
  const turn = (n: number, size: number): ModelMessage[] => [
    user(`turn ${n}`),
    assistantWithCall({ text: big(size) }),
    toolResult("ok", "text"),
  ];

  test("drops the oldest turns first and starts at a user message", () => {
    const messages = [...turn(1, 2000), ...turn(2, 2000), ...turn(3, 2000)];
    const sanitized = prepareHistory(messages, 1_000_000);
    const turnSize = messagesChars(sanitized.slice(0, 3));
    const kept = fitHistoryBudget(sanitized, turnSize * 2 + 10);
    expect(kept).toHaveLength(6);
    expect(kept[0]).toEqual(user("turn 2"));
  });

  test("a partial turn at the cut is dropped, not replayed headless", () => {
    const messages = [...turn(1, 100), ...turn(2, 100)];
    const lastTurn = messagesChars(messages.slice(3));
    const kept = fitHistoryBudget(messages, lastTurn + 50);
    expect(kept[0]?.role).toBe("user");
    expect(kept).toHaveLength(3);
  });

  test("prepareHistory shrinks a poisoned history below the budget", () => {
    const poisoned = [
      user("go"),
      assistantWithCall(big(265_000)),
      toolResult(
        `Invalid input for tool request_approval: JSON parsing failed: Text: ${big(265_000)}`
      ),
      ...turn(2, 100),
    ];
    const before = messagesChars(poisoned);
    const after = messagesChars(prepareHistory(poisoned));
    expect(before).toBeGreaterThan(500_000);
    expect(after).toBeLessThan(10_000);
  });
});

describe("clipTurnMessages", () => {
  test("clips only this turn's steps and keeps their reasoning", () => {
    const history = [user("old")];
    const current = [user("now"), assistantWithCall(big(30_000))];
    const out = clipTurnMessages([...history, ...current], history.length);
    expect(out).toBeDefined();
    const parts = out?.[2]?.content as Record<string, unknown>[];
    expect(parts[0]?.type).toBe("reasoning");
    expect(String(parts[1]?.input).length).toBeLessThan(HISTORY_PART_MAX + 50);
    expect(clipTurnMessages(history, 0)).toBeUndefined();
  });
});

describe("read tool results", () => {
  const diffResult = (value: string): ModelMessage =>
    ({
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "d1",
          toolName: "read_diff",
          output: { type: "text", value },
        },
      ],
    }) as ModelMessage;
  const outputOf = (message: ModelMessage | null | undefined) =>
    String((firstPart(message ?? null).output as { value: unknown }).value);

  test("a 10,000-char read_diff reaches the model whole in its turn, clipped when replayed", () => {
    const diff = big(10_000);
    const current = [user("now"), diffResult(diff)];
    const sameTurn = clipTurnMessages([user("old"), ...current], 1);
    expect(outputOf(sameTurn?.[2] ?? current[1])).toBe(diff);

    const replayed = prepareHistory([user("then"), diffResult(diff)]);
    expect(outputOf(replayed[1]).length).toBeLessThan(HISTORY_PART_MAX + 50);
  });

  test("other tools keep the history clip in their own turn", () => {
    const out = clipTurnMessages(
      [user("now"), toolResult(big(10_000), "text")],
      0
    );
    expect(outputOf(out?.[1]).length).toBeLessThan(HISTORY_PART_MAX + 50);
  });
});

describe("refuseInvalidToolCall", () => {
  const call = (toolName: string) => ({
    toolCallId: "c1",
    toolName,
    input: big(100_000),
  });
  const base = {
    instructions: undefined,
    system: undefined,
    messages: [],
    tools: {},
    inputSchema: () => Promise.resolve({}),
  };

  test("rejects with a short message, never the raw input", async () => {
    const error = new InvalidToolInputError({
      toolName: "request_approval",
      toolInput: big(100_000),
      cause: new Error("JSON parsing failed: Unterminated string"),
    });
    const result = refuseInvalidToolCall({
      ...base,
      toolCall: call("request_approval") as never,
      error,
    });
    await expect(result).rejects.toThrow(
      invalidToolInputText("request_approval")
    );
  });

  test("unknown tools get a short line too", async () => {
    const error = new NoSuchToolError({ toolName: "nope", availableTools: [] });
    await expect(
      refuseInvalidToolCall({ ...base, toolCall: call("nope") as never, error })
    ).rejects.toThrow("Unknown tool nope");
  });
});

describe("guardToolInputs", () => {
  const ran: unknown[] = [];
  const tools = {
    post_message: {
      inputSchema: {},
      execute(this: { tag?: string }, input: unknown) {
        ran.push([this.tag, input]);
        return { ok: true };
      },
      tag: "bound",
    },
    delegate: {
      inputSchema: {},
      execute: (input: unknown) => {
        ran.push(input);
        return { ok: true };
      },
    },
  } as unknown as ToolSet;
  const guarded = guardToolInputs(tools);
  const run = (name: string, input: unknown) =>
    (
      guarded[name] as unknown as {
        execute: (input: unknown, options: unknown) => unknown;
      }
    ).execute(input, {});

  test("refuses an oversized field with a short error", () => {
    const result = run("post_message", {
      text: big(TOOL_INPUT_STRING_MAX + 1),
    }) as { ok: boolean; error: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("text is too long");
    expect(result.error.length).toBeLessThan(200);
  });

  test("passes normal input through, keeping `this`", () => {
    ran.length = 0;
    expect(run("post_message", { text: "hi" })).toEqual({ ok: true });
    expect(ran).toEqual([["bound", { text: "hi" }]]);
  });

  test("a worker brief may be long (TASK_MAX)", () => {
    ran.length = 0;
    run("delegate", { task: big(10_000) });
    expect(ran).toHaveLength(1);
  });
});

describe("model settings", () => {
  test("GLM reasons at low effort; Claude gets prompt caching", () => {
    expect(openRouterModelSettings("z-ai/glm-5.3")).toEqual({
      reasoning: { effort: "low" },
    });
    expect(openRouterModelSettings("anthropic/claude-haiku-5.5")).toEqual({
      cache_control: { type: "ephemeral" },
    });
  });

  test("Claude gets no temperature (its endpoints don't support it)", () => {
    expect(orchestratorTemperature("z-ai/glm-5.3")).toBe(
      ORCHESTRATOR_TEMPERATURE
    );
    expect(
      orchestratorTemperature("anthropic/claude-opus-5.5")
    ).toBeUndefined();
  });

  test("Claude's static prompt gets a cache breakpoint; others stay plain", () => {
    const text = "static instructions";
    expect(cacheableInstructions(text, "z-ai/glm-5.3")).toBe(text);
    expect(cacheableInstructions(text, "anthropic/claude-opus-5.5")).toEqual([
      {
        role: "system",
        content: text,
        providerOptions: {
          openrouter: { cacheControl: { type: "ephemeral" } },
        },
      },
    ]);
  });
});

describe("per-turn thread state", () => {
  const history: ModelMessage[] = [
    { role: "user", content: "New events: earlier" },
    { role: "assistant", content: [{ type: "text", text: "ok" }] },
  ];

  test("goes in front of the prompt, after the history, never stored", async () => {
    const handler = createHistoryContextHandler(undefined, () => "STATE");
    const prompt: ModelMessage = { role: "user", content: "New events: now" };
    const sent = await handler({} as never, {
      allMessages: [],
      search: [],
      recent: history,
      inputMessages: [],
      inputPrompt: [prompt],
      existingResponses: [],
      userId: undefined,
      threadId: "t",
    });
    expect(sent.slice(0, 2)).toEqual(history);
    expect(sent[2]).toEqual({
      role: "user",
      content: "STATE\n\nNew events: now",
    });
    // The stored prompt (what the agent saves) is untouched.
    expect(prompt.content).toBe("New events: now");
  });

  test("array content gets a leading text part; no prompt gets its own message", () => {
    expect(
      withTurnState(
        [{ role: "user", content: [{ type: "text", text: "events" }] }],
        "STATE"
      )
    ).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "STATE\n\n" },
          { type: "text", text: "events" },
        ],
      },
    ]);
    expect(withTurnState([], "STATE")).toEqual([
      { role: "user", content: "STATE" },
    ]);
    expect(withTurnState(history, undefined)).toEqual(history);
  });
});

describe("turnUsage", () => {
  test("sums tokens and keeps the largest step", () => {
    const usage = (input: number, cached: number) => ({
      usage: {
        inputTokens: input,
        inputTokenDetails: {
          noCacheTokens: input - cached,
          cacheReadTokens: cached,
          cacheWriteTokens: 0,
        },
        outputTokens: 10,
        outputTokenDetails: { textTokens: 5, reasoningTokens: 5 },
        totalTokens: input + 10,
      },
    });
    expect(turnUsage([usage(100, 0), usage(300, 200)])).toEqual({
      steps: 2,
      inputTokens: 400,
      cachedInputTokens: 200,
      outputTokens: 20,
      reasoningTokens: 10,
      maxStepInputTokens: 300,
    });
  });
});

describe("turns take turns (follow-ups on Claude with thinking)", () => {
  // A past turn ends on a tool call (every turn ends with `wait`) and its
  // thinking isn't replayed: sent as is, the next prompt right after the
  // tool result reads as still answering that call, and Claude refuses
  // every follow-up with a 400 ("a final `assistant` message must start
  // with a thinking block").
  const pastTurn: ModelMessage[] = [
    { role: "user", content: "New events: hi" },
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "w1",
          toolName: "wait",
          input: { on: "person", reason: "their reply" },
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "w1",
          toolName: "wait",
          output: { type: "json", value: { ok: true } },
        },
      ],
    },
  ];
  const roles = (messages: readonly ModelMessage[]) =>
    messages.map((message) => message.role).join(",");

  test("a past turn that ended on a tool result is closed before the next prompt", async () => {
    const handler = createHistoryContextHandler(undefined, () => "STATE");
    const sent = await handler({} as never, {
      allMessages: [],
      search: [],
      recent: pastTurn,
      inputMessages: [],
      inputPrompt: [{ role: "user", content: "New events: follow-up" }],
      existingResponses: [],
      userId: undefined,
      threadId: "t",
    });
    expect(roles(sent)).toBe("user,assistant,tool,assistant,user");
    expect(sent[3]).toEqual({
      role: "assistant",
      content: [{ type: "text", text: TURN_END_TEXT }],
    });
  });

  test("a failed turn's prompt, stored again by its retry, is sent once", () => {
    const again: ModelMessage = { role: "user", content: "New events: tim?" };
    const sent = alternateTurns([
      ...pastTurn,
      again,
      again,
      { role: "user", content: "STATE\n\nNew events: tim?" },
    ]);
    expect(roles(sent)).toBe("user,assistant,tool,assistant,user");
    expect(sent.at(-1)?.content).toEqual([
      { type: "text", text: "New events: tim?" },
      { type: "text", text: "STATE\n\nNew events: tim?" },
    ]);
  });

  test("a turn's own tool loop and a plain reply are left alone", () => {
    const plain: ModelMessage[] = [
      { role: "user", content: "a" },
      { role: "assistant", content: [{ type: "text", text: "b" }] },
      { role: "user", content: "c" },
    ];
    expect(alternateTurns(plain)).toEqual(plain);
    expect(alternateTurns(pastTurn)).toEqual(pastTurn);
  });

  test("the closing line is never posted as a reply", () => {
    expect(withoutTurnEnd(`${TURN_END_TEXT}`)).toBe("");
    expect(withoutTurnEnd(`Sure. ${TURN_END_TEXT}`)).toBe("Sure.");
    expect(withoutTurnEnd(" Sure. ")).toBe(" Sure. ");
  });
});
