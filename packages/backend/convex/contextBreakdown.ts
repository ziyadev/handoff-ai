import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Middleware,
} from "@ai-sdk/provider";
import {
  estimateTextAndImageContentTokens,
  estimateTextTokens,
} from "@earendil-works/pi-ai/utils/estimate";
import type { Infer } from "convex/values";
import { v } from "convex/values";
import { COMPACTION_SUMMARY_PREFIX, toolOutputText } from "./contextCompaction";

// What one model request carried, by kind, for the composer's context card
// (orchestratorStats.contextUsage). It is measured from the request itself:
// `requestCaptureMiddleware` sits on the turn's language model and sees the
// exact prompt and tool list the AI SDK hands the provider, after the
// history, compaction, thread state and clipping (orchestratorHistory.ts,
// historyMemory.ts) have shaped it. So the split can't drift from what is
// really sent.
// - Every char of the request (each message and tool definition as JSON,
//   file bytes as their base64 length) goes to exactly one category; a
//   message's own wrapper (role, ids) goes with its largest part.
// - Tokens are pi-ai's estimates (chars / 3.5, an image as 4800 chars),
//   the same estimator compaction uses. When the provider reported the
//   request's input tokens, every category is scaled so they add up to it.
// Pure module; orchestratorAgent.ts captures and stores, the composer shows.

export const CONTEXT_CATEGORIES = [
  "system",
  "tools",
  "state",
  "summary",
  "messages",
  "toolCalls",
  "toolResults",
  "files",
] as const;

export type ContextCategory = (typeof CONTEXT_CATEGORIES)[number];

/** Tool groups a tool result is counted under (largest first in the card). */
export const TOOL_GROUPS = [
  "browser",
  "files",
  "apps",
  "tasks",
  "integrations",
  "other",
] as const;

export type ToolGroup = (typeof TOOL_GROUPS)[number];

/** Largest tool results kept per request. */
export const TOP_TOOL_RESULTS = 5;

const LABEL_MAX = 48;
/** pi-ai's ESTIMATED_IMAGE_CHARS, as tokens (one image block). */
const IMAGE_TOKENS = estimateTextAndImageContentTokens([
  { type: "image", data: "", mimeType: "image/png" },
]);
const BASE64_BYTES_PER_CHAR = 0.75;
const BASE64_GROUP_BYTES = 3;
const BASE64_GROUP_CHARS = 4;
const PAGE_URL = /Page URL:\s*(?<url>\S+)/u;
const FILE_TOOL = /file|folder|diff/u;
const APP_TOOL = /app|artifact|database|record|ui/u;
const TASK_TOOL = /task|worker|thread|routine|delegate|handoff|message|report/u;
const MCP_PREFIX = /^mcp__/u;
const HINT_KEYS = [
  "url",
  "path",
  "file",
  "filename",
  "name",
  "title",
  "query",
  "slug",
  "key",
  "ref",
  "element",
] as const;

type Loose = Record<string, unknown>;

const isRecord = (value: unknown): value is Loose =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const base64Length = (bytes: number) =>
  Math.ceil(bytes / BASE64_GROUP_BYTES) * BASE64_GROUP_CHARS;

/**
 * JSON chars of a value as a provider would get it: binary file data counts
 * as its base64 text, a URL as its href.
 */
export const requestChars = (value: unknown): number => {
  let extra = 0;
  let text: string | undefined;
  try {
    text = JSON.stringify(value, (_key, item: unknown) => {
      if (item instanceof Uint8Array) {
        extra += base64Length(item.byteLength);
        return "";
      }
      if (item instanceof ArrayBuffer) {
        extra += base64Length(item.byteLength);
        return "";
      }
      return item;
    });
  } catch {
    text = undefined;
  }
  return (text?.length ?? 0) + extra;
};

const safeJson = (value: unknown): string => {
  try {
    const text: string | undefined = JSON.stringify(value);
    return text ?? "";
  } catch {
    return "";
  }
};

