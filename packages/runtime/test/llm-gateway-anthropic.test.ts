import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { serve } from "bun";
import {
  createLlmGateway,
  retryAfterSeconds,
  THINKING_HEADROOM_TOKENS,
} from "../src/local/llm-gateway.ts";

// The gateway over pi-ai's real Anthropic provider, signed in with a Claude
// subscription (OAuth) token, against a stand-in Anthropic API on localhost:
// what request a subscription turn sends (Claude Code identity, effort,
// thinking room) and what each way it can fail answers with, so the
// orchestrator can say why (orchestratorAgent.classifyModelError).

const SECRET = "test-secret";
const ORCHESTRATOR_MAX_TOKENS = 4096;
const HOUR_S = 3600;

type Answer = () => Response;
type SseEvent = [string, Record<string, unknown>];

let answer: Answer = () => new Response("unset", { status: 500 });
let seen: { body: Record<string, unknown>; headers: Headers }[] = [];
let api: ReturnType<typeof serve>;
let dataDir = "";

const sse = (events: SseEvent[]): Response =>
  new Response(
    events
      .map(
        ([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
      )
      .join(""),
    { headers: { "content-type": "text/event-stream" } }
  );

const messageStart: SseEvent = [
  "message_start",
  {
    type: "message_start",
    message: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5-6",
      content: [],
      stop_reason: null,
      usage: { input_tokens: 10, output_tokens: 0 },
    },
  },
];

const thinkingBlock = (index: number): SseEvent[] => [
  [
    "content_block_start",
    {
      type: "content_block_start",
      index,
      content_block: { type: "thinking", thinking: "", signature: "" },
    },
  ],
  [
    "content_block_delta",
    {
      type: "content_block_delta",
      index,
      delta: { type: "signature_delta", signature: "sig" },
    },
  ],
  ["content_block_stop", { type: "content_block_stop", index }],
];

const textBlock = (index: number, text: string): SseEvent[] => [
  [
    "content_block_start",
    {
      type: "content_block_start",
      index,
      content_block: { type: "text", text: "" },
    },
  ],
  [
    "content_block_delta",
    {
      type: "content_block_delta",
      index,
      delta: { type: "text_delta", text },
    },
  ],
  ["content_block_stop", { type: "content_block_stop", index }],
];

const messageEnd = (
  stopReason: string,
  extra: Record<string, unknown> = {}
): SseEvent[] => [
  [
    "message_delta",
    {
      type: "message_delta",
      delta: { stop_reason: stopReason, ...extra },
      usage: { output_tokens: 5 },
    },
  ],
  ["message_stop", { type: "message_stop" }],
];

const apiError = (
  status: number,
  type: string,
  message: string,
  headers: Record<string, string> = {}
): Response =>
  Response.json(
    { type: "error", error: { type, message } },
    { status, headers }
  );

const reply = (text: string): Response =>
  sse([
    messageStart,
    ...thinkingBlock(0),
    ...textBlock(1, text),
    ...messageEnd("end_turn"),
  ]);

beforeAll(() => {
  api = serve({
    port: 0,
    fetch: async (request) => {
      seen.push({
        body: (await request.json()) as Record<string, unknown>,
        headers: request.headers,
      });
      return answer();
    },
  });
});

afterAll(() => {
  api.stop(true);
});

beforeEach(async () => {
  seen = [];
  if (dataDir) {
    await rm(dataDir, { recursive: true, force: true });
  }
  dataDir = await mkdtemp(join(tmpdir(), "handoff-gw-anthropic-"));
  await mkdir(join(dataDir, "llm"), { recursive: true });
  await writeFile(
    join(dataDir, "llm", "auth.json"),
    JSON.stringify({
      anthropic: {
        type: "oauth",
        access: "sk-ant-oat01-test",
        refresh: "refresh",
        expires: Date.now() + HOUR_S * 1000,
      },
    })
  );
});

/** The gateway with pi-ai's Anthropic provider sent to the stand-in API. */
const gateway = () => {
  const baseUrl = `http://127.0.0.1:${api.port}`;
  return createLlmGateway({
    dataDir,
    serviceSecret: SECRET,
    models: (credentials) => {
      const models = createModels({ credentials });
      const provider = anthropicProvider();
      models.setProvider({
        ...provider,
        baseUrl,
        getModels: () =>
          provider.getModels().map((model: Model<"anthropic-messages">) => ({
            ...model,
            baseUrl,
          })),
      });
      return models;
    },
    providers: [
      { id: "anthropic", label: "Claude", defaultModel: "claude-sonnet-5-6" },
    ],
  });
};

/** One orchestrator-shaped request (tools, a 4096-token cap, no effort). */
const complete = async (
  model = "anthropic/claude-sonnet-5-6",
  stream = false
): Promise<Response> => {
  const response = await gateway().handle(
    new Request("http://127.0.0.1/llm/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        stream,
        max_tokens: ORCHESTRATOR_MAX_TOKENS,
        tool_choice: "auto",
        tools: [
          {
            type: "function",
            function: {
              name: "post_message",
              description: "Post a message",
              parameters: {
                type: "object",
                properties: { text: { type: "string" } },
                required: ["text"],
              },
            },
          },
        ],
        messages: [
          { role: "system", content: "You are the lead." },
          { role: "user", content: "heyeyy u here ?" },
        ],
      }),
    })
  );
  if (!response) {
    throw new Error("no response");
  }
  return response;
};

