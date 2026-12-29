/**
 * A stand-in for api.anthropic.com behind the runtime's real LLM gateway
 * (packages/runtime/src/local/llm-gateway.ts) and pi-ai's real Anthropic
 * provider, signed in with a Claude subscription (OAuth) token: the
 * orchestrator's requests go through exactly the code a Claude Pro/Max
 * sign-in uses, and only the last hop is faked.
 *
 * The stand-in checks each Messages request the way the real API does and
 * answers 400 `invalid_request_error` when it breaks a rule
 * (`messagesRequestProblem`), extended-thinking rules included: no forced
 * tool choice with thinking, and the thinking it signed handed back
 * unchanged with the tool calls it led to. Otherwise it answers like Claude
 * Sonnet 5.6: signed thinking (streamed in deltas, a redacted block when
 * asked), then the text or tool calls `answer` returns for the request.
 * `requests` keeps every request body and `rejected` every rule broken.
 * No real model is involved.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Model } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { serve } from "bun";
import { createLlmGateway } from "../../src/local/llm-gateway.ts";

const HOUR_MS = 3_600_000;
const HTTP_BAD_REQUEST = 400;

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const blocksOf = (content: unknown): Json[] => {
  if (typeof content === "string") {
    return [{ type: "text", text: content }];
  }
  return Array.isArray(content) ? content.filter(isRecord) : [];
};

const isBlankText = (block: Json) =>
  block.type === "text" &&
  (typeof block.text !== "string" || block.text.trim() === "");

const toolUseIds = (blocks: Json[]) =>
  blocks.flatMap((block) =>
    block.type === "tool_use" && typeof block.id === "string" ? [block.id] : []
  );

const toolResultIds = (blocks: Json[]) =>
  blocks.flatMap((block) =>
    block.type === "tool_result" && typeof block.tool_use_id === "string"
      ? [block.tool_use_id]
      : []
  );

/** One message's own problems (content, thinking blocks). */
const messageProblem = (
  message: Json,
  index: number,
  last: boolean
): string | undefined => {
  const blocks = blocksOf(message.content);
  if (blocks.length === 0) {
    return last && message.role === "assistant"
      ? undefined
      : `messages.${index}: all messages must have non-empty content except for the optional final assistant message`;
  }
  for (const [at, block] of blocks.entries()) {
    if (isBlankText(block)) {
      return `messages.${index}.content.${at}: text content blocks must be non-empty`;
    }
    if (block.type === "thinking") {
      if (message.role !== "assistant") {
        return `messages.${index}.content.${at}: thinking blocks are only allowed in assistant messages`;
      }
      if (typeof block.signature !== "string" || block.signature === "") {
        return `messages.${index}.content.${at}.thinking.signature: Field required`;
      }
    }
  }
};

/** Tool uses and results: each use answered right after, no stray result. */
const toolPairingProblem = (
  messages: Json[],
  index: number
): string | undefined => {
  const blocks = blocksOf(messages[index]?.content);
  const role = messages[index]?.role;
  if (role === "user") {
    const results = toolResultIds(blocks);
    const previous = messages[index - 1];
    const uses =
      previous?.role === "assistant"
        ? toolUseIds(blocksOf(previous.content))
        : [];
    const stray = results.find((id) => !uses.includes(id));
    if (stray) {
      return `messages.${index}.content: unexpected \`tool_use_id\` found in \`tool_result\` blocks: ${stray}. Each \`tool_result\` block must have a corresponding \`tool_use\` block in the previous message.`;
    }
  }
  if (role === "assistant") {
    const uses = toolUseIds(blocks);
    const next = messages[index + 1];
    const answered = next ? toolResultIds(blocksOf(next.content)) : [];
    const missing = uses.filter((id) => !answered.includes(id));
    if (missing.length > 0) {
      return `messages.${index}: \`tool_use\` ids were found without \`tool_result\` blocks immediately after: ${missing.join(", ")}. Each \`tool_use\` block must have a corresponding \`tool_result\` block in the next message.`;
    }
  }
};

