/**
 * A scripted stand-in for OpenRouter, so the orchestrator loop runs end to end
 * in local dev without an API key or spend.
 *
 *   bun scripts/fake-openrouter.ts                 # http://127.0.0.1:1338/api/v1
 *   bunx convex env set OPENROUTER_BASE_URL http://127.0.0.1:1338/api/v1
 *   bunx convex env set OPENROUTER_API_KEY fake
 *
 * By default it replies to the latest message and waits. A message can also
 * script the turn: each `!tool {json}` in it is called in order, one per step,
 * and `{{last:key}}` in the arguments is the latest `key` in a tool result:
 *
 *   !request_approval {"action":"Open the PR"} !wait {"reason":"approval"}
 */
import { serve, sleep } from "bun";

const PORT = Number(process.env.FAKE_OPENROUTER_PORT ?? 1338);
/** Pause between streamed chunks, so streaming is visible in the UI. */
const CHUNK_DELAY_MS = Number(process.env.FAKE_OPENROUTER_CHUNK_MS ?? 25);
const CHUNK_SIZE = 12;
const DIRECTIVE = /!(?<name>[a-z_]+)\s*(?=\{)/gu;
const LAST_VALUE = /\{\{last:(?<key>\w+)\}\}/gu;
const COMPLETIONS_PATH = "/chat/completions";

interface ChatMessage {
  content?: unknown;
  role: string;
  tool_calls?: unknown[];
}

interface ChatRequest {
  messages: ChatMessage[];
  model: string;
  stream?: boolean;
  tools?: { function: { name: string } }[];
}

interface ToolCall {
  arguments: string;
  name: string;
}

const textOf = (content: unknown): string => {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part: { text?: unknown }) =>
      typeof part.text === "string" ? part.text : ""
    )
    .join("\n");
};

/** The JSON object starting at `start`, brace-matched outside strings. */
const jsonAt = (text: string, start: number): string | null => {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === "\\") {
        index += 1;
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }
  return null;
};

const directives = (text: string): ToolCall[] => {
  const calls: ToolCall[] = [];
  for (const match of text.matchAll(DIRECTIVE)) {
    const args = jsonAt(text, match.index + match[0].length);
    const name = match.groups?.name;
    if (args && name) {
      calls.push({ name, arguments: args });
    }
  }
  return calls;
};

const fillFromResults = (args: string, messages: ChatMessage[]): string =>
  args.replaceAll(LAST_VALUE, (placeholder, key: string) => {
    const pattern = new RegExp(`"${key}"\\s*:\\s*"(?<value>[^"]+)"`, "u");
    for (const message of messages.toReversed()) {
      const found =
        message.role === "tool" && pattern.exec(textOf(message.content));
      if (found) {
        return found.groups?.value ?? placeholder;
      }
    }
    return placeholder;
  });

/** The next step of the turn: a scripted call, the reply, `wait`, or text. */
const nextStep = (request: ChatRequest): ToolCall | string => {
  const { messages } = request;
  const lastUser = messages.findLastIndex(({ role }) => role === "user");
  const turn = messages.slice(lastUser + 1);
  const stepsDone = turn.filter(({ tool_calls }) => tool_calls?.length).length;
  const offered = new Set(request.tools?.map((tool) => tool.function.name));
  const prompt = textOf(messages[lastUser]?.content);
  const scripted = directives(prompt);
  const step = scripted[stepsDone];
  if (step) {
    return { ...step, arguments: fillFromResults(step.arguments, messages) };
  }
  if (scripted.length === 0 && stepsDone === 0 && offered.has("post_message")) {
    return {
      name: "post_message",
      arguments: JSON.stringify({
        text: "Got it. This is the local fake model, so I can chat but not think.",
      }),
    };
  }
  if (stepsDone <= Math.max(scripted.length, 1) && offered.has("wait")) {
    return { name: "wait", arguments: '{"reason":"Waiting for you"}' };
  }
  return "Done.";
};

const USAGE = {
  prompt_tokens: 100,
  completion_tokens: 20,
  total_tokens: 120,
  cost: 0,
};

const chunksOf = (text: string): string[] => {
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += CHUNK_SIZE) {
    chunks.push(text.slice(index, index + CHUNK_SIZE));
  }
  return chunks;
};

const complete = (request: ChatRequest): Response => {
  const step = nextStep(request);
  const id = `gen-${crypto.randomUUID()}`;
  const base = {
    id,
    model: request.model,
    created: Math.floor(Date.now() / 1000),
  };
  const callId = `call_${crypto.randomUUID().slice(0, 8)}`;
  const isText = typeof step === "string";
  const finish = isText ? "stop" : "tool_calls";
  const label = isText ? `text: ${step}` : `${step.name} ${step.arguments}`;
  process.stdout.write(`${label}\n`);

  if (!request.stream) {
    const message = isText
      ? { role: "assistant", content: step }
      : {
          role: "assistant",
          content: null,
          tool_calls: [{ id: callId, type: "function", function: step }],
        };
    return Response.json({
      ...base,
      object: "chat.completion",
      choices: [{ index: 0, message, finish_reason: finish }],
      usage: USAGE,
    });
  }

  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (delta: unknown, finishReason: string | null = null) => {
        const chunk = {
          ...base,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta, finish_reason: finishReason }],
          ...(finishReason ? { usage: USAGE } : {}),
        };
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)
        );
      };
      if (!isText) {
        send({
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: callId,
              type: "function",
              function: { name: step.name, arguments: "" },
            },
          ],
        });
      }
      for (const piece of chunksOf(isText ? step : step.arguments)) {
        send(
          isText
            ? { content: piece }
            : { tool_calls: [{ index: 0, function: { arguments: piece } }] }
        );
        // biome-ignore lint/performance/noAwaitInLoops: paced stream
        await sleep(CHUNK_DELAY_MS);
      }
      send({}, finish);
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

serve({
  hostname: "127.0.0.1",
  port: PORT,
  fetch: async (request) => {
    if (!new URL(request.url).pathname.endsWith(COMPLETIONS_PATH)) {
      return new Response("Not found", { status: 404 });
    }
    return complete((await request.json()) as ChatRequest);
  },
});
process.stdout.write(`fake OpenRouter on http://127.0.0.1:${PORT}/api/v1\n`);
