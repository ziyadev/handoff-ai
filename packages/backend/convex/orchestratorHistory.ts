import type { ContextHandler } from "@convex-dev/agent";
import type {
  LanguageModelUsage,
  ModelMessage,
  StepResult,
  ToolCallRepairFunction,
  ToolSet,
} from "ai";
import { asSchema, zodSchema } from "ai";
import { v } from "convex/values";
import {
  BROWSER_RESULT_MAX,
  ORCHESTRATOR_BROWSER_TOOLS,
} from "./browserToolNames";
import { contextBreakdownValidator } from "./contextBreakdown";
import type { ReasoningEffort } from "./threadModel";
import { DEFAULT_REASONING_EFFORT } from "./threadModel";
import type { ToolCallCutOffs } from "./toolCallCutOff";
import { cutOffToolCallText } from "./toolCallCutOff";

// What the orchestrator model sees of its own past (docs/threads-runtime-design.md,
// "Runtime choice"). The agent thread keeps every message as stored; this
// module shapes what is *sent* each step so one degenerate model output can't
// poison every later prompt:
// - tool-call inputs and tool results are clipped to HISTORY_PART_MAX chars
//   when replayed from past turns; in the turn that asked for them the read
//   tools' results keep more (TURN_PART_MAX_BY_TOOL),
// - "Invalid input for tool X: <the whole raw input>" errors become one line,
// - reasoning parts and OpenRouter `reasoning_details` are dropped from past
//   turns (the current turn keeps them, providers may need them mid-loop),
// - past turns are compacted (historyMemory.ts, Pi's compaction ported in
//   contextCompaction.ts): past a token threshold from the model's context
//   window the older part is summarized and only the summary plus the
//   recent turns are sent; older big tool results become one-line stubs.
//   Without that (a dry preview, a failed summary) they are bounded by count
//   (RECENT_MESSAGES) and size (HISTORY_CHAR_BUDGET), oldest dropped first;
//   the per-turn thread state (buildTurnState) carries the thread's
//   timeline for older context,
// - that thread state goes in front of the turn's prompt as sent, after the
//   history: the system prompt stays static (prompt cache) and the state is
//   never stored, so old states don't pile up in the agent thread,
// - what is sent takes turns (alternateTurns): a past turn that ended on a
//   tool call (every `wait`) is closed by a short assistant line before the
//   next prompt, and back-to-back prompts (a failed turn's, stored again by
//   its retry) are sent as one message.
// Pure module (no Convex functions); orchestratorAgent.ts wires it in and
// orchestratorStats.ts uses it for the dry preview and the stored repair.

/** Agent thread messages fetched as history each turn. */
export const RECENT_MESSAGES = 40;
/** Total history size sent per turn (JSON chars, ~4 chars per token). */
export const HISTORY_CHAR_BUDGET = 80_000;
/** One tool-call input or tool result as replayed. */
export const HISTORY_PART_MAX = 3000;
/** Per-tool overrides of HISTORY_PART_MAX (tool name -> max chars). */
export const HISTORY_PART_MAX_BY_TOOL: Readonly<Record<string, number>> = {};
/**
 * A browser result in the turn that called it: the page as the tool
 * returned it (BROWSER_RESULT_MAX of text), with room for its JSON wrapper's
 * escapes, so the turn reads the whole page it opened.
 */
export const BROWSER_TURN_PART_MAX = 2 * BROWSER_RESULT_MAX;

/**
 * Larger clips for the read tools' results in the turn that called them:
 * the lead sees what it asked for whole, while past turns' copies (sent
 * again every turn) stay at the history clip, or become a one-line stub
 * once older than the kept recent history (historyMemory.ts).
 */
export const TURN_PART_MAX_BY_TOOL: Readonly<Record<string, number>> = {
  ...Object.fromEntries(
    ORCHESTRATOR_BROWSER_TOOLS.map((name) => [name, BROWSER_TURN_PART_MAX])
  ),
  read_diff: 12_000,
  read_worker_transcript: 10_000,
  read_file: 8000,
  read_ci_failures: 8000,
  read_pr_feedback: 6000,
  read_worker_report: 4000,
};

/** The replay clip for one tool's call input / result. */
export const historyPartMax = (toolName: string | undefined): number =>
  (toolName === undefined ? undefined : HISTORY_PART_MAX_BY_TOOL[toolName]) ??
  HISTORY_PART_MAX;

