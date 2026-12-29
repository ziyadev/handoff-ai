import { describe, expect, test } from "bun:test";
import type { ModelMessage, ToolSet } from "ai";
import { InvalidToolInputError, jsonSchema, NoSuchToolError } from "ai";
import { z } from "zod";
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
  oversizedField,
  prepareHistory,
  refuseInvalidToolCall,
  rewriteToolError,
  sanitizeMessage,
  TOOL_INPUT_STRING_MAX,
  TURN_END_TEXT,
  toolInputJsonSchema,
  turnUsage,
  withoutTurnEnd,
  withTurnState,
} from "../convex/orchestratorHistory";
import { TASK_MAX } from "../convex/threadModel";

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

describe("oversizedField", () => {
  const limitsOf = (schema: z.ZodType) => toolInputJsonSchema(schema);

  test("a field without a declared max gets TOOL_INPUT_STRING_MAX", () => {
    const schema = limitsOf(z.object({ text: z.string() }));
    expect(oversizedField({ text: big(TOOL_INPUT_STRING_MAX) }, schema)).toBe(
      null
    );
    expect(
      oversizedField({ text: big(TOOL_INPUT_STRING_MAX + 1) }, schema)
    ).toEqual({
      path: "text",
      chars: TOOL_INPUT_STRING_MAX + 1,
      max: TOOL_INPUT_STRING_MAX,
    });
  });

  test("a field's zod .max() is its limit, above or below the default", () => {
    const schema = limitsOf(
      z.object({ body: z.string().max(50_000), title: z.string().max(10) })
    );
    expect(oversizedField({ body: big(50_000), title: "ok" }, schema)).toBe(
      null
    );
    expect(oversizedField({ body: big(50_001) }, schema)?.max).toBe(50_000);
    expect(oversizedField({ title: big(11) }, schema)?.path).toBe("title");
  });

  test("limits inside arrays, records, optional fields and unions", () => {
    const schema = limitsOf(
      z.object({
        files: z
          .array(
            z.discriminatedUnion("op", [
              z.object({
                op: z.literal("write"),
                content: z.string().max(20_000),
              }),
              z.object({ op: z.literal("delete"), path: z.string() }),
            ])
          )
          .optional(),
        pages: z.record(z.string(), z.string().max(9000)).optional(),
        nested: z.object({ deep: z.array(z.array(z.string().max(6000))) }),
      })
    );
    const ok = {
      files: [
        { op: "write", content: big(20_000) },
        { op: "delete", path: "a" },
      ],
      pages: { "index.html": big(9000) },
      nested: { deep: [[big(6000)]] },
    };
    expect(oversizedField(ok, schema)).toBe(null);
    expect(
      oversizedField(
        { ...ok, files: [{ op: "write", content: big(20_001) }] },
        schema
      )
    ).toEqual({ path: "files.0.content", chars: 20_001, max: 20_000 });
    expect(
      oversizedField({ ...ok, pages: { "a.html": big(9001) } }, schema)?.path
    ).toBe("pages.a.html");
    expect(
      oversizedField({ ...ok, nested: { deep: [["", big(6001)]] } }, schema)
        ?.path
    ).toBe("nested.deep.0.1");
    // A field the schema doesn't know (or an opaque value) gets the default.
    expect(
      oversizedField(
        { ...ok, extra: { note: big(TOOL_INPUT_STRING_MAX + 1) } },
        schema
      )?.max
    ).toBe(TOOL_INPUT_STRING_MAX);
  });

  test("a string-or-anything union keeps the string's max", () => {
    const schema = limitsOf(
      z.object({ value: z.union([z.string().max(30_000), z.unknown()]) })
    );
    expect(oversizedField({ value: big(30_000) }, schema)).toBe(null);
    expect(oversizedField({ value: { html: big(5000) } }, schema)?.max).toBe(
      TOOL_INPUT_STRING_MAX
    );
  });

  test("recursive schemas ($ref) and plain JSON Schema (MCP tools)", () => {
    interface Node {
      children: Node[];
      text: string;
    }
    const node: z.ZodType<Node> = z.lazy(() =>
      z.object({ text: z.string().max(5000), children: z.array(node) })
    );
    const schema = limitsOf(z.object({ root: node }));
    const tree = (text: string): Node => ({
      text: "a",
      children: [{ text, children: [] }],
    });
    expect(oversizedField({ root: tree(big(5000)) }, schema)).toBe(null);
    expect(oversizedField({ root: tree(big(5001)) }, schema)?.path).toBe(
      "root.children.0.text"
    );
    const mcp = toolInputJsonSchema(
      jsonSchema({
        type: "object",
        properties: { sql: { type: "string", maxLength: 12_000 } },
      })
    );
    expect(oversizedField({ sql: big(12_000) }, mcp)).toBe(null);
    expect(oversizedField({ sql: big(12_001) }, mcp)?.max).toBe(12_000);
  });

  test("no schema: every string gets the default", () => {
    expect(oversizedField(big(TOOL_INPUT_STRING_MAX + 1))?.path).toBe("input");
    expect(oversizedField({ a: [big(TOOL_INPUT_STRING_MAX + 1)] })?.path).toBe(
      "a.0"
    );
  });
});

describe("guardToolInputs", () => {
  const ran: unknown[] = [];
  const tools = {
    post_message: {
      inputSchema: z.object({ text: z.string() }),
      execute(this: { tag?: string }, input: unknown) {
        ran.push([this.tag, input]);
        return { ok: true };
      },
      tag: "bound",
    },
    delegate: {
      inputSchema: z.object({ task: z.string().max(TASK_MAX) }),
      execute: (input: unknown) => {
        ran.push(input);
        return { ok: true };
      },
    },
    unconvertible: {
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

  test("a worker brief may be as long as its schema says (TASK_MAX)", () => {
    ran.length = 0;
    run("delegate", { task: big(10_000) });
    expect(ran).toHaveLength(1);
    const refused = run("delegate", { task: big(TASK_MAX + 1) }) as {
      error: string;
    };
    expect(refused.error).toContain("task is too long");
  });

  test("a schema that can't be read falls back to the default", () => {
    ran.length = 0;
    expect(run("unconvertible", { text: "short" })).toEqual({ ok: true });
    const refused = run("unconvertible", {
      text: big(TOOL_INPUT_STRING_MAX + 1),
    }) as { ok: boolean };
    expect(refused.ok).toBe(false);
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
