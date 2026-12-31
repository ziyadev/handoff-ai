import type {
  TextContent,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";
import {
  estimateMessageTokens,
  estimateTextTokens,
} from "@earendil-works/pi-ai/utils/estimate";
import type { ModelMessage } from "ai";

// Context compaction for long orchestrator threads: Pi's own (pi-coding-agent
// 1.11.0, dist/core/compaction/{compaction,utils}.js and core/messages.js),
// ported to the AI SDK messages @convex-dev/agent stores. pi-coding-agent
// exports these functions, but only over its session entries
// (`SessionEntry`, `AgentMessage`) and through its package root, which pulls
// in the whole coding agent (terminal UI, file tools, child processes) that
// the Convex runtime can't load. So the pieces are carried over as written:
// - the summary prompts and the summarizer's system prompt, word for word,
// - `serializeConversation` (tool results cut to 2000 chars, no thinking),
// - `findCutPoint`: walk back from the newest, keep about keepRecentTokens,
//   cut at a user or assistant message, never at a tool result; a cut inside
//   a turn summarizes that turn's start apart (`isSplitTurn`),
// - `prepareCompaction`'s split into what is summarized and what is kept,
// - a later compaction folds the previous summary in (the update prompt),
// - the summary goes back as Pi's compaction-summary user message.
// Token estimates are pi-ai's own (`estimateMessageTokens`,
// `estimateTextTokens`, exported from @earendil-works/pi-ai/utils/estimate).
// Not carried over: Pi's read/modified file lists (orchestrators have no
// file tools) and its retry policy (a failed summary falls back to the
// clipped history; the next turn tries again).
// Pure module; historyMemory.ts runs it in a turn.

/** Pi's DEFAULT_COMPACTION_SETTINGS. */
export const DEFAULT_COMPACTION_SETTINGS = {
  reserveTokens: 16_384,
  keepRecentTokens: 20_000,
} as const;

/**
 * The share of the model's context window the replayed history may take
 * before it is summarized: the rest is the system prompt, the tools, the
 * turn's own steps (up to 12 of them, each with a page snapshot) and the
 * reply.
 */
export const HISTORY_WINDOW_SHARE = 0.25;

/**
 * The most history (tokens) sent before it is summarized, whatever the
 * window: every step of a turn sends it again, so a 1M-token window doesn't
 * make a 250k-token history worth paying for on each step.
 */
export const HISTORY_TOKEN_CEILING = 50_000;

/** A model whose window pi-ai's registry doesn't know. */
export const DEFAULT_CONTEXT_WINDOW = 128_000;

/** pi-ai's CHARS_PER_TOKEN (utils/estimate.js), for char-based limits. */
export const PI_CHARS_PER_TOKEN = 3.5;

/** Kept recent history is at most this share of the threshold. */
const KEEP_SHARE = 0.4;

export interface HistoryBudget {
  /** The newest history kept in full (Pi's keepRecentTokens). */
  keepRecentTokens: number;
  /** Past this many tokens of history, the older part is summarized. */
  threshold: number;
}

/**
 * The history budget for a model with `contextWindow` tokens: Pi's rule
 * (window minus its reserve) bounded by HISTORY_WINDOW_SHARE of the window
 * and HISTORY_TOKEN_CEILING; Pi's keepRecentTokens, at most KEEP_SHARE of
 * that, so a compaction always frees room.
 */
export const historyBudget = (
  contextWindow: number | undefined
): HistoryBudget => {
  const window =
    contextWindow !== undefined &&
    Number.isFinite(contextWindow) &&
    contextWindow > 0
      ? contextWindow
      : DEFAULT_CONTEXT_WINDOW;
  const threshold = Math.max(
    1,
    Math.floor(
      Math.min(
        window - DEFAULT_COMPACTION_SETTINGS.reserveTokens,
        window * HISTORY_WINDOW_SHARE,
        HISTORY_TOKEN_CEILING
      )
    )
  );
  return {
    threshold,
    keepRecentTokens: Math.floor(
      Math.min(
        DEFAULT_COMPACTION_SETTINGS.keepRecentTokens,
        threshold * KEEP_SHARE
      )
    ),
  };
};

/** Pi's shouldCompact, against the history budget's threshold. */
export const shouldCompact = (tokens: number, budget: HistoryBudget) =>
  tokens > budget.threshold;

type Loose = Record<string, unknown>;

const isRecord = (value: unknown): value is Loose =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const partsOf = (content: unknown): Loose[] => {
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }
  return Array.isArray(content) ? content.filter(isRecord) : [];
};

