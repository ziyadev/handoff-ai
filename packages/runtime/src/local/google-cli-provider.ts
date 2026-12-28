import { randomUUID } from "node:crypto";
import type {
  Api,
  AssistantMessage,
  AssistantMessageEventStream,
  Message,
  Model,
  Provider,
  SimpleStreamOptions,
  TextContent,
  Tool,
  ToolCall,
  TranscriptContext,
  Usage,
} from "@earendil-works/pi-ai";
import {
  createAssistantMessageEventStream,
  createProvider,
  getSystemMessageText,
} from "@earendil-works/pi-ai";
import type { CliLogin } from "./google-cli-login.ts";

// The orchestrator on a Google subscription (docs/desktop-local-design.md,
// "LLM gateway"). Google's sign-in for Google AI Pro / Ultra only works in
// its own CLIs, so these pi-ai providers serve chat completions by running
// the CLI headless with the user's own login on this computer:
//
// - `google-antigravity`: Antigravity CLI (`agy`), the CLI for Google AI Pro
//   / Ultra. One `user` event on stdin (`--input-format stream-json`), the
//   reply as `structured_output` of the `result` event (`--json-schema`).
// - `google-gemini-cli`: Gemini CLI (`gemini`, Code Assist / API key).
//   Prompt on stdin, `--output-format json`, the reply as JSON text.
//
// The CLI gets the whole transcript and the tool list as text and answers
// with `{"text", "tool_calls"}`; tool calls become ordinary ones for the
// orchestrator. Nothing runs tools for it: it runs in an empty folder and
// without auto-approval, so its own edit and shell tools are denied.

export type GoogleCliId = "antigravity" | "gemini-cli";

export interface CliResult {
  code: number;
  stderr: string;
  stdout: string;
}

export interface GoogleCliRunner {
  /** Desktop: runs the CLI's official installer (Antigravity). */
  install?: (cli: GoogleCliId) => CliLogin;
  /** Desktop: starts the CLI's own Google sign-in. */
  login?: (cli: GoogleCliId) => CliLogin;
  /** Desktop: signs the CLI out on this computer. */
  logout?: (cli: GoogleCliId) => Promise<void>;
  /** Runs the user's own CLI (their login) with `stdin`; never throws. */
  run: (
    program: string,
    args: string[],
    options: { signal?: AbortSignal; stdin: string }
  ) => Promise<CliResult>;
  /** Whether that CLI is signed in on this computer. */
  signedIn: (cli: GoogleCliId) => Promise<boolean>;
  /** Desktop: whether the CLI is installed, signed in, and how. */
  state?: (cli: GoogleCliId) => Promise<GoogleCliState>;
  /**
   * Desktop: one real, tiny request through the CLI exactly as an agent run
   * makes it (its own home, no terminal). Only a reply is "verified".
   */
  verify?: (cli: GoogleCliId) => Promise<{ message: string; ok: boolean }>;
}

export interface GoogleCliState {
  /** The signed-in Google account, when the CLI notes it. */
  account?: string;
  /** Antigravity: its desktop app is installed (it shares its sign-in). */
  appInstalled?: boolean;
  installed: boolean;
  /** Gemini CLI: an API key saved in Settings runs it. */
  keySaved?: boolean;
  /** `api_key`: an API key / Vertex AI; no Google sign-out. */
  method?: "google" | "api_key";
  /**
   * Signed in for the user's own terminal, but agent runs can't see that
   * sign-in (then `signedIn` is false): what to do about it.
   */
  problem?: string;
  signedIn: boolean;
}

interface CliProviderSpec {
  cli: GoogleCliId;
  id: string;
  models: readonly { id: string; name: string }[];
  name: string;
}

/** Antigravity CLI model slugs (antigravity.google/docs/models). */
export const ANTIGRAVITY_PROVIDER: CliProviderSpec = {
  id: "google-antigravity",
  name: "Google AI Pro / Ultra (Antigravity CLI)",
  cli: "antigravity",
  models: [
    { id: "gemini-4-neon", name: "Gemini Neon" },
    { id: "gemini-4-hydrogen", name: "Gemini Hydrogen" },
    { id: "gemini-helium", name: "Gemini Helium" },
  ],
};

