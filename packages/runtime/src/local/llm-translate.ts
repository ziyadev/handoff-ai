import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  Context,
  ImageContent,
  JsonObject,
  Message,
  Model,
  TextContent,
  ThinkingContent,
  ThinkingLevel,
  Tool,
  ToolCall,
  ToolChoice,
  Usage,
} from "@earendil-works/pi-ai";

// OpenAI chat-completions <-> pi-ai translation for the local LLM gateway
// (llm-gateway.ts). The request side accepts what @openrouter/ai-sdk-provider
// sends in "strict" compatibility (the orchestrator, packages/backend
// convex/orchestratorAgent.ts) and plain OpenAI clients; OpenRouter-only
// fields (usage, provider, cache_control, plugins, ...) are ignored. The
// response side emits the chunks that provider parses, incl. `usage.cost`
// and `reasoning_details` (thinking + its signature, so a multi-step turn
// hands thinking back to the same model).

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** Thinking levels pi accepts (`reasoning.effort` values outside -> none). */
const THINKING_LEVELS: readonly ThinkingLevel[] = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const DATA_URL = /^data:(?<mime>[^;,]+)(?:;[^,]*)?;base64,(?<data>.*)$/su;
/** Anthropic tool_use ids: `^[a-zA-Z0-9_-]+$`, at most 64 chars. */
const UNSAFE_TOOL_ID_CHARS = /[^a-zA-Z0-9_-]/gu;
const MAX_TOOL_ID = 64;

/** The `reasoning_details[].id` that marks thinking as this model's own. */
export const thinkingOrigin = (model: Model<Api>): string =>
  `pi:${model.provider}/${model.id}`;

/** Loads an http(s) image (attachments) as base64; undefined = unavailable. */
export type ImageLoader = (url: string) => Promise<ImageContent | undefined>;

export interface ParsedRequest {
  context: Context;
  maxTokens?: number;
  reasoning?: ThinkingLevel;
  stream: boolean;
  temperature?: number;
  toolChoice?: ToolChoice;
}

const textOfParts = (content: unknown): string => {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  const texts: string[] = [];
  for (const part of content) {
    if (
      isRecord(part) &&
      part.type === "text" &&
      typeof part.text === "string"
    ) {
      texts.push(part.text);
    }
  }
  return texts.join("\n");
};

const imageFromUrl = async (
  url: string,
  loadImage: ImageLoader
): Promise<ImageContent | undefined> => {
  const groups = DATA_URL.exec(url)?.groups;
  if (groups?.mime && groups.data !== undefined) {
    return { type: "image", mimeType: groups.mime, data: groups.data };
  }
  if (url.startsWith("http://") || url.startsWith("https://")) {
    return await loadImage(url);
  }
};

/** User / tool content parts -> pi text + image blocks. */
const contentBlocks = async (
  content: unknown,
  loadImage: ImageLoader
): Promise<(TextContent | ImageContent)[]> => {
  if (typeof content === "string") {
    return [{ type: "text", text: content }];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  const blocks: (TextContent | ImageContent)[] = [];
  for (const part of content) {
    if (!isRecord(part)) {
      continue;
    }
    if (part.type === "text" && typeof part.text === "string") {
      blocks.push({ type: "text", text: part.text });
      continue;
    }
    if (part.type === "image_url" && isRecord(part.image_url)) {
      const url = str(part.image_url.url) ?? "";
      // biome-ignore lint/performance/noAwaitInLoops: keeps the part order; a few images.
      const image = await imageFromUrl(url, loadImage);
      blocks.push(image ?? { type: "text", text: "[image unavailable]" });
      continue;
    }
    if (part.type === "file" && isRecord(part.file)) {
      const name = str(part.file.filename) || "file";
      blocks.push({ type: "text", text: `[attached file: ${name}]` });
    }
  }
  return blocks;
};

const parseArguments = (raw: unknown): JsonObject => {
  if (isRecord(raw)) {
    return raw as JsonObject;
  }
  if (typeof raw !== "string" || !raw.trim()) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? (parsed as JsonObject) : {};
  } catch {
    return {};
  }
};