/** The clip for one tool's call input / result in the current turn. */
export const turnPartMax = (toolName: string | undefined): number =>
  (toolName === undefined ? undefined : TURN_PART_MAX_BY_TOOL[toolName]) ??
  historyPartMax(toolName);
/**
 * Longest string the model may pass in a tool input field whose schema
 * declares no max length. A field with a declared max (zod `.max()`, JSON
 * Schema `maxLength`) gets that one instead (guardToolInputs).
 */
export const TOOL_INPUT_STRING_MAX = 4000;

const KB = 1024;
const CLIP_MARK = "…[clipped";
const INVALID_INPUT =
  /^(?:AI_\w+:\s*)?(?:Error repairing tool call:\s*)?Invalid input for tool [^:\s]+:/u;
const REPAIR_PREFIX =
  /^(?:AI_ToolCallRepairError:\s*)?Error repairing tool call:\s*/u;
const PARSE_FAILURE =
  /JSON ?Parse|JSON parsing failed|Unterminated|Unexpected token/u;

type Loose = Record<string, unknown>;

const isRecord = (value: unknown): value is Loose =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const kbOf = (chars: number) => Math.max(1, Math.round(chars / KB));

/** `text` cut to `max` chars plus a "…[clipped N KB]" marker. */
export const clipText = (text: string, max: number): string => {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max)}${CLIP_MARK} ${kbOf(text.length - max)} KB]`;
};

const jsonSize = (value: unknown): number => {
  try {
    // JSON.stringify(undefined) is undefined at runtime.
    const text: string | undefined = JSON.stringify(value);
    return text?.length ?? 0;
  } catch {
    return 0;
  }
};

const clipStrings = (value: unknown, max: number): unknown => {
  if (typeof value === "string") {
    return clipText(value, max);
  }
  if (Array.isArray(value)) {
    return value.map((item) => clipStrings(item, max));
  }
  if (isRecord(value)) {
    const out: Loose = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = clipStrings(item, max);
    }
    return out;
  }
  return value;
};

/**
 * A JSON value (tool-call input) at most about `max` chars: long strings are
 * clipped first, and what still doesn't fit becomes a clipped JSON string.
 */
export const clipJsonValue = (value: unknown, max: number): unknown => {
  const size = jsonSize(value);
  if (size <= max) {
    return value;
  }
  if (typeof value === "string") {
    return clipText(value, max);
  }
  const clipped = clipStrings(value, Math.floor(max / 2));
  if (jsonSize(clipped) <= max) {
    return clipped;
  }
  return clipText(JSON.stringify(value), max);
};

/** The one line the model gets back for a tool call it couldn't form. */
export const invalidToolInputText = (toolName: string, parseFailed = true) =>
  parseFailed
    ? `Invalid arguments for ${toolName} (could not parse). Call it again with valid, short JSON.`
    : `Invalid arguments for ${toolName} (did not match its schema). Call it again with valid, short JSON.`;

/**
 * Rewrites an AI SDK tool error that echoes the whole raw input
 * ("Invalid input for tool X: JSON parsing failed: Text: <265 KB>") and
 * strips the "Error repairing tool call:" prefix our repair produces.
 */
export const rewriteToolError = (toolName: string, text: string): string => {
  if (INVALID_INPUT.test(text)) {
    return invalidToolInputText(toolName, PARSE_FAILURE.test(text));
  }
  return text.replace(REPAIR_PREFIX, "");
};

const sanitizeOutput = (
  toolName: string,
  output: unknown,
  max: number
): unknown => {
  if (!isRecord(output)) {
    return output;
  }
  const { type, value } = output;
  if (type === "error-text" && typeof value === "string") {
    return {
      ...output,
      value: clipText(rewriteToolError(toolName, value), max),
    };
  }
  if (type === "text" && typeof value === "string") {
    return { ...output, value: clipText(value, max) };
  }
  if ((type === "json" || type === "error-json") && jsonSize(value) > max) {
    return {
      type: type === "json" ? "text" : "error-text",
      value: clipText(JSON.stringify(value), max),
    };
  }
  if (type === "content" && Array.isArray(value)) {
    return {
      ...output,
      value: value.map((item: unknown) =>
        isRecord(item) && item.type === "text" && typeof item.text === "string"
          ? { ...item, text: clipText(item.text, max) }
          : item
      ),
    };
  }
  return output;
};

/** providerOptions without OpenRouter's `reasoning_details` (undefined if empty). */
export const withoutReasoningDetails = (options: unknown): unknown => {
  if (!(isRecord(options) && isRecord(options.openrouter))) {
    return options;
  }
  if (!("reasoning_details" in options.openrouter)) {
    return options;
  }
  const { reasoning_details: _dropped, ...openrouter } = options.openrouter;
  const { openrouter: _old, ...rest } = options;
  const next: Loose =
    Object.keys(openrouter).length > 0 ? { ...rest, openrouter } : rest;
  return Object.keys(next).length > 0 ? next : undefined;
};

export interface SanitizeOptions {
  /** The current turn's messages: the read tools' larger clips apply. */
  currentTurn?: boolean;
  /** Drop reasoning parts and `reasoning_details` (past turns only). */
  dropReasoning: boolean;
  /** Max chars per tool-call input / tool result. */
  partMax?: number;
}

const setOrDelete = (part: Loose, key: string, value: unknown): Loose => {
  if (value === undefined) {
    const { [key]: _gone, ...rest } = part;
    return rest;
  }
  return { ...part, [key]: value };
};

const isReasoningPart = (part: unknown) =>
  isRecord(part) &&
  typeof part.type === "string" &&
  part.type.startsWith("reasoning");

const sanitizePart = (part: unknown, options: SanitizeOptions): unknown => {
  if (!isRecord(part)) {
    return part;
  }
  const partToolName =
    typeof part.toolName === "string" ? part.toolName : undefined;
  const max =
    options.partMax ??
    (options.currentTurn
      ? turnPartMax(partToolName)
      : historyPartMax(partToolName));
  let next: Loose = part;
  if (part.type === "tool-call") {
    next = { ...next, input: clipJsonValue(part.input, max) };
    // Stored agent messages duplicate the input as `args`.
    if ("args" in part) {
      next = { ...next, args: clipJsonValue(part.args, max) };
    }
  } else if (part.type === "tool-result") {
    const toolName = typeof part.toolName === "string" ? part.toolName : "tool";
    next = { ...next, output: sanitizeOutput(toolName, part.output, max) };
  }
  if (options.dropReasoning && "providerOptions" in next) {
    next = setOrDelete(
      next,
      "providerOptions",
      withoutReasoningDetails(next.providerOptions)
    );
  }
  return next;
};

/**
 * One message as it should be replayed: clipped tool parts, rewritten
 * invalid-input errors, and (with `dropReasoning`) no reasoning. Returns
 * null for an assistant message left with no content.
 */
export const sanitizeMessage = <Message extends { role: string }>(
  message: Message,
  options: SanitizeOptions
): Message | null => {
  const loose = message as unknown as Loose;
  let next: Loose = loose;
  if (Array.isArray(loose.content)) {
    const parts = (loose.content as unknown[])
      .filter((part) => !(options.dropReasoning && isReasoningPart(part)))
      .map((part) => sanitizePart(part, options));
    if (parts.length === 0 && loose.role === "assistant") {
      return null;
    }
    next = { ...next, content: parts };
  }
  if (options.dropReasoning && "providerOptions" in next) {
    next = setOrDelete(
      next,
      "providerOptions",
      withoutReasoningDetails(next.providerOptions)
    );
  }
  return next as unknown as Message;
};

export const sanitizeMessages = <Message extends { role: string }>(
  messages: readonly Message[],
  options: SanitizeOptions
): Message[] => {
  const out: Message[] = [];
  for (const message of messages) {
    const next = sanitizeMessage(message, options);
    if (next) {
      out.push(next);
    }
  }
  return out;
};

export const messagesChars = (messages: readonly unknown[]): number => {
  let total = 0;
  for (const message of messages) {
    total += jsonSize(message);
  }
  return total;
};

/**
 * The newest messages that fit `budget` chars, oldest dropped first, starting
 * at a user message so no tool result loses its call.
 */
export const fitHistoryBudget = <Message extends { role: string }>(
  messages: readonly Message[],
  budget: number = HISTORY_CHAR_BUDGET
): Message[] => {
  let start = messages.length;
  let used = 0;
  while (start > 0) {
    const size = jsonSize(messages[start - 1]);
    if (used + size > budget) {
      break;
    }
    used += size;
    start -= 1;
  }
  while (start < messages.length && messages[start]?.role !== "user") {
    start += 1;
  }
  return messages.slice(start);
};

/** Past turns as they are sent: sanitized, reasoning dropped, size-bounded. */
export const prepareHistory = <Message extends { role: string }>(
  messages: readonly Message[],
  budget: number = HISTORY_CHAR_BUDGET
): Message[] =>
  fitHistoryBudget(sanitizeMessages(messages, { dropReasoning: true }), budget);

/**
 * The assistant line that closes a past turn which ended on a tool result
 * (`wait`, `report`, a step cap), before the next turn's prompt.
 */
export const TURN_END_TEXT = "(end of turn)";

/**
 * The model's text without TURN_END_TEXT: a model that copies the line from
 * its history must not post it as a reply.
 */
export const withoutTurnEnd = (text: string): string =>
  text.includes(TURN_END_TEXT)
    ? text.replaceAll(TURN_END_TEXT, "").trim()
    : text;

type Part = Loose;

const partsOf = (content: unknown): Part[] => {
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }
  return Array.isArray(content) ? content.filter(isRecord) : [];
};

/** `extra` after `parts`, without a part `parts` already has (a re-sent prompt). */
const mergeParts = (parts: Part[], extra: Part[], dedupe: boolean): Part[] => {
  const seen = new Set(dedupe ? parts.map((part) => JSON.stringify(part)) : []);
  const out = [...parts];
  for (const part of extra) {
    const key = dedupe ? JSON.stringify(part) : "";
    if (!(dedupe && seen.has(key))) {
      seen.add(key);
      out.push(part);
    }
  }
  return out;
};

/**
 * The messages as the model must get them: user and assistant take turns.
 * Providers refuse anything else, and Claude with thinking on (Sonnet 5.6
 * can't turn it off) reads a prompt right after a tool result as still
 * answering that tool call: it then needs the call's thinking block, which
 * past turns don't keep, and refuses every follow-up with a 400
 * ("a final `assistant` message must start with a thinking block"). So:
 * - a tool result followed by a person's prompt gets TURN_END_TEXT from
 *   the assistant in between: the past turn is over;
 * - back-to-back user messages become one (identical parts once): a
 *   failed turn's prompt stays stored and its retry stores it again;
 * - back-to-back assistant messages become one.
 */
export const alternateTurns = <Message extends { role: string }>(
  messages: readonly Message[]
): Message[] => {
  const out: Loose[] = [];
  for (const message of messages as unknown as readonly Loose[]) {
    if (message.role === "user" && out.at(-1)?.role === "tool") {
      out.push({
        role: "assistant",
        content: [{ type: "text", text: TURN_END_TEXT }],
      });
    }
    const last = out.at(-1);
    const sameTurn =
      last !== undefined &&
      last.role === message.role &&
      (message.role === "user" || message.role === "assistant");
    if (sameTurn) {
      out[out.length - 1] = {
        ...last,
        content: mergeParts(
          partsOf(last.content),
          partsOf(message.content),
          message.role === "user"
        ),
      };
      continue;
    }
    out.push(message);
  }
  return out as unknown as Message[];
};

export interface HistoryStats {
  /** The older history was summarized this turn (historyMemory.ts). */
  compacted?: boolean;
  /** A summary failed and the clipped history went instead. */
  fellBack?: boolean;
  /** Chars of agent-thread history sent with the turn's first step. */
  historyChars: number;
  /** Messages of history sent. */
  historyMessages: number;
  /** pi-ai's estimate of the history's tokens as sent. */
  tokensSent?: number;
  /** Chars dropped or clipped from the fetched history. */
  trimmedChars: number;
}

/**
 * The prompt message(s) as sent with the turn's state in front of the first
 * one: `<state>\n\n<prompt>`. Only the sent copy changes; the stored prompt
 * message stays the bare events text.
 */
export const withTurnState = (
  prompt: readonly ModelMessage[],
  state: string | undefined
): ModelMessage[] => {
  const [first, ...rest] = prompt;
  if (!(state && first) || first.role !== "user") {
    return state ? [{ role: "user", content: state }, ...prompt] : [...prompt];
  }
  if (typeof first.content === "string") {
    return [{ ...first, content: `${state}\n\n${first.content}` }, ...rest];
  }
  return [
    {
      ...first,
      content: [{ type: "text", text: `${state}\n\n` }, ...first.content],
    },
    ...rest,
  ];
};

/**
 * An agent thread's history as it is replayed, with compaction
 * (historyMemory.ts): the summary of what came before the cut point, then
 * the messages since. `fetchedChars` is what was read before shaping.
 */
export type HistoryMemory = () => Promise<{
  fetchedChars: number;
  history: ModelMessage[];
}>;

/**
 * The agent's context hook: sanitized, budgeted history + this call's
 * prompt, with the turn's state (`state()`) put in front of the prompt.
 * With `memory` the history is the thread's compacted memory (the agent
 * fetches none itself); without, the fetched recent messages clipped.
 * Fills `stats` for the turn log.
 */
export const createHistoryContextHandler =
  (
    stats?: HistoryStats,
    state?: () => string | undefined,
    memory?: HistoryMemory
  ): ContextHandler =>
  async (_ctx, args) => {
    const replayed = memory
      ? await memory()
      : {
          history: prepareHistory([...args.search, ...args.recent]),
          fetchedChars: messagesChars(args.recent),
        };
    const { history } = replayed;
    const rest = sanitizeMessages(
      [
        ...args.inputMessages,
        ...withTurnState(args.inputPrompt, state?.()),
        ...args.existingResponses,
      ],
      { dropReasoning: false, currentTurn: true }
    );
    if (stats) {
      stats.historyChars = messagesChars(history);
      stats.historyMessages = history.length;
      stats.trimmedChars = Math.max(
        0,
        replayed.fetchedChars - stats.historyChars
      );
    }
    return alternateTurns([...history, ...rest]);
  };

/**
 * `prepareStep`: the current turn's own steps (after the fetched context)
 * get the same clipping, keeping reasoning. Returns undefined (no override)
 * when nothing changed.
 */
export const clipTurnMessages = (
  messages: ModelMessage[],
  initialCount: number
): ModelMessage[] | undefined => {
  const head = messages.slice(0, initialCount);
  const tail = messages.slice(initialCount);
  const clipped = sanitizeMessages(tail, {
    dropReasoning: false,
    currentTurn: true,
  });
  const changed =
    clipped.length !== tail.length ||
    clipped.some((message, index) => message !== tail[index]) ||
    messagesChars(clipped) !== messagesChars(tail);
  return changed ? [...head, ...clipped] : undefined;
};

/**
 * `repairToolCall`: never echo a malformed call's raw input back. Throwing
 * makes the AI SDK record a short tool error ("Error repairing tool call:
 * <this>"), which `rewriteToolError` trims further on replay.
 */
export const refuseInvalidToolCall: ToolCallRepairFunction<ToolSet> = ({
  toolCall,
  error,
}) => {
  if (error.name === "AI_NoSuchToolError") {
    return Promise.reject(
      new Error(
        `Unknown tool ${toolCall.toolName.slice(0, 64)}. Use one of your listed tools.`
      )
    );
  }
  return Promise.reject(
    new Error(
      invalidToolInputText(
        toolCall.toolName,
        PARSE_FAILURE.test(error.message.slice(0, 2000))
      )
    )
  );
};

/**
 * `refuseInvalidToolCall` that also knows this turn's cut-off calls: one the
 * output cap cut off (toolCallCutOff.ts) says so, with what to do instead.
 */
export const refuseInvalidToolCallWith =
  (cutOffs: ToolCallCutOffs): ToolCallRepairFunction<ToolSet> =>
  (options) => {
    const cutOff = cutOffs.byId.get(options.toolCall.toolCallId);
    if (cutOff) {
      return Promise.reject(
        new Error(cutOffToolCallText(cutOff.toolName, cutOff.outputTokens))
      );
    }
    return refuseInvalidToolCall(options);
  };

const childEntries = (value: unknown): [string, unknown][] => {
  if (Array.isArray(value)) {
    return value.map((item, index) => [String(index), item]);
  }
  return isRecord(value) ? Object.entries(value) : [];
};

export interface OversizedField {
  chars: number;
  max: number;
  path: string;
}

const SCHEMA_COMBINERS = ["anyOf", "oneOf", "allOf"] as const;

/** A local `$ref` ("#/definitions/x", "#/$defs/x") within `root`. */
const resolveRef = (ref: string, root: Loose): unknown => {
  if (!ref.startsWith("#")) {
    return;
  }
  let node: unknown = root;
  for (const part of ref.slice(1).split("/")) {
    if (part === "") {
      continue;
    }
    const key = decodeURIComponent(part)
      .replaceAll("~1", "/")
      .replaceAll("~0", "~");
    node = isRecord(node) ? node[key] : undefined;
  }
  return node;
};

/**
 * The JSON Schema nodes a value at one spot may match: the node itself, the
 * node its `$ref` points to, and every anyOf / oneOf / allOf branch.
 */
const alternatives = (
  node: unknown,
  root: Loose,
  seen: Set<unknown> = new Set()
): Loose[] => {
  if (!isRecord(node) || seen.has(node)) {
    return [];
  }
  seen.add(node);
  const found: Loose[] = [node];
  const target =
    typeof node.$ref === "string" ? resolveRef(node.$ref, root) : undefined;
  found.push(...alternatives(target, root, seen));
  for (const combiner of SCHEMA_COMBINERS) {
    const branches = node[combiner];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        found.push(...alternatives(branch, root, seen));
      }
    }
  }
  return found;
};

/** The schema of an array item / object property, from each alternative. */
const childSchemas = (
  nodes: readonly Loose[],
  key: string,
  inArray: boolean
): unknown[] =>
  nodes.map((node) => {
    if (inArray) {
      const { items, additionalItems } = node;
      return Array.isArray(items)
        ? (items[Number(key)] ?? additionalItems)
        : items;
    }
    const { properties, additionalProperties } = node;
    if (isRecord(properties) && key in properties) {
      return properties[key];
    }
    return isRecord(additionalProperties) ? additionalProperties : undefined;
  });

const describesString = (node: Loose): boolean => {
  const { type } = node;
  return (
    type === "string" ||
    (Array.isArray(type) && type.includes("string")) ||
    typeof node.maxLength === "number"
  );
};

/**
 * A string's limit at one spot: the largest `maxLength` the matching schema
 * nodes declare (a string node without one counts TOOL_INPUT_STRING_MAX),
 * or TOOL_INPUT_STRING_MAX where the schema says nothing about strings.
 */
const stringLimit = (nodes: readonly Loose[]): number => {
  let limit: number | undefined;
  for (const node of nodes) {
    if (describesString(node)) {
      const max =
        typeof node.maxLength === "number"
          ? node.maxLength
          : TOOL_INPUT_STRING_MAX;
      limit = Math.max(limit ?? 0, max);
    }
  }
  return limit ?? TOOL_INPUT_STRING_MAX;
};

/**
 * The first string in a tool input over its limit, or null. Each field's
 * limit comes from the tool's input JSON Schema (`maxLength` at that path,
 * inside arrays, records, unions and refs too); fields it declares no max
 * for are held to TOOL_INPUT_STRING_MAX.
 */
export const oversizedField = (
  input: unknown,
  schema?: unknown
): OversizedField | null => {
  const root: Loose = isRecord(schema) ? schema : {};
  const walk = (
    value: unknown,
    nodes: readonly Loose[],
    path: string
  ): OversizedField | null => {
    if (typeof value === "string") {
      const max = stringLimit(nodes);
      return value.length > max ? { path, chars: value.length, max } : null;
    }
    const inArray = Array.isArray(value);
    for (const [key, item] of childEntries(value)) {
      const next = childSchemas(nodes, key, inArray).flatMap((node) =>
        alternatives(node, root)
      );
      const found = walk(item, next, path ? `${path}.${key}` : key);
      if (found) {
        return found;
      }
    }
    return null;
  };
  return walk(
    input,
    alternatives(schema, root),
    isRecord(input) ? "" : "input"
  );
};

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { then?: unknown }).then === "function";

/** Each tool input schema's JSON Schema, converted once (the schemas are module constants). */
const jsonSchemas = new WeakMap<object, unknown>();

/**
 * A tool's input schema as JSON Schema, the AI SDK's way (`asSchema`: zod 3
 * and 4, Standard Schema, `jsonSchema()` as MCP tools use). Undefined when it
 * can't be converted: every field then gets TOOL_INPUT_STRING_MAX.
 */
export const toolInputJsonSchema = (
  inputSchema: unknown
): unknown | PromiseLike<unknown> => {
  if (
    !(
      (typeof inputSchema === "object" && inputSchema !== null) ||
      typeof inputSchema === "function"
    )
  ) {
    return;
  }
  if (jsonSchemas.has(inputSchema)) {
    return jsonSchemas.get(inputSchema);
  }
  let converted: unknown;
  try {
    converted = asSchema(
      inputSchema as Parameters<typeof asSchema>[0]
    ).jsonSchema;
  } catch {
    converted = undefined;
  }
  if (isPromiseLike(converted)) {
    const pending = Promise.resolve(converted).then(
      (resolved) => {
        jsonSchemas.set(inputSchema, resolved);
        return resolved;
      },
      () => {
        jsonSchemas.set(inputSchema, undefined);
      }
    );
    jsonSchemas.set(inputSchema, pending);
    return pending;
  }
  jsonSchemas.set(inputSchema, converted);
  return converted;
};

export const oversizedFieldText = (toolName: string, field: OversizedField) =>
  `${field.path} is too long (${kbOf(field.chars)} KB; max ${kbOf(field.max)} KB). Shorten it and call ${toolName} again.`;

/** Each zod tool schema as sent, converted once (the schemas are module constants). */
/** Refs are used when the inlined schema is at least this many times bigger. */
const SHARED_SCHEMA_GAIN = 2;
const sharedSchemas = new WeakMap<object, unknown>();

const isZodSchema = (
  value: unknown
): value is Parameters<typeof zodSchema>[0] =>
  typeof value === "object" && value !== null && "_zod" in value;

/**
 * A zod tool schema as the model gets it: a sub-schema used in more than
 * one place goes once under `$defs` and is referenced (`useReferences`).
 * Inlined, create_app's component and action unions repeated hundreds of
 * times: 440 KB of schema (over 100k tokens) went with every request of
 * every chat turn. Schemas that refs wouldn't shrink by half, and non-zod
 * ones, are returned as they are.
 */
export const sharedToolSchema = <T>(inputSchema: T): T => {
  if (!isZodSchema(inputSchema)) {
    return inputSchema;
  }
  const known = sharedSchemas.get(inputSchema);
  if (known) {
    return known as T;
  }
  let chosen: unknown = inputSchema;
  try {
    const shared = zodSchema(inputSchema, { useReferences: true });
    const sizeOf = (schema: unknown) =>
      jsonSize(schema) || Number.POSITIVE_INFINITY;
    // Only where it saves much: a schema with a few small repeats is
    // clearer, and no bigger, inlined.
    if (
      sizeOf(shared.jsonSchema) * SHARED_SCHEMA_GAIN <
      sizeOf(zodSchema(inputSchema).jsonSchema)
    ) {
      chosen = shared;
    }
  } catch {
    chosen = inputSchema;
  }
  sharedSchemas.set(inputSchema, chosen);
  return chosen as T;
};

/**
 * Every tool's input schema sent with shared parts once (sharedToolSchema),
 * and its `execute` wrapped so an input with a string over its limit
 * (oversizedField: the tool schema's own max, else TOOL_INPUT_STRING_MAX)
 * is refused with one short line (`{ ok: false, error }`) instead of running.
 */
export const guardToolInputs = (tools: ToolSet): ToolSet => {
  const guarded: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    const { execute } = tool;
    const inputSchema = sharedToolSchema(tool.inputSchema);
    if (!execute) {
      guarded[name] = { ...tool, inputSchema } as typeof tool;
      continue;
    }
    guarded[name] = {
      ...tool,
      inputSchema,
      // A method, not an arrow: @convex-dev/agent tools read `this.ctx`.
      execute(this: unknown, input: unknown, options: unknown) {
        const run = (resolved: unknown): unknown => {
          const field = oversizedField(input, resolved);
          if (field) {
            return { ok: false, error: oversizedFieldText(name, field) };
          }
          return (
            execute as (this: unknown, ...args: unknown[]) => unknown
          ).call(this, input, options);
        };
        const schema = toolInputJsonSchema(inputSchema);
        return isPromiseLike(schema)
          ? Promise.resolve(schema).then(run)
          : run(schema);
      },
    } as typeof tool;
  }
  return guarded;
};

export interface TurnUsage {
  cachedInputTokens: number;
  inputTokens: number;
  /** The largest single step's prompt (input tokens). */
  maxStepInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  steps: number;
}

const tokens = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/** Token totals over a turn's steps (from the AI SDK usage). */
export const turnUsage = (
  steps: readonly Pick<StepResult<ToolSet>, "usage">[]
): TurnUsage => {
  const total: TurnUsage = {
    steps: steps.length,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    maxStepInputTokens: 0,
  };
  for (const step of steps) {
    const usage: Partial<LanguageModelUsage> = step.usage ?? {};
    const input = tokens(usage.inputTokens);
    total.inputTokens += input;
    total.cachedInputTokens += tokens(usage.inputTokenDetails?.cacheReadTokens);
    total.outputTokens += tokens(usage.outputTokens);
    total.reasoningTokens += tokens(usage.outputTokenDetails?.reasoningTokens);
    total.maxStepInputTokens = Math.max(total.maxStepInputTokens, input);
  }
  return total;
};

export const formatTurnUsage = (usage: TurnUsage): string =>
  `in ${usage.inputTokens} (cached ${usage.cachedInputTokens}, max step ${usage.maxStepInputTokens}), out ${usage.outputTokens} (reasoning ${usage.reasoningTokens})`;

/** Turns kept per thread in `orchestratorTurnStats` (newest). */
export const TURN_STATS_KEEP = 20;

/** One orchestrator turn's usage (table `orchestratorTurnStats`). */
export const orchestratorTurnStatFields = {
  threadId: v.id("threads"),
  /** The specialist's key; absent = the lead. */
  agentKey: v.optional(v.string()),
  at: v.number(),
  modelId: v.string(),
  steps: v.number(),
  inputTokens: v.number(),
  cachedInputTokens: v.number(),
  outputTokens: v.number(),
  reasoningTokens: v.number(),
  maxStepInputTokens: v.number(),
  costUsd: v.number(),
  historyChars: v.number(),
  historyMessages: v.number(),
  failed: v.optional(v.boolean()),
  /** What the turn's last model request carried, by kind (contextBreakdown.ts). */
  context: v.optional(contextBreakdownValidator),
};

export const ORCHESTRATOR_TEMPERATURE = 0.3;

const isAnthropic = (slug: string) => slug.startsWith("anthropic/");
/** GPT reasoning models via the local gateway (ChatGPT subscription / API). */
const isGpt = (slug: string) =>
  slug.startsWith("openai-codex/") || slug.startsWith("openai/");

/**
 * The turn's sampling temperature, or undefined to leave it out. OpenRouter's
 * Anthropic endpoints don't list `temperature` as supported, so with
 * `require_parameters` sending it routes nowhere ("No endpoints found that
 * can handle the requested parameters").
 */
export const orchestratorTemperature = (slug: string): number | undefined =>
  isAnthropic(slug) || isGpt(slug) ? undefined : ORCHESTRATOR_TEMPERATURE;

/**
 * OpenRouter model settings per model. GLM reasons by default and can't turn
 * it off (flash rejects `none`), so it gets an effort (low unless the thread
 * picked one, threadAgents.reasoningEffort); Claude models leave
 * reasoning off (setting an effort would turn extended thinking on) and get
 * Anthropic automatic prompt caching (top-level `cache_control`). GPT
 * models (local gateway) are reasoning models and take the effort too; they
 * get no temperature (Responses-API reasoning models reject one).
 */
export const openRouterModelSettings = (
  slug: string,
  effort: ReasoningEffort = DEFAULT_REASONING_EFFORT
): {
  cache_control?: { type: "ephemeral" };
  reasoning?: { effort: ReasoningEffort };
} => {
  if (slug.startsWith("z-ai/") || isGpt(slug)) {
    return { reasoning: { effort } };
  }
  if (isAnthropic(slug)) {
    return { cache_control: { type: "ephemeral" } };
  }
  return {};
};

/**
 * Claude: the (static) system prompt as a system message with a cache
 * breakpoint, so it is reused across turns. Other models cache prefixes on
 * their own and get the instructions unchanged.
 */
export const cacheableInstructions = (
  instructions: string,
  slug: string
):
  | string
  | {
      role: "system";
      content: string;
      providerOptions?: {
        openrouter: { cacheControl: { type: "ephemeral" } };
      };
    }[] => {
  if (!isAnthropic(slug)) {
    return instructions;
  }
  return [
    {
      role: "system",
      content: instructions,
      providerOptions: {
        openrouter: { cacheControl: { type: "ephemeral" } },
      },
    },
  ];
};