/** Gemini CLI 0.74.1 model names (its bundled model constants). */
export const GEMINI_CLI_PROVIDER: CliProviderSpec = {
  id: "google-gemini-cli",
  name: "Gemini CLI",
  cli: "gemini-cli",
  models: [
    { id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro" },
    { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
  ],
};

const API = "google-cli";
const CONTEXT_WINDOW = 1_000_000;
const MAX_OUTPUT = 65_536;
const FENCE = /^```(?:json)?\s*|\s*```$/gu;

/** The reply shape the CLI is asked for (also Antigravity's `--json-schema`). */
export const REPLY_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string" },
    tool_calls: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          arguments: { type: "object" },
        },
        required: ["name", "arguments"],
      },
    },
  },
  required: ["text", "tool_calls"],
} as const;

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON.
  }
};

const textOf = (content: unknown): string => {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((block) => {
      if (isRecord(block) && block.type === "text") {
        return String(block.text ?? "");
      }
      return isRecord(block) && block.type === "image" ? "[image]" : "";
    })
    .filter(Boolean)
    .join("\n");
};

const toolsOf = (messages: readonly Message[]): Tool[] => {
  const tools = new Map<string, Tool>();
  for (const message of messages) {
    if (message.role !== "system") {
      continue;
    }
    for (const tool of message.toolsAdded ?? []) {
      tools.set(tool.name, tool);
    }
    for (const removed of message.toolsRemoved ?? []) {
      tools.delete(removed.name);
    }
  }
  return [...tools.values()];
};

const transcriptLine = (message: Message): string => {
  if (message.role === "system") {
    return "";
  }
  if (message.role === "user") {
    return `<user>\n${textOf(message.content)}\n</user>`;
  }
  if (message.role === "toolResult") {
    return `<tool_result name="${message.toolName}" id="${message.toolCallId}"${message.isError ? ' error="true"' : ""}>\n${textOf(message.content)}\n</tool_result>`;
  }
  const parts = message.content.flatMap((block) => {
    if (block.type === "text") {
      return [block.text];
    }
    if (block.type === "toolCall") {
      return [
        `<tool_call>${JSON.stringify({ id: block.id, name: block.name, arguments: block.arguments })}</tool_call>`,
      ];
    }
    return [];
  });
  return `<assistant>\n${parts.join("\n")}\n</assistant>`;
};

/** The whole request as one prompt: rules, tools, transcript, reply format. */
export const cliPrompt = (messages: readonly Message[]): string => {
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => getSystemMessageText(message))
    .filter(Boolean)
    .join("\n\n");
  const tools = toolsOf(messages).map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
  }));
  const transcript = messages.map(transcriptLine).filter(Boolean).join("\n\n");
  return [
    "You are the model behind a chat API. Do not use any of your own tools: answer from the conversation below.",
    `<instructions>\n${system}\n</instructions>`,
    `<tools>\n${JSON.stringify(tools)}\n</tools>`,
    `<conversation>\n${transcript}\n</conversation>`,
    'Reply with ONLY one JSON object and nothing else: {"text": "<your reply to the person, Markdown allowed; empty when you only call tools>", "tool_calls": [{"name": "<a tool from <tools>>", "arguments": {...}}]}. Use "tool_calls": [] when you call no tool.',
  ].join("\n\n");
};

export interface CliReply {
  text: string;
  toolCalls: { arguments: Json; name: string }[];
}

/** `{ text, tool_calls }` from a parsed object, or undefined. */
const replyOf = (value: unknown): CliReply | undefined => {
  if (!isRecord(value) || typeof value.text !== "string") {
    return;
  }
  const calls = Array.isArray(value.tool_calls) ? value.tool_calls : [];
  return {
    text: value.text,
    toolCalls: calls.filter(isRecord).flatMap((call) =>
      typeof call.name === "string" && call.name
        ? [
            {
              name: call.name,
              arguments: isRecord(call.arguments) ? call.arguments : {},
            },
          ]
        : []
    ),
  };
};

