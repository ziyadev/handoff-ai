import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import type { Server } from "bun";
import { serve } from "bun";
import { createLlmGateway } from "../src/local/llm-gateway.ts";

// The model's reasoning reaches the orchestrator through the gateway for
// every provider that sends some: pi turns each provider's own form
// (OpenAI/Codex reasoning summaries on the Responses API, reasoning_details
// on OpenRouter for Gemini and others; Claude thinking in llm-gateway.test.ts)
// into the same thinking deltas, and the gateway hands them on as
// `reasoning_details` text, which the orchestrator shows under each step.
// The providers here are real pi providers talking to wire-level stand-ins.

const SECRET = "test-secret";
const BASE = "http://127.0.0.1:14337";
const SUMMARY = ["The person wants a gym app. ", "Members table first."];
const GEMINI_THOUGHT = ["Thinking about renewals ", "and dates."];

const sse = (events: readonly unknown[]): Response =>
  new Response(
    `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } }
  );

/** An OpenAI Responses stream: a reasoning summary, then a short reply. */
const responsesStream = (): Response => {
  const usage = {
    input_tokens: 10,
    output_tokens: 5,
    total_tokens: 15,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens_details: { reasoning_tokens: 3 },
  };
  const reasoning = {
    type: "reasoning",
    id: "rs_1",
    summary: [{ type: "summary_text", text: SUMMARY.join("") }],
  };
  const message = {
    type: "message",
    id: "msg_1",
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text: "On it.", annotations: [] }],
  };
  return sse([
    { type: "response.created", response: { id: "resp_1" } },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...reasoning, summary: [] },
    },
    {
      type: "response.reasoning_summary_part.added",
      output_index: 0,
      item_id: "rs_1",
      summary_index: 0,
      part: { type: "summary_text", text: "" },
    },
    ...SUMMARY.map((delta) => ({
      type: "response.reasoning_summary_text.delta",
      output_index: 0,
      item_id: "rs_1",
      summary_index: 0,
      delta,
    })),
    { type: "response.output_item.done", output_index: 0, item: reasoning },
    {
      type: "response.output_item.added",
      output_index: 1,
      item: { ...message, content: [] },
    },
    {
      type: "response.output_text.delta",
      output_index: 1,
      item_id: "msg_1",
      content_index: 0,
      delta: "On it.",
    },
    { type: "response.output_item.done", output_index: 1, item: message },
    {
      type: "response.completed",
      response: { id: "resp_1", status: "completed", usage },
    },
  ]);
};

/** An OpenRouter chat stream for Gemini: reasoning_details, then text. */
const openRouterStream = (): Response => {
  const base = { id: "gen_1", object: "chat.completion.chunk", created: 1 };
  return sse([
    ...GEMINI_THOUGHT.map((text) => ({
      ...base,
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            reasoning: text,
            reasoning_details: [
              { type: "reasoning.text", text, format: "google-gemini-v1" },
            ],
          },
          finish_reason: null,
        },
      ],
    })),
    {
      ...base,
      choices: [
        { index: 0, delta: { content: "On it." }, finish_reason: "stop" },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    },
  ]);
};

let upstream: Server<undefined>;
let dataDir = "";

const withBase = <T extends Model<never>>(
  provider: { getModels: () => T[] } & Record<string, unknown>,
  baseUrl: string
) => ({
  ...provider,
  baseUrl,
  getModels: () => provider.getModels().map((model) => ({ ...model, baseUrl })),
});

const gatewayFor = (baseUrl: string) =>
  createLlmGateway({
    dataDir,
    serviceSecret: SECRET,
    models: (credentials) => {
      const models = createModels({ credentials });
      models.setProvider(withBase(openaiProvider(), `${baseUrl}/openai/v1`));
      models.setProvider(
        withBase(openrouterProvider(), `${baseUrl}/openrouter/api/v1`)
      );
      return models;
    },
    providers: [
      { id: "openai", label: "OpenAI", defaultModel: "gpt-5.2" },
      { id: "openrouter", label: "OpenRouter", defaultModel: "none" },
    ],
  });

/** The reasoning text a streamed chat completion carried. */
const reasoningOf = async (
  gateway: ReturnType<typeof createLlmGateway>,
  model: string
): Promise<{ reasoning: string; served: string | null }> => {
  const response = await gateway.handle(
    new Request(`${BASE}/llm/v1/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        stream: true,
        reasoning: { effort: "low" },
        messages: [{ role: "user", content: "Make me a gym app" }],
      }),
    })
  );
  if (!response) {
    throw new Error("no response");
  }
  const body = await response.text();
  let reasoning = "";
  for (const line of body.split("\n")) {
    if (!line.startsWith("data: {")) {
      continue;
    }
    const chunk = JSON.parse(line.slice("data: ".length)) as {
      choices?: {
        delta?: { reasoning_details?: { text?: string; type: string }[] };
      }[];
    };
    for (const detail of chunk.choices?.[0]?.delta?.reasoning_details ?? []) {
      if (detail.type === "reasoning.text") {
        reasoning += detail.text ?? "";
      }
    }
  }
  return { reasoning, served: response.headers.get("x-handoff-model") };
};

beforeAll(() => {
  upstream = serve({
    port: 0,
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("/openai/v1/responses")) {
        return responsesStream();
      }
      if (pathname.endsWith("/openrouter/api/v1/chat/completions")) {
        return openRouterStream();
      }
      return new Response("not found", { status: 404 });
    },
  });
  dataDir = mkdtempSync(join(tmpdir(), "gateway-reasoning-"));
  mkdirSync(join(dataDir, "llm"), { recursive: true });
  writeFileSync(
    join(dataDir, "llm", "auth.json"),
    JSON.stringify({
      openai: { type: "api_key", key: "sk-test" },
      openrouter: { type: "api_key", key: "sk-or-test" },
    })
  );
});

afterAll(() => {
  upstream.stop(true);
  rmSync(dataDir, { recursive: true, force: true });
});

describe("reasoning through the gateway, per provider", () => {
  test("OpenAI Responses reasoning summaries (the Codex parser too)", async () => {
    const gateway = gatewayFor(`http://127.0.0.1:${upstream.port}`);
    const { reasoning, served } = await reasoningOf(gateway, "openai/gpt-5.2");
    expect(served).toBe("openai/gpt-5.2");
    expect(reasoning).toContain(SUMMARY.join(""));
  });

  test("Gemini thoughts on OpenRouter (reasoning_details)", async () => {
    const gateway = gatewayFor(`http://127.0.0.1:${upstream.port}`);
    const { reasoning, served } = await reasoningOf(
      gateway,
      "openrouter/google/gemini-3-flash-preview"
    );
    expect(served).toBe("openrouter/google/gemini-3-flash-preview");
    expect(reasoning).toBe(GEMINI_THOUGHT.join(""));
  });
});