const safeJson = (value: unknown): string => {
  try {
    // JSON.stringify(undefined) is undefined at runtime.
    const text: string | undefined = JSON.stringify(value);
    return text ?? "undefined";
  } catch {
    return "[unserializable]";
  }
};

/** A tool result's output as the text a model reads. */
export const toolOutputText = (output: unknown): string => {
  if (!isRecord(output)) {
    return typeof output === "string" ? output : safeJson(output);
  }
  const { type, value } = output;
  if ((type === "text" || type === "error-text") && typeof value === "string") {
    return value;
  }
  if (type === "content" && Array.isArray(value)) {
    return value
      .filter(isRecord)
      .map((item) =>
        item.type === "text" && typeof item.text === "string" ? item.text : ""
      )
      .join("\n");
  }
  return safeJson(value);
};

const textOf = (content: unknown, separator = "\n"): string =>
  partsOf(content)
    .map((part) =>
      part.type === "text" && typeof part.text === "string" ? part.text : ""
    )
    .filter(Boolean)
    .join(separator);

const piText = (text: string): TextContent => ({ type: "text", text });

/**
 * pi-ai's token estimate for one AI SDK message: a user message and each
 * tool result as pi-ai's own message types; an assistant message by pi-ai's
 * rule for it (text, thinking, tool name and JSON arguments).
 */
export const estimateModelMessageTokens = (message: ModelMessage): number => {
  if (message.role === "user") {
    const user: UserMessage = {
      role: "user",
      content: partsOf(message.content).map((part) =>
        piText(typeof part.text === "string" ? part.text : "")
      ),
      timestamp: 0,
    };
    return estimateMessageTokens(user);
  }
  if (message.role === "tool") {
    let tokens = 0;
    for (const part of partsOf(message.content)) {
      if (part.type !== "tool-result") {
        continue;
      }
      const result: ToolResultMessage = {
        role: "toolResult",
        toolCallId: String(part.toolCallId ?? ""),
        toolName: String(part.toolName ?? ""),
        content: [piText(toolOutputText(part.output))],
        isError: false,
        timestamp: 0,
      };
      tokens += estimateMessageTokens(result);
    }
    return tokens;
  }
  if (message.role === "system") {
    return estimateTextTokens(message.content);
  }
  let chars = "";
  for (const part of partsOf(message.content)) {
    if (part.type === "text" && typeof part.text === "string") {
      chars += part.text;
    } else if (part.type === "reasoning" && typeof part.text === "string") {
      chars += part.text;
    } else if (part.type === "tool-call") {
      chars += `${String(part.toolName ?? "")}${safeJson(part.input)}`;
    }
  }
  return estimateTextTokens(chars);
};

export const estimateMessagesTokens = (
  messages: readonly ModelMessage[]
): number => {
  let total = 0;
  for (const message of messages) {
    total += estimateModelMessageTokens(message);
  }
  return total;
};

// ---- cut point (Pi's findCutPoint) -------------------------------------------------

/** Pi's isCutPointMessage: never a tool result (it must follow its call). */
const isCutPointMessage = (message: ModelMessage) =>
  message.role === "user" || message.role === "assistant";

/** Pi's isTurnStartMessage. */
const isTurnStartMessage = (message: ModelMessage) => message.role === "user";

export interface CutPointResult {
  /** Index of the first message kept. */
  firstKeptIndex: number;
  /** The cut is inside a turn (not at a user message). */
  isSplitTurn: boolean;
  /** The user message starting the turn being split, or -1. */
  turnStartIndex: number;
}