/** The group a tool's results are counted under, from its name. */
export const toolGroupOf = (toolName: string): ToolGroup => {
  const name = toolName.toLowerCase();
  if (name.startsWith("browser") || name.includes("__browser")) {
    return "browser";
  }
  if (name.startsWith("mcp__")) {
    return "integrations";
  }
  if (FILE_TOOL.test(name)) {
    return "files";
  }
  if (APP_TOOL.test(name)) {
    return "apps";
  }
  if (TASK_TOOL.test(name)) {
    return "tasks";
  }
  return "other";
};

/** "browser_snapshot" -> "browser snapshot"; "mcp__github__list" -> "github list". */
export const toolDisplayName = (toolName: string): string =>
  toolName
    .replace(MCP_PREFIX, "")
    .replaceAll("__", " ")
    .replaceAll("_", " ")
    .trim();

const hostOf = (url: string): string | undefined => {
  try {
    const { hostname, port } = new URL(url);
    return port ? `${hostname}:${port}` : hostname || undefined;
  } catch {
    // Not a URL: no host.
  }
};

const clipLabel = (text: string) =>
  text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text;

/** What a tool call was about, in a few words: a page's host, a file's path. */
export const toolCallHint = (
  input: unknown,
  resultText = ""
): string | undefined => {
  if (isRecord(input)) {
    for (const key of HINT_KEYS) {
      const value = input[key];
      if (typeof value === "string" && value.trim()) {
        return clipLabel(
          key === "url" ? (hostOf(value) ?? value) : value.trim()
        );
      }
    }
  }
  const url = PAGE_URL.exec(resultText.slice(0, 2000))?.groups?.url;
  return url ? hostOf(url) : undefined;
};

interface Piece {
  category: ContextCategory;
  chars: number;
  tokens: number;
  /** Set on a tool result. */
  toolResult?: { group: ToolGroup; label: string };
}

interface MeasureContext {
  /** Tool-call inputs of the request by call id (for result labels). */
  inputs: Map<string, unknown>;
  /** The turn's thread state, put in front of the prompt (withTurnState). */
  state?: string;
}

const fileTokens = (part: Loose): number => {
  const mediaType = typeof part.mediaType === "string" ? part.mediaType : "";
  if (mediaType.startsWith("image/")) {
    return IMAGE_TOKENS;
  }
  const { data } = part;
  if (isRecord(data)) {
    if (data.type === "text" && typeof data.text === "string") {
      return estimateTextTokens(data.text);
    }
    if (data.type === "data") {
      const inner = data.data;
      if (typeof inner === "string") {
        return Math.ceil((inner.length * BASE64_BYTES_PER_CHAR) / 3.5);
      }
      if (inner instanceof Uint8Array) {
        return Math.ceil(inner.byteLength / 3.5);
      }
    }
    return IMAGE_TOKENS;
  }
  if (typeof data === "string") {
    return Math.ceil((data.length * BASE64_BYTES_PER_CHAR) / 3.5);
  }
  if (data instanceof Uint8Array) {
    return Math.ceil(data.byteLength / 3.5);
  }
  return IMAGE_TOKENS;
};

/** pi-ai's estimate of a tool result: its text, each image as one image. */
const toolResultTokens = (output: unknown): number => {
  if (
    isRecord(output) &&
    output.type === "content" &&
    Array.isArray(output.value)
  ) {
    let tokens = 0;
    for (const item of output.value) {
      if (!isRecord(item)) {
        continue;
      }
      tokens +=
        item.type === "text" && typeof item.text === "string"
          ? estimateTextTokens(item.text)
          : fileTokens(item);
    }
    return tokens;
  }
  return estimateTextTokens(toolOutputText(output));
};

/** The quoted JSON chars of a string, without its quotes. */
const stringChars = (text: string) => requestChars(text) - 2;