const zeroUsage = (): Usage => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

/** This model's own thinking from `reasoning_details` (others are dropped). */
const thinkingBlocks = (
  details: unknown,
  origin: string
): ThinkingContent[] => {
  if (!Array.isArray(details)) {
    return [];
  }
  const blocks: ThinkingContent[] = [];
  for (const detail of details) {
    if (!isRecord(detail) || detail.id !== origin) {
      continue;
    }
    if (detail.type === "reasoning.text") {
      const signature = str(detail.signature);
      blocks.push({
        type: "thinking",
        thinking: str(detail.text) ?? "",
        ...(signature ? { thinkingSignature: signature } : {}),
      });
    } else if (detail.type === "reasoning.encrypted" && str(detail.data)) {
      blocks.push({
        type: "thinking",
        thinking: "",
        thinkingSignature: str(detail.data),
        redacted: true,
      });
    }
  }
  return blocks;
};

interface ToolIds {
  /** Request tool-call id -> the id sent to the model. */
  id: (raw: string) => string;
  /** Tool-call id -> tool name (tool messages may omit `name`). */
  names: Map<string, string>;
}

const createToolIds = (model: Model<Api>): ToolIds => {
  const sanitize = model.api === "anthropic-messages";
  return {
    names: new Map(),
    id: (raw) =>
      sanitize
        ? raw.replace(UNSAFE_TOOL_ID_CHARS, "_").slice(0, MAX_TOOL_ID) || "call"
        : raw,
  };
};

const assistantMessage = (
  message: Record<string, unknown>,
  model: Model<Api>,
  ids: ToolIds
): AssistantMessage => {
  const content: AssistantMessage["content"] = [
    ...thinkingBlocks(message.reasoning_details, thinkingOrigin(model)),
  ];
  const text = textOfParts(message.content);
  if (text) {
    content.push({ type: "text", text });
  }
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  for (const call of calls) {
    if (!(isRecord(call) && isRecord(call.function))) {
      continue;
    }
    const name = str(call.function.name) ?? "";
    const id = ids.id(str(call.id) ?? name);
    ids.names.set(id, name);
    content.push({
      type: "toolCall",
      id,
      name,
      arguments: parseArguments(call.function.arguments),
    });
  }
  return {
    role: "assistant",
    content,
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: zeroUsage(),
    stopReason: calls.length > 0 ? "toolUse" : "stop",
    timestamp: Date.now(),
  };
};

const toPiMessages = async (
  messages: unknown[],
  model: Model<Api>,
  loadImage: ImageLoader
): Promise<{ messages: Message[]; systemPrompt: string }> => {
  const ids = createToolIds(model);
  const out: Message[] = [];
  const leadingSystem: string[] = [];
  for (const message of messages) {
    if (!isRecord(message)) {
      continue;
    }
    const timestamp = Date.now();
    switch (message.role) {
      case "system":
      case "developer": {
        const text = textOfParts(message.content);
        if (out.length === 0) {
          leadingSystem.push(text);
        } else if (text) {
          out.push({ role: "system", content: text, timestamp });
        }
        break;
      }
      case "user": {
        out.push({
          role: "user",
          // biome-ignore lint/performance/noAwaitInLoops: message order matters.
          content: await contentBlocks(message.content, loadImage),
          timestamp,
        });
        break;
      }
      case "assistant": {
        out.push(assistantMessage(message, model, ids));
        break;
      }
      case "tool": {
        const toolCallId = ids.id(str(message.tool_call_id) ?? "");
        out.push({
          role: "toolResult",
          toolCallId,
          toolName: str(message.name) ?? ids.names.get(toolCallId) ?? "",
          content: await contentBlocks(message.content, loadImage),
          isError: false,
          timestamp,
        });
        break;
      }
      default:
        break;
    }
  }
  return {
    messages: out,
    systemPrompt: leadingSystem.filter(Boolean).join("\n\n"),
  };
};