/** A reply from the model's text: JSON (maybe fenced), else plain text. */
export const parseReplyText = (raw: string): CliReply => {
  const trimmed = raw.trim().replace(FENCE, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  const parsed =
    start >= 0 && end > start
      ? replyOf(parseJson(trimmed.slice(start, end + 1)))
      : undefined;
  return parsed ?? { text: raw.trim(), toolCalls: [] };
};

export interface CliOutcome {
  error?: string;
  reply?: CliReply;
  usage?: { input: number; output: number };
}

const usageOf = (value: unknown): CliOutcome["usage"] => {
  if (!isRecord(value)) {
    return;
  }
  const input = value.input_tokens;
  const output = value.output_tokens;
  return typeof input === "number" && typeof output === "number"
    ? { input, output }
    : undefined;
};

const errorText = (value: unknown): string | undefined => {
  if (typeof value === "string" && value) {
    return value;
  }
  return isRecord(value) && typeof value.message === "string"
    ? value.message
    : undefined;
};

/** Antigravity `--output-format stream-json`: its `result` event. */
export const parseAntigravityReply = (stdout: string): CliOutcome => {
  let result: Json | undefined;
  for (const line of stdout.split("\n")) {
    const event = parseJson(line.trim());
    if (isRecord(event) && event.event === "result" && isRecord(event.result)) {
      ({ result } = event);
    }
  }
  if (!result) {
    return { error: "Antigravity CLI gave no result." };
  }
  const usage = usageOf(result.usage);
  if (result.status !== "SUCCESS") {
    return {
      error:
        errorText(result.error) ??
        `Antigravity CLI ended ${String(result.status)}.`,
      ...(usage ? { usage } : {}),
    };
  }
  const reply =
    replyOf(result.structured_output) ??
    parseReplyText(typeof result.response === "string" ? result.response : "");
  return { reply, ...(usage ? { usage } : {}) };
};

/** Gemini CLI `--output-format json`: `{ response, stats, error }`. */
export const parseGeminiReply = (stdout: string): CliOutcome => {
  const start = stdout.indexOf("{");
  const body = start >= 0 ? parseJson(stdout.slice(start)) : undefined;
  if (!isRecord(body)) {
    return { error: "Gemini CLI gave no JSON answer." };
  }
  const error = errorText(body.error);
  if (error) {
    return { error };
  }
  const models =
    isRecord(body.stats) && isRecord(body.stats.models)
      ? Object.values(body.stats.models)
      : [];
  let input = 0;
  let output = 0;
  for (const model of models) {
    const tokens = isRecord(model) ? model.tokens : undefined;
    if (isRecord(tokens)) {
      input += typeof tokens.prompt === "number" ? tokens.prompt : 0;
      output += typeof tokens.candidates === "number" ? tokens.candidates : 0;
    }
  }
  return {
    reply: parseReplyText(
      typeof body.response === "string" ? body.response : ""
    ),
    ...(input || output ? { usage: { input, output } } : {}),
  };
};

/** The command for one request (prompt on stdin). */
export const cliCommand = (
  cli: GoogleCliId,
  model: string,
  prompt: string
): { args: string[]; program: string; stdin: string } => {
  if (cli === "antigravity") {
    return {
      program: "agy",
      args: [
        "--no-server",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--disable-slash-commands",
        "--json-schema",
        JSON.stringify(REPLY_SCHEMA),
        "--model",
        model,
      ],
      stdin: `${JSON.stringify({ event: "user", message: { content: prompt } })}\n`,
    };
  }
  return {
    program: "gemini",
    args: ["--output-format", "json", "--model", model],
    stdin: prompt,
  };
};

const zeroUsage = (input = 0, output = 0): Usage => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

const assistantMessage = (
  model: Model<Api>,
  content: AssistantMessage["content"],
  usage: Usage,
  extra: Partial<AssistantMessage> = {}
): AssistantMessage => ({
  role: "assistant",
  content,
  api: model.api,
  provider: model.provider,
  model: model.id,
  usage,
  stopReason: content.some((block) => block.type === "toolCall")
    ? "toolUse"
    : "stop",
  timestamp: Date.now(),
  ...extra,
});

/** Emits a finished reply as pi-ai stream events. */
const emitReply = (
  stream: AssistantMessageEventStream,
  done: AssistantMessage
): void => {
  const partial: AssistantMessage = { ...done, content: [] };
  stream.push({ type: "start", partial: { ...partial } });
  for (const [index, block] of done.content.entries()) {
    partial.content = [...partial.content, block];
    if (block.type === "text") {
      stream.push({ type: "text_start", contentIndex: index, partial });
      stream.push({
        type: "text_delta",
        contentIndex: index,
        delta: block.text,
        partial,
      });
      stream.push({
        type: "text_end",
        contentIndex: index,
        content: block.text,
        partial,
      });
    } else if (block.type === "toolCall") {
      stream.push({ type: "toolcall_start", contentIndex: index, partial });
      stream.push({
        type: "toolcall_end",
        contentIndex: index,
        toolCall: block,
        partial,
      });
    }
  }
  stream.push({
    type: "done",
    reason: done.stopReason === "toolUse" ? "toolUse" : "stop",
    message: done,
  });
  stream.end(done);
};

const fail = (
  stream: AssistantMessageEventStream,
  model: Model<Api>,
  errorMessage: string,
  aborted = false
): void => {
  const error = assistantMessage(model, [], zeroUsage(), {
    stopReason: aborted ? "aborted" : "error",
    errorMessage,
  });
  stream.push({ type: "error", reason: aborted ? "aborted" : "error", error });
  stream.end(error);
};

/** The reply as assistant content (text first, then the tool calls). */
export const replyContent = (reply: CliReply): (TextContent | ToolCall)[] => [
  ...(reply.text.trim() ? [{ type: "text" as const, text: reply.text }] : []),
  ...reply.toolCalls.map(
    (call): ToolCall => ({
      type: "toolCall",
      id: `call_${randomUUID().replaceAll("-", "").slice(0, 24)}`,
      name: call.name,
      arguments: call.arguments as ToolCall["arguments"],
    })
  ),
];

const LAST_LINES = 3;

const runOnce = async (
  spec: CliProviderSpec,
  runner: GoogleCliRunner,
  model: Model<Api>,
  context: TranscriptContext,
  options: SimpleStreamOptions | undefined,
  stream: AssistantMessageEventStream
): Promise<void> => {
  const command = cliCommand(spec.cli, model.id, cliPrompt(context.messages));
  const result = await runner.run(command.program, command.args, {
    stdin: command.stdin,
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (options?.signal?.aborted) {
    fail(stream, model, "Request aborted", true);
    return;
  }
  const outcome =
    spec.cli === "antigravity"
      ? parseAntigravityReply(result.stdout)
      : parseGeminiReply(result.stdout);
  if (!outcome.reply) {
    const stderr = result.stderr.trim().split("\n").slice(-LAST_LINES);
    fail(
      stream,
      model,
      [outcome.error, ...stderr].filter(Boolean).join(" ") ||
        `${spec.name} exited with code ${result.code}.`
    );
    return;
  }
  emitReply(
    stream,
    assistantMessage(
      model,
      replyContent(outcome.reply),
      zeroUsage(outcome.usage?.input, outcome.usage?.output)
    )
  );
};

/** A pi-ai provider served by one Google CLI on this computer. */
export const googleCliProvider = (
  spec: CliProviderSpec,
  runner: GoogleCliRunner
): Provider => {
  const streamSimple = (
    model: Model<Api>,
    context: TranscriptContext,
    options?: SimpleStreamOptions
  ): AssistantMessageEventStream => {
    const stream = createAssistantMessageEventStream();
    runOnce(spec, runner, model, context, options, stream).catch(
      (error: unknown) => {
        fail(
          stream,
          model,
          error instanceof Error ? error.message : String(error)
        );
      }
    );
    return stream;
  };
  return createProvider({
    id: spec.id,
    name: spec.name,
    auth: {
      apiKey: {
        name: spec.name,
        // Signed in = the CLI's own login on this computer; nothing to store.
        resolve: async () =>
          (await runner.signedIn(spec.cli))
            ? { auth: {}, source: `${spec.cli} login` }
            : undefined,
      },
    },
    models: spec.models.map((entry) => ({
      id: entry.id,
      name: entry.name,
      api: API,
      provider: spec.id,
      baseUrl: "",
      reasoning: false,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: CONTEXT_WINDOW,
      maxTokens: MAX_OUTPUT,
    })),
    api: { stream: streamSimple, streamSimple },
  });
};