/** Consecutive same-role messages as one turn each (as the API reads them). */
const mergedTurns = (messages: Json[]): Json[] => {
  const turns: Json[] = [];
  for (const message of messages) {
    const previous = turns.at(-1);
    if (previous && previous.role === message.role) {
      previous.content = [
        ...blocksOf(previous.content),
        ...blocksOf(message.content),
      ];
    } else {
      turns.push({ role: message.role, content: blocksOf(message.content) });
    }
  }
  return turns;
};

const thinkingOn = (body: Json): boolean =>
  isRecord(body.thinking) && body.thinking.type !== "disabled";

/**
 * The thinking the stand-in answered with, as the real API checks it: a
 * thinking block's signature covers its exact text, a redacted block's data
 * is opaque, and the assistant turn that made tool calls is bound to the
 * thinking blocks of that same response.
 */
export interface IssuedThinking {
  /** redacted_thinking `data` handed out. */
  redacted: Set<string>;
  /** signature -> the exact thinking text it was issued with. */
  signed: Map<string, string>;
  /** tool_use id -> the thinking blocks of the response that made it. */
  toolTurns: Map<string, Json[]>;
}

export const createIssuedThinking = (): IssuedThinking => ({
  redacted: new Set(),
  signed: new Map(),
  toolTurns: new Map(),
});

/** A thinking block that isn't exactly one the model gave (signature check). */
const forgedThinkingProblem = (
  messages: Json[],
  issued: IssuedThinking
): string | undefined => {
  for (const [index, message] of messages.entries()) {
    for (const [at, block] of blocksOf(message.content).entries()) {
      if (block.type === "thinking") {
        const signature = String(block.signature ?? "");
        if (issued.signed.get(signature) !== block.thinking) {
          return `messages.${index}.content.${at}: Invalid \`signature\` in \`thinking\` block`;
        }
      }
      if (
        block.type === "redacted_thinking" &&
        !issued.redacted.has(String(block.data ?? ""))
      ) {
        return `messages.${index}.content.${at}: Invalid \`data\` in \`redacted_thinking\` block`;
      }
    }
  }
};

/**
 * The latest assistant turn with tool calls must carry the thinking blocks
 * of the response that made them, unchanged and in order, before anything
 * else ("thinking blocks in the latest assistant message cannot be
 * modified").
 */
const latestThinkingProblem = (
  turns: Json[],
  issued: IssuedThinking
): string | undefined => {
  const index = turns.findLastIndex((turn) => turn.role === "assistant");
  const blocks = blocksOf(turns[index]?.content);
  const [firstUse] = toolUseIds(blocks);
  const expected = firstUse ? issued.toolTurns.get(firstUse) : undefined;
  if (!expected || expected.length === 0) {
    return;
  }
  const sent = blocks.slice(0, expected.length);
  const same = expected.every(
    (block, at) => JSON.stringify(sent[at]) === JSON.stringify(block)
  );
  if (!same) {
    return `messages.${index}.content: \`thinking\` or \`redacted_thinking\` blocks in the latest assistant message cannot be modified. These blocks must remain as they were in the original response.`;
  }
};

/** Thinking with a forced tool choice is refused outright. */
const forcedToolChoiceProblem = (body: Json): string | undefined => {
  const choice = isRecord(body.tool_choice) ? body.tool_choice.type : undefined;
  if (thinkingOn(body) && (choice === "any" || choice === "tool")) {
    return "Thinking may not be enabled when `tool_choice` forces tool use.";
  }
};

/**
 * With thinking on, a request that still answers tool calls (its last user
 * turn holds a `tool_result`) must send the assistant turn that made them
 * with its thinking first: the API's "a final `assistant` message must
 * start with a thinking block".
 */
const openToolLoopProblem = (body: Json, messages: Json[]) => {
  if (!thinkingOn(body)) {
    return;
  }
  const turns = mergedTurns(messages);
  const last = turns.at(-1);
  if (
    !(last?.role === "user" && toolResultIds(blocksOf(last.content)).length)
  ) {
    return;
  }
  const assistant = turns.at(-2);
  const [first] = blocksOf(assistant?.content);
  if (first?.type === "thinking" || first?.type === "redacted_thinking") {
    return;
  }
  return `messages.${turns.length - 2}.content.0.type: Expected \`thinking\` or \`redacted_thinking\`, but found \`${String(first?.type)}\`. When \`thinking\` is enabled, a final \`assistant\` message must start with a thinking block (preceeding the lastmost set of \`tool_use\` and \`tool_result\` blocks). We recommend you include thinking blocks from previous turns.`;
};