const toTools = (tools: unknown): Tool[] => {
  if (!Array.isArray(tools)) {
    return [];
  }
  const out: Tool[] = [];
  for (const tool of tools) {
    if (!(isRecord(tool) && isRecord(tool.function))) {
      continue;
    }
    const name = str(tool.function.name);
    if (!name) {
      continue;
    }
    out.push({
      name,
      description: str(tool.function.description) ?? "",
      parameters: isRecord(tool.function.parameters)
        ? tool.function.parameters
        : { type: "object", properties: {} },
    });
  }
  return out;
};

interface ToolSelection {
  /** An instruction appended as a trailing system message. */
  instruction?: string;
  toolChoice?: ToolChoice;
  tools: Tool[];
}

/**
 * OpenAI `tool_choice` -> pi (which only has auto/none). "required" and a
 * named function keep "auto" with an explicit instruction; a named function
 * also narrows the tool list to that one tool.
 */
const selectTools = (tools: Tool[], choice: unknown): ToolSelection => {
  if (tools.length === 0) {
    return { tools };
  }
  if (choice === "none") {
    return { tools, toolChoice: "none" };
  }
  if (choice === "required") {
    return {
      tools,
      toolChoice: "auto",
      instruction:
        "You must respond by calling one of the available tools now; do not answer with plain text only.",
    };
  }
  if (isRecord(choice) && isRecord(choice.function)) {
    const name = str(choice.function.name);
    const only = tools.filter((tool) => tool.name === name);
    if (only.length > 0) {
      return {
        tools: only,
        toolChoice: "auto",
        instruction: `You must call the \`${name}\` tool now.`,
      };
    }
  }
  return { tools, toolChoice: "auto" };
};

const reasoningLevel = (reasoning: unknown): ThinkingLevel | undefined => {
  if (!isRecord(reasoning) || reasoning.enabled === false) {
    return;
  }
  const effort = str(reasoning.effort);
  if (effort) {
    return THINKING_LEVELS.find((level) => level === effort);
  }
  if (reasoning.enabled === true) {
    return "medium";
  }
};

const positiveNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/**
 * `response_format` as an instruction: pi-ai has no structured output, so
 * without this a json_schema request (e.g. "Generate" avatar) reaches the
 * model with no schema at all.
 */
export const responseFormatInstruction = (
  format: unknown
): string | undefined => {
  if (!isRecord(format)) {
    return;
  }
  if (format.type === "json_object") {
    return "Answer with only a JSON object: no prose, no code fences.";
  }
  if (format.type !== "json_schema" || !isRecord(format.json_schema)) {
    return;
  }
  const { schema } = format.json_schema;
  return isRecord(schema)
    ? `Answer with only a JSON object that matches this JSON schema: no prose, no code fences.\n${JSON.stringify(schema)}`
    : "Answer with only a JSON object: no prose, no code fences.";
};

/** A chat-completions body -> a pi request for `model`. */
export const parseChatRequest = async (
  body: Record<string, unknown>,
  model: Model<Api>,
  loadImage: ImageLoader
): Promise<ParsedRequest> => {
  const { messages, systemPrompt } = await toPiMessages(
    Array.isArray(body.messages) ? body.messages : [],
    model,
    loadImage
  );
  const selection = selectTools(toTools(body.tools), body.tool_choice);
  for (const instruction of [
    selection.instruction,
    responseFormatInstruction(body.response_format),
  ]) {
    if (instruction) {
      messages.push({
        role: "system",
        content: instruction,
        timestamp: Date.now(),
      });
    }
  }
  const context: Context = {
    messages,
    ...(systemPrompt ? { systemPrompt } : {}),
    ...(selection.tools.length > 0 ? { tools: selection.tools } : {}),
  };
  return {
    context,
    stream: body.stream === true,
    maxTokens:
      positiveNumber(body.max_completion_tokens) ??
      positiveNumber(body.max_tokens),
    temperature: finiteNumber(body.temperature),
    reasoning:
      reasoningLevel(body.reasoning) ??
      reasoningLevel({
        effort: body.reasoning_effort,
      }),
    ...(selection.toolChoice ? { toolChoice: selection.toolChoice } : {}),
  };
};

// ---- Response side -------------------------------------------------------------

