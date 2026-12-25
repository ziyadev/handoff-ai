/**
 * The OpenAI chat-completions wire format the orchestrator speaks
 * (LLM_GATEWAY_URL), for the scripted stand-in models of the desktop e2e
 * tests (fake-llm.ts, stress-llm.ts): reading a request (which tools ran,
 * what people said) and answering with one tool call or a plain-text reply,
 * streamed or not.
 */

export interface ToolCall {
  function: { arguments: string; name: string };
  id: string;
  type: "function";
}

export interface ChatMessage {
  content?: unknown;
  role: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

export interface ChatRequest {
  messages: ChatMessage[];
  model: string;
  response_format?: { json_schema?: { name?: string } };
  stream?: boolean;
  tools?: { function: { name: string } }[];
}

/** A step of a script: a tool call, or a plain-text answer (ends a chat turn). */
export type Step = ToolCall | { text: string };

let callCounter = 0;

export const toolCall = (
  name: string,
  args: Record<string, unknown>
): ToolCall => {
  callCounter += 1;
  return {
    id: `call_e2e_${callCounter}`,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
};

export const calledTools = (messages: ChatMessage[]): string[] =>
  messages.flatMap((message) =>
    (message.tool_calls ?? []).map((call) => call.function.name)
  );

/** The tool calls since the last non-tool, non-assistant message (this turn). */
export const turnTools = (messages: ChatMessage[]): string[] => {
  const turn: string[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) {
      break;
    }
    if (message.role !== "assistant" && message.role !== "tool") {
      break;
    }
    for (const call of message.tool_calls ?? []) {
      turn.unshift(call.function.name);
    }
  }
  return turn;
};

/** A message's text (structured content as JSON). */
export const messageText = (message: ChatMessage): string =>
  typeof message.content === "string"
    ? message.content
    : JSON.stringify(message.content ?? "");

/** Everything people and wake-ups said (not the system prompt). */
export const conversationText = (messages: ChatMessage[]): string =>
  messages
    .filter((message) => message.role === "user" || message.role === "tool")
    .map(messageText)
    .join("\n");

export const usage = {
  prompt_tokens: 100,
  completion_tokens: 20,
  total_tokens: 120,
};

const base = (request: ChatRequest, object: string) => ({
  id: `chatcmpl-e2e-${callCounter}`,
  object,
  created: Math.floor(Date.now() / 1000),
  model: request.model,
});

const sse = (chunks: unknown[]): Response =>
  new Response(
    `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } }
  );

export const textJson = (request: ChatRequest, text: string): Response =>
  Response.json({
    ...base(request, "chat.completion"),
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: { role: "assistant", content: text },
      },
    ],
    usage,
  });

const textStream = (request: ChatRequest, text: string): Response => {
  const head = base(request, "chat.completion.chunk");
  return sse([
    {
      ...head,
      choices: [{ index: 0, delta: { role: "assistant", content: text } }],
    },
    {
      ...head,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage,
    },
  ]);
};

const callJson = (request: ChatRequest, call: ToolCall): Response =>
  Response.json({
    ...base(request, "chat.completion"),
    choices: [
      {
        index: 0,
        finish_reason: "tool_calls",
        message: { role: "assistant", content: null, tool_calls: [call] },
      },
    ],
    usage,
  });

const callStream = (request: ChatRequest, call: ToolCall): Response => {
  const head = base(request, "chat.completion.chunk");
  return sse([
    {
      ...head,
      choices: [{ index: 0, delta: { role: "assistant", content: null } }],
    },
    {
      ...head,
      choices: [{ index: 0, delta: { tool_calls: [{ index: 0, ...call }] } }],
    },
    {
      ...head,
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      usage,
    },
  ]);
};

/** The answer for one step, in the shape the request asked for. */
export const stepResponse = (request: ChatRequest, step: Step): Response => {
  if ("text" in step) {
    return request.stream
      ? textStream(request, step.text)
      : textJson(request, step.text);
  }
  return request.stream ? callStream(request, step) : callJson(request, step);
};

/** The name a step is logged under: its tool, or "text". */
export const stepName = (step: Step): string =>
  "text" in step ? "text" : step.function.name;

/**
 * Serves `/v1/chat/completions` on 127.0.0.1:`port` with `answer` (and an
 * empty `/v1/models`).
 */
export const serveChatCompletions = (
  port: number,
  answer: (request: ChatRequest) => Response | Promise<Response>
) => {
  // biome-ignore lint/correctness/noUndeclaredVariables: runs under Bun.
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/models")) {
        return Response.json({ object: "list", data: [] });
      }
      if (!url.pathname.endsWith("/chat/completions")) {
        return new Response("not found", { status: 404 });
      }
      return await answer((await req.json()) as ChatRequest);
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    stop: () => server.stop(true),
  };
};