/** Pi's findTurnStartIndex. */
const findTurnStartIndex = (
  messages: readonly ModelMessage[],
  index: number
): number => {
  for (let at = index; at >= 0; at -= 1) {
    const message = messages[at];
    if (message && isTurnStartMessage(message)) {
      return at;
    }
  }
  return -1;
};

/**
 * Pi's findCutPoint: walk back from the newest message adding up estimated
 * sizes; once they reach `keepRecentTokens`, cut at the closest valid cut
 * point at or after that message (a user or assistant message). When the
 * newest messages alone are under the budget, nothing is cut (index 0).
 */
export const findCutPoint = (
  messages: readonly ModelMessage[],
  keepRecentTokens: number
): CutPointResult => {
  const cutPoints: number[] = [];
  for (const [index, message] of messages.entries()) {
    if (isCutPointMessage(message)) {
      cutPoints.push(index);
    }
  }
  if (cutPoints.length === 0) {
    return { firstKeptIndex: 0, turnStartIndex: -1, isSplitTurn: false };
  }
  let accumulated = 0;
  let cutIndex = cutPoints[0] ?? 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const tokens = message ? estimateModelMessageTokens(message) : 0;
    if (tokens === 0) {
      continue;
    }
    accumulated += tokens;
    if (accumulated >= keepRecentTokens) {
      cutIndex =
        cutPoints.find((candidate) => candidate >= index) ??
        cutPoints.at(-1) ??
        cutIndex;
      break;
    }
  }
  const cutMessage = messages[cutIndex];
  const startsTurn = cutMessage ? isTurnStartMessage(cutMessage) : true;
  const turnStartIndex = startsTurn
    ? -1
    : findTurnStartIndex(messages, cutIndex);
  return {
    firstKeptIndex: cutIndex,
    turnStartIndex,
    isSplitTurn: !startsTurn && turnStartIndex !== -1,
  };
};

export interface CompactionPlan {
  /** Index of the first message kept as it is. */
  firstKeptIndex: number;
  /** Messages folded into the history summary. */
  toSummarize: ModelMessage[];
  /** A split turn's start, summarized apart (Pi's turn prefix). */
  turnPrefix: ModelMessage[];
}

/**
 * Pi's prepareCompaction over the history since the last cut: what is
 * summarized, a split turn's start, and where the kept part starts.
 * Undefined when nothing would be summarized.
 */
export const planCompaction = (
  messages: readonly ModelMessage[],
  keepRecentTokens: number
): CompactionPlan | undefined => {
  const cut = findCutPoint(messages, keepRecentTokens);
  const historyEnd = cut.isSplitTurn ? cut.turnStartIndex : cut.firstKeptIndex;
  const toSummarize = messages.slice(0, historyEnd);
  const turnPrefix = cut.isSplitTurn
    ? messages.slice(cut.turnStartIndex, cut.firstKeptIndex)
    : [];
  if (toSummarize.length === 0 && turnPrefix.length === 0) {
    return;
  }
  return { toSummarize, turnPrefix, firstKeptIndex: cut.firstKeptIndex };
};

// ---- serialization (Pi's utils.js) ------------------------------------------------

/** Pi's TOOL_RESULT_MAX_CHARS for serialized summaries. */
export const TOOL_RESULT_MAX_CHARS = 2000;