export type FinishReason = "stop" | "length" | "tool_calls" | "error";

const FINISH_REASONS: Record<string, FinishReason> = {
  stop: "stop",
  deferred: "stop",
  length: "length",
  toolUse: "tool_calls",
  error: "error",
  aborted: "error",
};

export const finishReason = (message: AssistantMessage): FinishReason =>
  FINISH_REASONS[message.stopReason] ?? "stop";

export interface OpenAIUsage {
  completion_tokens: number;
  completion_tokens_details: { reasoning_tokens: number };
  cost: number;
  prompt_tokens: number;
  prompt_tokens_details: { cache_write_tokens: number; cached_tokens: number };
  total_tokens: number;
}

/** pi usage -> OpenAI usage (prompt_tokens include cached ones), cost in USD. */
export const toOpenAIUsage = (usage: Usage, costUsd: number): OpenAIUsage => {
  const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite;
  return {
    prompt_tokens: promptTokens,
    completion_tokens: usage.output,
    total_tokens: promptTokens + usage.output,
    prompt_tokens_details: {
      cached_tokens: usage.cacheRead,
      cache_write_tokens: usage.cacheWrite,
    },
    completion_tokens_details: { reasoning_tokens: usage.reasoning ?? 0 },
    cost: costUsd,
  };
};

export interface ResponseMeta {
  /** Cost billed for a finished message (0 on a subscription). */
  costOf: (message: AssistantMessage) => number;
  created: number;
  id: string;
  model: Model<Api>;
}

const reasoningFormat = (model: Model<Api>): string =>
  model.api === "anthropic-messages"
    ? "anthropic-claude-v1"
    : "openai-responses-v1";

interface ToolCallState {
  args: string;
  headerSent: boolean;
  index: number;
}

type Delta = Record<string, unknown>;

/**
 * Turns pi stream events into chat.completion.chunk objects. `event` returns
 * the chunks for one event (often none); `finish` the final chunk with
 * `finish_reason` and `usage`.
 */