const userTextPieces = (part: Loose, context: MeasureContext): Piece[] => {
  const text = typeof part.text === "string" ? part.text : "";
  const chars = requestChars(part);
  if (text.startsWith(COMPACTION_SUMMARY_PREFIX)) {
    return [{ category: "summary", chars, tokens: estimateTextTokens(text) }];
  }
  const { state } = context;
  if (state && text.startsWith(state)) {
    const rest = text.slice(state.length);
    if (rest.trim() === "") {
      return [{ category: "state", chars, tokens: estimateTextTokens(text) }];
    }
    const stateChars = stringChars(state);
    return [
      {
        category: "state",
        chars: stateChars,
        tokens: estimateTextTokens(state),
      },
      {
        category: "messages",
        chars: chars - stateChars,
        tokens: estimateTextTokens(rest),
      },
    ];
  }
  return [{ category: "messages", chars, tokens: estimateTextTokens(text) }];
};

const toolResultPiece = (part: Loose, context: MeasureContext): Piece => {
  const toolName = typeof part.toolName === "string" ? part.toolName : "tool";
  const callId = typeof part.toolCallId === "string" ? part.toolCallId : "";
  const hint = toolCallHint(
    context.inputs.get(callId),
    toolOutputText(part.output)
  );
  const name = toolDisplayName(toolName);
  return {
    category: "toolResults",
    chars: requestChars(part),
    tokens: toolResultTokens(part.output),
    toolResult: {
      group: toolGroupOf(toolName),
      label: hint ? `${name} · ${hint}` : name,
    },
  };
};

const partPieces = (
  role: string,
  part: unknown,
  context: MeasureContext
): Piece[] => {
  if (!isRecord(part)) {
    return [];
  }
  const chars = requestChars(part);
  switch (part.type) {
    case "text":
      if (role === "user") {
        return userTextPieces(part, context);
      }
      return [
        {
          category: "messages",
          chars,
          tokens: estimateTextTokens(
            typeof part.text === "string" ? part.text : ""
          ),
        },
      ];
    case "reasoning":
      return [
        {
          category: "messages",
          chars,
          tokens: estimateTextTokens(
            typeof part.text === "string" ? part.text : ""
          ),
        },
      ];
    case "file":
    case "reasoning-file":
      return [{ category: "files", chars, tokens: fileTokens(part) }];
    case "tool-call":
      return [
        {
          category: "toolCalls",
          chars,
          tokens: estimateTextTokens(
            `${String(part.toolName ?? "")}${safeJson(part.input)}`
          ),
        },
      ];
    case "tool-result":
      return [toolResultPiece(part, context)];
    case "tool-approval-response":
      return [
        {
          category: "toolResults",
          chars,
          tokens: estimateTextTokens(safeJson(part)),
        },
      ];
    default:
      return [{ category: "messages", chars, tokens: 0 }];
  }
};

/** A whole message's pieces; its wrapper chars go with its largest piece. */
const messagePieces = (message: unknown, context: MeasureContext): Piece[] => {
  const chars = requestChars(message);
  if (!isRecord(message)) {
    return [{ category: "messages", chars, tokens: 0 }];
  }
  const role = String(message.role ?? "");
  if (role === "system") {
    const text = typeof message.content === "string" ? message.content : "";
    return [{ category: "system", chars, tokens: estimateTextTokens(text) }];
  }
  const parts = Array.isArray(message.content) ? message.content : [];
  const pieces = parts.flatMap((part) => partPieces(role, part, context));
  const wrapper = chars - pieces.reduce((sum, piece) => sum + piece.chars, 0);
  let [largest] = pieces;
  for (const piece of pieces) {
    if (largest === undefined || piece.chars > largest.chars) {
      largest = piece;
    }
  }
  const owner: ContextCategory = largest?.category ?? "messages";
  return [...pieces, { category: owner, chars: wrapper, tokens: 0 }];
};

const callInputs = (prompt: readonly unknown[]): Map<string, unknown> => {
  const inputs = new Map<string, unknown>();
  for (const message of prompt) {
    if (!(isRecord(message) && Array.isArray(message.content))) {
      continue;
    }
    for (const part of message.content) {
      if (
        isRecord(part) &&
        part.type === "tool-call" &&
        typeof part.toolCallId === "string"
      ) {
        inputs.set(part.toolCallId, part.input);
      }
    }
  }
  return inputs;
};