/** The extended-thinking rules: tool choice, the open loop, signatures. */
const thinkingProblem = (
  body: Json,
  messages: Json[],
  issued: IssuedThinking | undefined
): string | undefined => {
  const problem =
    forcedToolChoiceProblem(body) ?? openToolLoopProblem(body, messages);
  if (problem || !issued) {
    return problem;
  }
  return (
    forgedThinkingProblem(messages, issued) ??
    (thinkingOn(body)
      ? latestThinkingProblem(mergedTurns(messages), issued)
      : undefined)
  );
};

/**
 * Why the real Messages API would answer this request with a 400, or
 * undefined when it would take it. Per-message system entries (pi's effort
 * markers, `output_config`) are left out of the turn order, as the API does.
 */
export const messagesRequestProblem = (
  body: Json,
  issued?: IssuedThinking
): string | undefined => {
  const all = Array.isArray(body.messages)
    ? body.messages.filter(isRecord)
    : [];
  const messages = all.filter((message) => message.role !== "system");
  if (messages.length === 0) {
    return "messages: at least one message is required";
  }
  if (messages[0]?.role !== "user") {
    return 'messages: first message must use the "user" role';
  }
  const thinking = thinkingProblem(body, messages, issued);
  if (thinking) {
    return thinking;
  }
  for (const [index, message] of messages.entries()) {
    const last = index === messages.length - 1;
    if (message.role !== "user" && message.role !== "assistant") {
      return `messages.${index}.role: Input should be 'user' or 'assistant'`;
    }
    if (index > 0 && messages[index - 1]?.role === message.role) {
      return `messages: roles must alternate between "user" and "assistant", but found multiple "${message.role}" roles in a row (messages.${index - 1} and messages.${index})`;
    }
    const problem =
      messageProblem(message, index, last) ??
      toolPairingProblem(messages, index);
    if (problem) {
      return problem;
    }
  }
  if (messages.at(-1)?.role === "assistant") {
    return "This model does not support assistant message prefill. The conversation must end with a user message.";
  }
  const maxTokens = body.max_tokens;
  if (typeof maxTokens !== "number" || maxTokens < 1) {
    return "max_tokens: Field required";
  }
};

type SseEvent = [string, Json];