export const createChunkTranslator = (meta: ResponseMeta) => {
  const modelName = `${meta.model.provider}/${meta.model.id}`;
  const origin = thinkingOrigin(meta.model);
  const format = reasoningFormat(meta.model);
  const toolCalls = new Map<number, ToolCallState>();

  const chunk = (delta: Delta, extra: Record<string, unknown> = {}) => ({
    id: meta.id,
    object: "chat.completion.chunk",
    created: meta.created,
    model: modelName,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: (extra.finish_reason as string | undefined) ?? null,
      },
    ],
    ...(extra.usage ? { usage: extra.usage } : {}),
  });

  const thinkingDetail = (fields: Record<string, unknown>) => ({
    reasoning_details: [
      { type: "reasoning.text", format, index: 0, id: origin, ...fields },
    ],
  });

  const toolHeader = (state: ToolCallState, call: ToolCall) =>
    chunk({
      tool_calls: [
        {
          index: state.index,
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: "" },
        },
      ],
    });

  const toolArgs = (state: ToolCallState, args: string) =>
    chunk({
      tool_calls: [{ index: state.index, function: { arguments: args } }],
    });

  const partialToolCall = (
    partial: AssistantMessage,
    contentIndex: number
  ): ToolCall | undefined => {
    const block = partial.content[contentIndex];
    return block?.type === "toolCall" ? block : undefined;
  };

  const stateFor = (contentIndex: number): ToolCallState => {
    let state = toolCalls.get(contentIndex);
    if (!state) {
      state = { index: toolCalls.size, headerSent: false, args: "" };
      toolCalls.set(contentIndex, state);
    }
    return state;
  };

  const onToolDelta = (
    contentIndex: number,
    delta: string,
    partial: AssistantMessage
  ): object[] => {
    const state = stateFor(contentIndex);
    const out: object[] = [];
    const call = partialToolCall(partial, contentIndex);
    if (!state.headerSent && call?.name) {
      state.headerSent = true;
      out.push(toolHeader(state, call));
    }
    if (delta) {
      state.args += delta;
    }
    if (state.headerSent && state.args) {
      out.push(toolArgs(state, state.args));
      state.args = "";
    }
    return out;
  };

  const onToolEnd = (contentIndex: number, call: ToolCall): object[] => {
    const state = stateFor(contentIndex);
    const out: object[] = [];
    if (!state.headerSent) {
      state.headerSent = true;
      out.push(toolHeader(state, call));
      // Nothing streamed yet: the arguments go out whole.
      state.args = state.args || JSON.stringify(call.arguments);
    }
    if (state.args) {
      out.push(toolArgs(state, state.args));
      state.args = "";
    }
    return out;
  };

  const onThinkingEnd = (
    contentIndex: number,
    partial: AssistantMessage
  ): object[] => {
    const block = partial.content[contentIndex];
    if (block?.type !== "thinking" || !block.thinkingSignature) {
      return [];
    }
    if (block.redacted) {
      return [
        chunk({
          reasoning_details: [
            {
              type: "reasoning.encrypted",
              data: block.thinkingSignature,
              format,
              index: 0,
              id: origin,
            },
          ],
        }),
      ];
    }
    return [
      chunk(thinkingDetail({ text: "", signature: block.thinkingSignature })),
    ];
  };

  return {
    start: () => chunk({ role: "assistant", content: "" }),
    event: (event: AssistantMessageEvent): object[] => {
      switch (event.type) {
        case "text_delta":
          return event.delta ? [chunk({ content: event.delta })] : [];
        case "thinking_delta":
          return event.delta
            ? [
                chunk({
                  reasoning: event.delta,
                  ...thinkingDetail({ text: event.delta }),
                }),
              ]
            : [];
        case "thinking_end":
          return onThinkingEnd(event.contentIndex, event.partial);
        case "toolcall_start":
          return onToolDelta(event.contentIndex, "", event.partial);
        case "toolcall_delta":
          return onToolDelta(event.contentIndex, event.delta, event.partial);
        case "toolcall_end":
          return onToolEnd(event.contentIndex, event.toolCall);
        default:
          return [];
      }
    },
    finish: (message: AssistantMessage) =>
      chunk(
        {},
        {
          finish_reason: finishReason(message),
          usage: toOpenAIUsage(message.usage, meta.costOf(message)),
        }
      ),
  };
};

const reasoningDetailsOf = (
  message: AssistantMessage,
  model: Model<Api>
): Record<string, unknown>[] => {
  const origin = thinkingOrigin(model);
  const format = reasoningFormat(model);
  const details: Record<string, unknown>[] = [];
  for (const block of message.content) {
    if (block.type !== "thinking") {
      continue;
    }
    if (block.redacted && block.thinkingSignature) {
      details.push({
        type: "reasoning.encrypted",
        data: block.thinkingSignature,
        format,
        index: details.length,
        id: origin,
      });
      continue;
    }
    details.push({
      type: "reasoning.text",
      text: block.thinking,
      ...(block.thinkingSignature
        ? { signature: block.thinkingSignature }
        : {}),
      format,
      index: details.length,
      id: origin,
    });
  }
  return details;
};

/** A finished pi message -> a (non-streaming) chat.completion. */
export const toCompletion = (message: AssistantMessage, meta: ResponseMeta) => {
  const text = message.content
    .filter((block): block is TextContent => block.type === "text")
    .map((block) => block.text)
    .join("");
  const reasoning = message.content
    .filter((block): block is ThinkingContent => block.type === "thinking")
    .map((block) => block.thinking)
    .join("");
  const toolCalls = message.content
    .filter((block): block is ToolCall => block.type === "toolCall")
    .map((call) => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    }));
  const details = reasoningDetailsOf(message, meta.model);
  return {
    id: meta.id,
    object: "chat.completion",
    created: meta.created,
    model: `${meta.model.provider}/${meta.model.id}`,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: text || null,
          ...(reasoning ? { reasoning } : {}),
          ...(details.length > 0 ? { reasoning_details: details } : {}),
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: finishReason(message),
      },
    ],
    usage: toOpenAIUsage(message.usage, meta.costOf(message)),
  };
};