export interface MeasuredRequest {
  /** pi-ai estimate and chars per category (every category present). */
  categories: Record<ContextCategory, { chars: number; tokens: number }>;
  messageCount: number;
  /** All chars of the request (messages + tool definitions). */
  requestChars: number;
  /** The request carried a compaction summary. */
  summarized: boolean;
  toolCount: number;
  /** Each tool result, largest estimate first. */
  toolResults: { group: ToolGroup; label: string; tokens: number }[];
}

/** The parts of a model request this module reads. */
export type ModelRequest = Pick<LanguageModelV4CallOptions, "prompt" | "tools">;

/** Splits one model request into its kinds (pi-ai estimates, chars). */
export const measureRequest = (
  request: ModelRequest,
  options: { state?: string } = {}
): MeasuredRequest => {
  const prompt: readonly unknown[] = request.prompt;
  const tools: readonly unknown[] = request.tools ?? [];
  const context: MeasureContext = {
    inputs: callInputs(prompt),
    state: options.state,
  };
  const categories = Object.fromEntries(
    CONTEXT_CATEGORIES.map((key) => [key, { chars: 0, tokens: 0 }])
  ) as Record<ContextCategory, { chars: number; tokens: number }>;
  const toolResults: MeasuredRequest["toolResults"] = [];
  let total = 0;
  const add = (piece: Piece) => {
    const slot = categories[piece.category];
    slot.chars += piece.chars;
    slot.tokens += piece.tokens;
    total += piece.chars;
    if (piece.toolResult) {
      toolResults.push({ ...piece.toolResult, tokens: piece.tokens });
    }
  };
  for (const message of prompt) {
    for (const piece of messagePieces(message, context)) {
      add(piece);
    }
  }
  for (const tool of tools) {
    add({
      category: "tools",
      chars: requestChars(tool),
      tokens: estimateTextTokens(safeJson(tool)),
    });
  }
  toolResults.sort((a, b) => b.tokens - a.tokens);
  return {
    categories,
    toolResults,
    requestChars: total,
    messageCount: prompt.length,
    toolCount: tools.length,
    summarized: categories.summary.chars > 0,
  };
};

export const contextBreakdownValidator = v.object({
  /** Tokens per category, in CONTEXT_CATEGORIES order (zeros kept). */
  categories: v.array(
    v.object({ key: v.string(), tokens: v.number(), chars: v.number() })
  ),
  /** Tool-result tokens by tool group, largest first (empty groups left out). */
  toolGroups: v.array(
    v.object({ group: v.string(), tokens: v.number(), count: v.number() })
  ),
  /** The largest tool results ("browser snapshot · x.com"). */
  topToolResults: v.array(v.object({ label: v.string(), tokens: v.number() })),
  /** Sum of the categories: the provider's input tokens when it reported them. */
  totalTokens: v.number(),
  /** False when the total is the provider's own count. */
  estimated: v.boolean(),
  requestChars: v.number(),
  messageCount: v.number(),
  toolCount: v.number(),
  /** The request carried a compaction summary (earlier context summarized). */
  summarized: v.boolean(),
  /** The model's context window (tokens). */
  contextWindow: v.number(),
  /** Tokens kept free for the reply (the request's max output). */
  outputReserve: v.number(),
  /**
   * Where history compaction kicks in, on the same scale as `totalTokens`:
   * the fixed part (system, tools, thread state) plus the history threshold.
   */
  compactAtTokens: v.number(),
});

export type ContextBreakdown = Infer<typeof contextBreakdownValidator>;

/** Rounds `values` so they add up to `total` (largest remainder). */
export const roundToTotal = (
  values: readonly number[],
  total: number
): number[] => {
  const floors = values.map((value) => Math.floor(value));
  let left = total - floors.reduce((sum, value) => sum + value, 0);
  const order = values
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest);
  for (const { index } of order) {
    if (left <= 0) {
      break;
    }
    floors[index] = (floors[index] ?? 0) + 1;
    left -= 1;
  }
  return floors;
};