const errorOf = async (response: Response) => {
  const body = (await response.json()) as { error: { message: string } };
  return { status: response.status, message: body.error.message };
};

describe("a Claude subscription turn", () => {
  test("a casual message gets its reply; the request leaves room to think", async () => {
    answer = () => reply("Hey! I'm here.");
    const response = await complete();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      choices: { message: { content: string } }[];
    };
    expect(body.choices[0]?.message.content).toBe("Hey! I'm here.");

    const [request] = seen;
    const sent = request?.body ?? {};
    // A subscription token is sent as Claude Code.
    expect(request?.headers.get("authorization")).toBe(
      "Bearer sk-ant-oat01-test"
    );
    expect(request?.headers.get("anthropic-beta")).toContain(
      "oauth-2025-04-20"
    );
    const system = sent.system as { text: string }[];
    expect(system[0]?.text).toContain("Claude Code");
    expect(system[1]?.text).toBe("You are the lead.");
    expect(sent.model).toBe("claude-sonnet-5-6");
    // Sonnet 5.6 can't stop thinking, and thinking counts against
    // max_tokens: the orchestrator's 4096 was all spent thinking at pi's
    // default effort ("high") and the turn ended with no reply.
    expect(sent.max_tokens).toBe(
      ORCHESTRATOR_MAX_TOKENS + THINKING_HEADROOM_TOKENS
    );
    const efforts = (sent.messages as Record<string, unknown>[]).flatMap(
      (message) => {
        const config = message.output_config as { effort?: string } | undefined;
        return config?.effort ? [config.effort] : [];
      }
    );
    expect(efforts).toEqual(["medium"]);
    expect((sent.thinking as { type: string }).type).toBe("adaptive");
  });

  test("an expired sign-in is a 401", async () => {
    answer = () =>
      apiError(401, "authentication_error", "OAuth token has expired.");
    expect((await errorOf(await complete())).status).toBe(401);
  });

  test("a model the plan doesn't have falls back to the default model, once", async () => {
    answer = () =>
      seen.length === 1
        ? apiError(404, "not_found_error", "model: claude-opus-5-6")
        : reply("Hi from Sonnet.");
    const response = await complete("anthropic/claude-opus-5-6");
    expect(response.status).toBe(200);
    expect(seen.map((request) => request.body.model)).toEqual([
      "claude-opus-5-6",
      "claude-sonnet-5-6",
    ]);
    expect(response.headers.get("x-handoff-model")).toBe(
      "anthropic/claude-sonnet-5-6"
    );
    expect(response.headers.get("x-handoff-model-fallback")).toBe(
      "anthropic/claude-opus-5-6 isn't available on this subscription; using anthropic/claude-sonnet-5-6"
    );
  });

  test("the default model itself missing is a 404", async () => {
    answer = () => apiError(404, "not_found_error", "model: claude-sonnet-5-6");
    expect((await errorOf(await complete())).status).toBe(404);
    expect(seen).toHaveLength(1);
  });

  test("a usage limit is a 429 that says when it lifts", async () => {
    const reset = Math.floor(Date.now() / 1000) + 2 * HOUR_S;
    answer = () =>
      apiError(429, "rate_limit_error", "Usage limit reached.", {
        "anthropic-ratelimit-unified-reset": String(reset),
      });
    const response = await complete();
    expect(response.status).toBe(429);
    const after = Number(response.headers.get("retry-after"));
    expect(after).toBeGreaterThan(2 * HOUR_S - 60);
    expect(after).toBeLessThanOrEqual(2 * HOUR_S);
  });

  test("a request the provider refuses keeps its 400", async () => {
    answer = () =>
      apiError(
        400,
        "invalid_request_error",
        "This credential is only authorized for use with Claude Code."
      );
    const { status, message } = await errorOf(await complete());
    expect(status).toBe(400);
    expect(message).toContain("only authorized for use with Claude Code");
  });

  test("overloaded is busy (503), not a rate limit", async () => {
    answer = () => apiError(529, "overloaded_error", "Overloaded");
    expect((await errorOf(await complete())).status).toBe(503);
  });

  test("a refusal is a 451; a stream cut off mid-way is an error, not an empty reply", async () => {
    answer = () =>
      sse([
        messageStart,
        ...messageEnd("refusal", {
          stop_details: { type: "refusal", category: null, explanation: "No." },
        }),
      ]);
    expect((await errorOf(await complete())).status).toBe(451);

    answer = () => sse([messageStart, ...thinkingBlock(0)]);
    const text = await (await complete(undefined, true)).text();
    const errors = text
      .split("\n")
      .filter((line) => line.startsWith("data: {") && line.includes('"error"'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("message_stop");
  });
});

describe("retryAfterSeconds", () => {
  test("reads retry-after or Anthropic's reset time", () => {
    const now = 1_000_000_000_000;
    expect(retryAfterSeconds({ "Retry-After": "30" }, now)).toBe(30);
    expect(
      retryAfterSeconds(
        { "anthropic-ratelimit-unified-reset": String(now / 1000 + 90) },
        now
      )
    ).toBe(90);
    expect(retryAfterSeconds({}, now)).toBeUndefined();
    expect(retryAfterSeconds(undefined, now)).toBeUndefined();
  });
});
