/**
 * A scripted stand-in for the orchestrator's model, for the desktop
 * end-to-end test (run.ts). It speaks the OpenAI chat-completions API the
 * orchestrator uses (LLM_GATEWAY_URL), streamed or not, and plays one
 * hand-off: delegate to the fixer, wait for it, then post a message and wait
 * on the person. No real model is involved.
 */

interface ToolCall {
  function: { arguments: string; name: string };
  id: string;
  type: "function";
}

interface ChatMessage {
  content?: unknown;
  role: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

interface ChatRequest {
  messages: ChatMessage[];
  model: string;
  stream?: boolean;
  tools?: { function: { name: string } }[];
}

export interface FakeLlmOptions {
  port: number;
  /** The role slug the orchestrator delegates to. */
  role: string;
  /** The worker's brief. */
  task: string;
}

let callCounter = 0;

const toolCall = (name: string, args: Record<string, unknown>): ToolCall => {
  callCounter += 1;
  return {
    id: `call_e2e_${callCounter}`,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
};

const calledTools = (messages: ChatMessage[]): string[] =>
  messages.flatMap((message) =>
    (message.tool_calls ?? []).map((call) => call.function.name)
  );

/** The tool calls since the last non-tool, non-assistant message (this turn). */
const turnTools = (messages: ChatMessage[]): string[] => {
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

/** The script: what the orchestrator does next. */
const nextCall = (request: ChatRequest, options: FakeLlmOptions): ToolCall => {
  const available = new Set(request.tools?.map((tool) => tool.function.name));
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate") && available.has("delegate")) {
    return toolCall("delegate", {
      role: options.role,
      summary: "Add HELLO.md with a greeting",
      task: options.task,
    });
  }
  if (turn.includes("delegate")) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${options.role}`,
      reason: `@${options.role} to report`,
    });
  }
  if (!turn.includes("post_message") && available.has("post_message")) {
    return toolCall("post_message", {
      text: "Done: the fixer added HELLO.md to the repository.",
    });
  }
  return toolCall("wait", { on: "person", reason: "your review" });
};

const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };

const jsonResponse = (request: ChatRequest, call: ToolCall): Response =>
  Response.json({
    id: `chatcmpl-e2e-${callCounter}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
    choices: [
      {
        index: 0,
        finish_reason: "tool_calls",
        message: { role: "assistant", content: null, tool_calls: [call] },
      },
    ],
    usage,
  });

const streamResponse = (request: ChatRequest, call: ToolCall): Response => {
  const base = {
    id: `chatcmpl-e2e-${callCounter}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
  };
  const chunks = [
    {
      ...base,
      choices: [{ index: 0, delta: { role: "assistant", content: null } }],
    },
    {
      ...base,
      choices: [
        {
          index: 0,
          delta: { tool_calls: [{ index: 0, ...call }] },
        },
      ],
    },
    {
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      usage,
    },
  ];
  const body = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

export const startFakeLlm = (options: FakeLlmOptions) => {
  const calls: string[] = [];
  // biome-ignore lint/correctness/noUndeclaredVariables: runs under Bun.
  const server = Bun.serve({
    port: options.port,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/models")) {
        return Response.json({ object: "list", data: [] });
      }
      if (!url.pathname.endsWith("/chat/completions")) {
        return new Response("not found", { status: 404 });
      }
      const request = (await req.json()) as ChatRequest;
      const call = nextCall(request, options);
      calls.push(call.function.name);
      return request.stream
        ? streamResponse(request, call)
        : jsonResponse(request, call);
    },
  });
  return {
    calls,
    url: `http://127.0.0.1:${server.port}/v1`,
    stop: () => server.stop(true),
  };
};