/** Pi's truncateForSummary. */
const truncateForSummary = (text: string, maxChars: number): string => {
  if (text.length <= maxChars) {
    return text;
  }
  const truncatedChars = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n\n[... ${truncatedChars} more characters truncated]`;
};

const callText = (part: Loose): string => {
  const args = isRecord(part.input) ? part.input : {};
  const argsStr = Object.entries(args)
    .map(([key, value]) => `${key}=${safeJson(value)}`)
    .join(", ");
  return `${String(part.toolName ?? "tool")}(${argsStr})`;
};

/**
 * Pi's serializeConversation: the messages as text so the summarizer
 * doesn't take them for a conversation to continue. Thinking is left out;
 * tool results are cut to TOOL_RESULT_MAX_CHARS.
 */
const serializeAssistant = (content: unknown): string[] => {
  const parts = partsOf(content);
  const out: string[] = [];
  const toolCalls = parts
    .filter((part) => part.type === "tool-call")
    .map(callText);
  if (parts.some((part) => part.type === "text")) {
    out.push(`[Assistant]: ${textOf(parts)}`);
  }
  if (toolCalls.length > 0) {
    out.push(`[Assistant tool calls]: ${toolCalls.join("; ")}`);
  }
  return out;
};

const serializeToolResults = (content: unknown): string[] =>
  partsOf(content)
    .filter((part) => part.type === "tool-result")
    .map((part) => toolOutputText(part.output))
    .filter(Boolean)
    .map(
      (text) =>
        `[Tool result]: ${truncateForSummary(text, TOOL_RESULT_MAX_CHARS)}`
    );

const serializeMessage = (message: ModelMessage): string[] => {
  if (message.role === "user") {
    const content = textOf(message.content, "");
    return content ? [`[User]: ${content}`] : [];
  }
  if (message.role === "assistant") {
    return serializeAssistant(message.content);
  }
  if (message.role === "tool") {
    return serializeToolResults(message.content);
  }
  return [];
};

export const serializeConversation = (
  messages: readonly ModelMessage[]
): string => messages.flatMap(serializeMessage).join("\n\n");

// ---- prompts (Pi's, word for word) -------------------------------------------------

export const SUMMARIZATION_SYSTEM_PROMPT = `You are a context summarization assistant. Your task is to read a conversation between a user and an AI assistant, then produce a structured summary following the exact format specified.

Do NOT continue the conversation. Do NOT respond to any questions in the conversation. ONLY output the structured summary.`;

export const SUMMARIZATION_PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this EXACT format:

## Goal
[What is the user trying to accomplish? Can be multiple items if the session covers different tasks.]

## Constraints & Preferences
- [Any constraints, preferences, or requirements mentioned by user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks/changes]

### In Progress
- [ ] [Current work]

### Blocked
- [Issues preventing progress, if any]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Any data, examples, or references needed to continue]
- [Or "(none)" if not applicable]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;

const UPDATE_SUMMARIZATION_INSTRUCTIONS = `Update the existing structured summary with new information. RULES:
- PRESERVE all existing information from the previous summary
- ADD new progress, decisions, and context from the new messages
- UPDATE the Progress section: move items from "In Progress" to "Done" when completed
- UPDATE "Next Steps" based on what was accomplished
- PRESERVE exact file paths, function names, and error messages
- If something is no longer relevant, you may remove it

Use this EXACT format:

## Goal
[Preserve existing goals, add new ones if the task expanded]

## Constraints & Preferences
- [Preserve existing, add new ones discovered]

## Progress
### Done
- [x] [Include previously done items AND newly completed items]

### In Progress
- [ ] [Current work - update based on progress]

### Blocked
- [Current blockers - remove if resolved]

## Key Decisions
- **[Decision]**: [Brief rationale] (preserve all previous, add new)

## Next Steps
1. [Update based on current state]

## Critical Context
- [Preserve important context, add new if needed]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;

export const UPDATE_SUMMARIZATION_PROMPT = `The messages above are NEW conversation messages to incorporate into the existing summary provided in <previous-summary> tags.

${UPDATE_SUMMARIZATION_INSTRUCTIONS}`;

export const TURN_PREFIX_SUMMARIZATION_PROMPT = `The messages above are earlier context from an ongoing conversation. Later messages are stored separately and do not need to be reconstructed.

Create a concise checkpoint of the user's request and the progress shown above. This checkpoint will be placed before the later messages so the conversation can continue with the necessary context.

## Original Request
[What did the user ask for?]

## Progress So Far
- [Key decisions and work completed in these messages]

## Context Needed to Continue
- [Information from these messages needed to understand the later work]

Only summarize information explicitly present above. Do not infer or recreate later messages.`;

/** Pi's generateSummary prompt: the conversation, the previous summary, the instructions. */
export const summaryPromptText = (
  messages: readonly ModelMessage[],
  previousSummary: string | undefined
): string => {
  let prompt = `<conversation>\n${serializeConversation(messages)}\n</conversation>\n\n`;
  if (previousSummary) {
    prompt += `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n`;
  }
  return (
    prompt +
    (previousSummary ? UPDATE_SUMMARIZATION_PROMPT : SUMMARIZATION_PROMPT)
  );
};

/** Pi's generateTurnPrefixSummary prompt. */
export const turnPrefixPromptText = (
  messages: readonly ModelMessage[]
): string =>
  `# Conversation\n${serializeConversation(messages)}\n\n# Instructions\n${TURN_PREFIX_SUMMARIZATION_PROMPT}`;

/** Pi's merge of a history summary and a split turn's start. */
export const mergeSplitTurnSummary = (
  historyText: string,
  turnPrefixText: string
): string =>
  `${historyText}\n\n---\n\n**Turn Context (split turn):**\n\n${turnPrefixText}`;

/** Pi's history text when a split turn has nothing older to summarize. */
export const NO_PRIOR_HISTORY = "No prior history.";

/** Pi's COMPACTION_SUMMARY_PREFIX / _SUFFIX. */
export const COMPACTION_SUMMARY_PREFIX =
  "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
export const COMPACTION_SUMMARY_SUFFIX = "\n</summary>";

/** Pi's compaction summary as the user message the model gets. */
export const summaryMessage = (summary: string): ModelMessage => ({
  role: "user",
  content: [
    {
      type: "text",
      text: `${COMPACTION_SUMMARY_PREFIX}${summary}${COMPACTION_SUMMARY_SUFFIX}`,
    },
  ],
});

/**
 * Pi's getSummarizationFailure: an error, or a summary cut off by the
 * output cap (partial text must not become the thread's memory).
 */
export const summarizationFailure = (
  finishReason: string,
  text: string,
  label: string
): string | undefined => {
  if (finishReason === "error") {
    return `${label} failed`;
  }
  if (finishReason === "length") {
    return `${label} failed: generation hit the token cap and the summary is incomplete`;
  }
  if (finishReason === "tool-calls") {
    return `${label} attempted to call a tool`;
  }
  if (!text.trim()) {
    return `${label} returned no text`;
  }
};

// ---- old big tool results ------------------------------------------------------------

const KB = 1024;
const STUB_ID_MAX = 160;

const sizeText = (chars: number): string =>
  chars < KB ? `${chars} chars` : `${(chars / KB).toFixed(1)} KB`;

/**
 * The one line an old big tool result becomes in history: the tool, what it
 * was called on (its input, short), and the result's size.
 */
export const toolResultStub = (
  toolName: string,
  input: unknown,
  chars: number
): string => {
  const json =
    isRecord(input) && Object.keys(input).length > 0 ? safeJson(input) : "";
  const id =
    json.length > STUB_ID_MAX ? `${json.slice(0, STUB_ID_MAX)}…` : json;
  return `[${toolName}${id ? ` ${id}` : ""}: ${sizeText(chars)} result left out of older history; call it again to see it]`;
};

/**
 * The messages with every tool result over `minChars` (as the model reads
 * it) replaced by its one-line stub. Tool calls, small results and every
 * other part stay as they are, so each call keeps its result.
 */
export const stubToolResults = (
  messages: readonly ModelMessage[],
  minChars: number
): ModelMessage[] => {
  const inputs = new Map<string, unknown>();
  for (const message of messages) {
    if (message.role !== "assistant") {
      continue;
    }
    for (const part of partsOf(message.content)) {
      if (part.type === "tool-call" && typeof part.toolCallId === "string") {
        inputs.set(part.toolCallId, part.input);
      }
    }
  }
  return messages.map((message) => {
    if (message.role !== "tool") {
      return message;
    }
    let changed = false;
    const content = message.content.map((part) => {
      if (part.type !== "tool-result") {
        return part;
      }
      const chars = toolOutputText(part.output).length;
      if (chars <= minChars) {
        return part;
      }
      changed = true;
      return {
        ...part,
        output: {
          type: "text" as const,
          value: toolResultStub(
            part.toolName,
            inputs.get(part.toolCallId),
            chars
          ),
        },
      };
    });
    return changed ? { ...message, content } : message;
  });
};