const sseFrame = ([event, data]: SseEvent): string =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** The events at once, or one every `pacedMs` (a slow model, as a real one streams). */
const sse = (events: SseEvent[], pacedMs?: number): Response => {
  if (!pacedMs) {
    return new Response(events.map(sseFrame).join(""), {
      headers: { "content-type": "text/event-stream" },
    });
  }
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let at = 0;
      const next = () => {
        const event = events[at];
        if (!event) {
          controller.close();
          return;
        }
        at += 1;
        controller.enqueue(encoder.encode(sseFrame(event)));
        timer = setTimeout(next, pacedMs);
      };
      next();
    },
    cancel() {
      clearTimeout(timer);
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

let replies = 0;

/** What the model answers: text, tool calls, or both (text first). */
export interface StandinReply {
  /**
   * Streams one SSE event every this many ms (thinking deltas, tool input
   * in many small parts): a slow turn, to watch its progress.
   */
  pacedMs?: number;
  /** A redacted_thinking block before the thinking (safety-flagged thinking). */
  redacted?: boolean;
  text?: string;
  /**
   * Thinking as it streams, one delta each (default: two). A long think,
   * as "make me an app" gets, comes in many.
   */
  thinking?: string[];
  tools?: { input: Json; name: string }[];
}

const sseBlock = (index: number, start: Json, deltas: Json[]): SseEvent[] => [
  [
    "content_block_start",
    { type: "content_block_start", index, content_block: start },
  ],
  ...deltas.map(
    (delta): SseEvent => [
      "content_block_delta",
      { type: "content_block_delta", index, delta },
    ]
  ),
  ["content_block_stop", { type: "content_block_stop", index }],
];

/** Tool input deltas: a few, or many for a paced (slow) reply. */
const JSON_PARTS = 4;
const PACED_JSON_PARTS = 16;

/** Splits a tool input's JSON into `parts` deltas, as the API streams it. */
const jsonDeltas = (input: Json, count = JSON_PARTS): Json[] => {
  const json = JSON.stringify(input);
  const size = Math.max(1, Math.ceil(json.length / count));
  const parts: Json[] = [];
  for (let at = 0; at < json.length; at += size) {
    parts.push({
      type: "input_json_delta",
      partial_json: json.slice(at, at + size),
    });
  }
  return parts;
};

/**
 * A Sonnet 5.6 answer: signed thinking (and a redacted block when asked),
 * then the reply's blocks, streamed. What it hands out goes in `issued`.
 */
const replyStream = (
  model: string,
  reply: StandinReply,
  issued: IssuedThinking
): Response => {
  replies += 1;
  const blocks: SseEvent[][] = [];
  const thinkingBlocks: Json[] = [];
  if (reply.redacted) {
    const data = `redacted-${replies}`;
    issued.redacted.add(data);
    thinkingBlocks.push({ type: "redacted_thinking", data });
    blocks.push(
      sseBlock(blocks.length, { type: "redacted_thinking", data }, [])
    );
  }
  const deltas = reply.thinking ?? [
    `Thinking about reply ${replies}. `,
    "Then answering.",
  ];
  const thinking = deltas.join("");
  const signature = `sig-${replies}`;
  issued.signed.set(signature, thinking);
  thinkingBlocks.push({ type: "thinking", thinking, signature });
  blocks.push(
    sseBlock(blocks.length, { type: "thinking", thinking: "", signature: "" }, [
      ...deltas.map((delta) => ({ type: "thinking_delta", thinking: delta })),
      { type: "signature_delta", signature },
    ])
  );
  if (reply.text) {
    blocks.push(
      sseBlock(blocks.length, { type: "text", text: "" }, [
        { type: "text_delta", text: reply.text },
      ])
    );
  }
  for (const [at, tool] of (reply.tools ?? []).entries()) {
    const id = `toolu_${replies}_${at}`;
    issued.toolTurns.set(id, thinkingBlocks);
    blocks.push(
      sseBlock(
        blocks.length,
        { type: "tool_use", id, name: tool.name, input: {} },
        jsonDeltas(tool.input, reply.pacedMs ? PACED_JSON_PARTS : JSON_PARTS)
      )
    );
  }
  return sse(
    [
      [
        "message_start",
        {
          type: "message_start",
          message: {
            id: `msg_${replies}`,
            type: "message",
            role: "assistant",
            model,
            content: [],
            stop_reason: null,
            usage: { input_tokens: 100, output_tokens: 0 },
          },
        },
      ],
      ...blocks.flat(),
      [
        "message_delta",
        {
          type: "message_delta",
          delta: { stop_reason: reply.tools?.length ? "tool_use" : "end_turn" },
          usage: { output_tokens: 20 },
        },
      ],
      ["message_stop", { type: "message_stop" }],
    ],
    reply.pacedMs
  );
};

/**
 * A Sonnet 5.6 answer that starts (message start, a first thinking token)
 * and then goes silent, as a stuck stream does, until the caller hangs up:
 * `onAbort` runs then (the turn's Stop or its liveness clock cut it off).
 */
export const heldReply = (
  model: string,
  signal: AbortSignal,
  onAbort: () => void
): Response => {
  const encoder = new TextEncoder();
  const events: SseEvent[] = [
    [
      "message_start",
      {
        type: "message_start",
        message: {
          id: "msg_held",
          type: "message",
          role: "assistant",
          model,
          content: [],
          stop_reason: null,
          usage: { input_tokens: 100, output_tokens: 0 },
        },
      },
    ],
    ...sseBlock(0, { type: "thinking", thinking: "", signature: "" }, [
      { type: "thinking_delta", thinking: "Let me think about this" },
    ]).slice(0, 2),
  ];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const [event, data] of events) {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      }
      signal.addEventListener("abort", () => {
        onAbort();
        try {
          controller.close();
        } catch {
          // Already closed by the hang-up.
        }
      });
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

/**
 * The tool names of the request's newest tool results (the model's last
 * calls, answered), or an empty list when the newest message is the
 * person's (a new turn).
 */
export const answeredTools = (body: Json): string[] => {
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter(isRecord)
    .filter((message) => message.role !== "system");
  const results = toolResultIds(blocksOf(messages.at(-1)?.content));
  if (results.length === 0) {
    return [];
  }
  const uses = blocksOf(messages.at(-2)?.content);
  return uses.flatMap((entry) =>
    entry.type === "tool_use" &&
    typeof entry.name === "string" &&
    results.includes(String(entry.id))
      ? [entry.name]
      : []
  );
};

/** The last user message's text (what the person wrote, with the turn state). */
export const lastUserText = (body: Json): string => {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (const message of [...messages].reverse()) {
    if (isRecord(message) && message.role === "user") {
      return blocksOf(message.content)
        .map((block) => (typeof block.text === "string" ? block.text : ""))
        .join("\n");
    }
  }
  return "";
};

/** What the stand-in sends back: text, a reply, or a Response (held, failed...). */
export type StandinAnswer = (
  body: Json,
  signal: AbortSignal
) =>
  | string
  | StandinReply
  | Response
  | Promise<string | StandinReply | Response>;

export interface AnthropicStandin {
  /** Every rule a request broke (each answered 400). */
  rejected: string[];
  /** Every request body the gateway sent, in order. */
  requests: Json[];
  stop: () => void;
  /** LLM_GATEWAY_URL for the deployment. */
  url: string;
}

/**
 * The stand-in API on a free port and the real gateway on `port` in front
 * of it, signed in to Claude with a subscription token in `dataDir`.
 */
export const startAnthropicStandin = (opts: {
  answer: StandinAnswer;
  dataDir: string;
  port: number;
  serviceSecret: () => string;
}): AnthropicStandin => {
  const requests: Json[] = [];
  const rejected: string[] = [];
  const issued = createIssuedThinking();
  const api = serve({
    port: 0,
    idleTimeout: 0,
    fetch: async (request) => {
      const body = (await request.json()) as Json;
      requests.push(body);
      const problem = messagesRequestProblem(body, issued);
      if (problem) {
        rejected.push(problem);
        process.stdout.write(`  [anthropic stand-in] 400: ${problem}\n`);
        return Response.json(
          {
            type: "error",
            error: { type: "invalid_request_error", message: problem },
          },
          { status: HTTP_BAD_REQUEST }
        );
      }
      const answer = await opts.answer(body, request.signal);
      if (answer instanceof Response) {
        return answer;
      }
      return replyStream(
        String(body.model),
        typeof answer === "string" ? { text: answer } : answer,
        issued
      );
    },
  });
  const baseUrl = `http://127.0.0.1:${api.port}`;
  const llmDir = join(opts.dataDir, "llm");
  mkdirSync(llmDir, { recursive: true });
  writeFileSync(
    join(llmDir, "auth.json"),
    JSON.stringify({
      anthropic: {
        type: "oauth",
        access: "sk-ant-oat01-e2e",
        refresh: "e2e-refresh",
        expires: Date.now() + 24 * HOUR_MS,
      },
    })
  );
  let gatewayOf: ReturnType<typeof createLlmGateway> | undefined;
  const gateway = () => {
    gatewayOf ??= createLlmGateway({
      dataDir: opts.dataDir,
      serviceSecret: opts.serviceSecret(),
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
    return gatewayOf;
  };
  const front = serve({
    port: opts.port,
    idleTimeout: 0,
    fetch: async (request) =>
      (await gateway().handle(request)) ??
      new Response("Not found", { status: 404 }),
  });
  return {
    requests,
    rejected,
    url: `http://127.0.0.1:${front.port}/llm/v1`,
    stop: () => {
      front.stop(true);
      api.stop(true);
    },
  };
};