/**
 * How far a provider's count may be from pi-ai's estimate and still be
 * trusted for this request: further off, it counts something else (cache
 * reads left out, a gateway's placeholder) and the estimate is shown.
 */
const REPORT_BAND = { min: 0.25, max: 4 } as const;

const plausibleReport = (
  inputTokens: number | undefined,
  estimate: number
): number | undefined => {
  if (inputTokens === undefined || !(inputTokens > 0) || estimate <= 0) {
    return;
  }
  const ratio = inputTokens / estimate;
  return ratio >= REPORT_BAND.min && ratio <= REPORT_BAND.max
    ? Math.round(inputTokens)
    : undefined;
};

/**
 * The stored breakdown: categories scaled to the provider's input tokens
 * when it reported a plausible count, else pi-ai's estimates as they are.
 */
export const contextBreakdown = (
  measured: MeasuredRequest,
  options: {
    compactThreshold: number;
    contextWindow: number;
    inputTokens?: number;
    outputReserve: number;
  }
): ContextBreakdown => {
  const estimate = CONTEXT_CATEGORIES.reduce(
    (sum, key) => sum + measured.categories[key].tokens,
    0
  );
  const reported = plausibleReport(options.inputTokens, estimate);
  const totalTokens = reported ?? estimate;
  const factor = estimate > 0 ? totalTokens / estimate : 0;
  const scaled = roundToTotal(
    CONTEXT_CATEGORIES.map((key) => measured.categories[key].tokens * factor),
    estimate > 0 ? totalTokens : 0
  );
  const groups = new Map<string, { tokens: number; count: number }>();
  for (const result of measured.toolResults) {
    const slot = groups.get(result.group) ?? { tokens: 0, count: 0 };
    slot.tokens += result.tokens;
    slot.count += 1;
    groups.set(result.group, slot);
  }
  const resultsAt = CONTEXT_CATEGORIES.indexOf("toolResults");
  const groupList = [...groups.entries()];
  const groupTokens = roundToTotal(
    groupList.map(([, slot]) => slot.tokens * factor),
    groupList.length > 0 ? (scaled[resultsAt] ?? 0) : 0
  );
  const fixed =
    measured.categories.system.tokens +
    measured.categories.tools.tokens +
    measured.categories.state.tokens;
  return {
    categories: CONTEXT_CATEGORIES.map((key, index) => ({
      key,
      tokens: scaled[index] ?? 0,
      chars: measured.categories[key].chars,
    })),
    toolGroups: groupList
      .map(([group, slot], index) => ({
        group,
        tokens: groupTokens[index] ?? 0,
        count: slot.count,
      }))
      .sort((a, b) => b.tokens - a.tokens),
    topToolResults: measured.toolResults
      .slice(0, TOP_TOOL_RESULTS)
      .map((result) => ({
        label: result.label,
        tokens: Math.round(result.tokens * factor),
      })),
    totalTokens,
    estimated: reported === undefined,
    requestChars: measured.requestChars,
    messageCount: measured.messageCount,
    toolCount: measured.toolCount,
    summarized: measured.summarized,
    contextWindow: options.contextWindow,
    outputReserve: options.outputReserve,
    compactAtTokens: Math.round(
      (fixed + options.compactThreshold) * (factor > 0 ? factor : 1)
    ),
  };
};

/**
 * Language-model middleware that hands each request's call options (the
 * prompt and tools exactly as the provider gets them) to `onRequest`,
 * unchanged. Put it last so it sees what the other middleware made.
 */
export const requestCaptureMiddleware = (
  onRequest: (request: ModelRequest) => void
): LanguageModelV4Middleware => ({
  specificationVersion: "v4",
  transformParams: ({ params }) => {
    onRequest(params);
    return Promise.resolve(params);
  },
});
