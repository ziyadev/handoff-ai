import type { ModelMessage } from "ai";
import type { HistoryBudget } from "./contextCompaction";
import {
  estimateMessagesTokens,
  estimateModelMessageTokens,
  findCutPoint,
  mergeSplitTurnSummary,
  NO_PRIOR_HISTORY,
  PI_CHARS_PER_TOKEN,
  planCompaction,
  SUMMARIZATION_SYSTEM_PROMPT,
  shouldCompact,
  stubToolResults,
  summarizationFailure,
  summaryMessage,
  summaryPromptText,
  turnPrefixPromptText,
} from "./contextCompaction";
import {
  fitHistoryBudget,
  HISTORY_PART_MAX,
  messagesChars,
  prepareHistory,
  sanitizeMessage,
  sanitizeMessages,
} from "./orchestratorHistory";

// An orchestrator's memory of its own conversation across turns: what the
// model is sent of its past, with Pi's compaction (contextCompaction.ts).
// Each turn (and the idle nudge inside one) reads the messages since the
// thread's cut point and:
// 1. measures them (pi-ai's estimate) with the stored summary in front;
// 2. past the model's threshold (historyBudget), summarizes the older part
//    with the turn's own model (Pi's prompts; a later compaction folds the
//    previous summary in), stores the summary and the new cut point, and
//    keeps the recent part. Bounded in time; on any failure the turn goes on
//    with today's clipped history (prepareHistory) and the next turn tries
//    again;
// 3. sends: the summary as Pi's summary message, then the messages since
//    the cut: the newest keepRecentTokens whole (the read tools' turn
//    clips), older ones at the history clip with big tool results as
//    one-line stubs (tool, what it was called on, size).
// The system prompt is untouched (cacheable); the summary rides in front of
// the history.
// Pure over its deps (storage and the model call are passed in), so the
// threshold, cut, stubs and fallback are tested without Convex;
// orchestratorAgent.ts binds them to the agent component and the turn.

/** The step people see while the older history is summarized, and after. */
export const COMPACTING_LABEL = "Summarizing earlier context";
export const COMPACTED_LABEL = "Summarized earlier context";
export const COMPACTION_FAILED_LABEL = "Couldn't summarize earlier context";

/** The longest a compaction may take inside a turn. */
export const COMPACTION_TIMEOUT_MS = 45_000;

/** Below this much turn time left, the turn doesn't start a compaction. */
export const COMPACTION_MIN_TIME_MS = 15_000;

/** One stored agent message and its place in the thread. */
export interface StoredMessage {
  message: ModelMessage;
  order: number;
  stepOrder: number;
}

/** The cut point: the first stored message replayed after the summary. */
export interface CutMarker {
  order: number;
  stepOrder: number;
}

export interface StoredSummary extends CutMarker {
  summary: string;
}

export interface SummaryRequest {
  prompt: string;
  signal: AbortSignal;
  system: string;
}

export interface SummaryResponse {
  finishReason: string;
  text: string;
}

export interface SavedSummary {
  cut: CutMarker;
  summary: string;
  tokensAfter: number;
  tokensBefore: number;
}

export interface MemoryDeps {
  budget: HistoryBudget;
  /** The messages since `cut` (all of them when null), oldest first. */
  loadSince: (cut: CutMarker | null) => Promise<StoredMessage[]>;
  loadSummary: () => Promise<StoredSummary | null>;
  onCompactionEnd?: (result: { error?: string; ok: boolean }) => void;
  onCompactionStart?: () => void;
  saveSummary: (saved: SavedSummary) => Promise<void>;
  /** The turn's own abort (Stop, its time). */
  signal?: AbortSignal;
  /** One call to the turn's model, no tools. */
  summarize: (request: SummaryRequest) => Promise<SummaryResponse>;
  /** How long a compaction may take now (0: no time for one). */
  timeoutMs: () => number;
}

export interface Replayed {
  /** A summary was made this time. */
  compacted: boolean;
  /** The summary failed: today's clipped history went instead. */
  fellBack: boolean;
  /** Chars of the messages read since the cut. */
  fetchedChars: number;
  history: ModelMessage[];
  /** Estimated tokens of the history sent. */
  tokensSent: number;
}

/** A compaction's own wall-clock bound, also when the call ignores aborts. */
const bounded = async <T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
  outer: AbortSignal | undefined
): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`compaction took over ${ms} ms`));
  }, ms);
  const onOuter = () => controller.abort(outer?.reason);
  if (outer?.aborted) {
    controller.abort(outer.reason);
  }
  outer?.addEventListener("abort", onOuter, { once: true });
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => {
      reject(
        controller.signal.reason instanceof Error
          ? controller.signal.reason
          : new Error("compaction aborted")
      );
    };
    if (controller.signal.aborted) {
      fail();
    }
    controller.signal.addEventListener("abort", fail, { once: true });
  });
  aborted.catch(() => undefined);
  try {
    return await Promise.race([run(controller.signal), aborted]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onOuter);
  }
};

const summaryTokens = (summary: string | undefined): number =>
  summary ? estimateModelMessageTokens(summaryMessage(summary)) : 0;

/**
 * What is sent: the summary, then the kept messages: the newest
 * keepRecentTokens as they are, the older ones clipped with big tool results
 * stubbed; all within the threshold (oldest dropped first, as a last guard).
 */
export const assembleHistory = (
  summary: string | undefined,
  messages: readonly ModelMessage[],
  budget: HistoryBudget
): ModelMessage[] => {
  const boundary = findCutPoint(
    messages,
    budget.keepRecentTokens
  ).firstKeptIndex;
  const older = sanitizeMessages(
    stubToolResults(messages.slice(0, boundary), HISTORY_PART_MAX),
    { dropReasoning: true }
  );
  let rest = [...older, ...messages.slice(boundary)];
  const head = summary ? [summaryMessage(summary)] : [];
  const room = Math.max(0, budget.threshold - summaryTokens(summary));
  if (estimateMessagesTokens(rest) > room) {
    rest = fitHistoryBudget(rest, Math.floor(room * PI_CHARS_PER_TOKEN));
  }
  return [...head, ...rest];
};

const summaryText = async (
  deps: MemoryDeps,
  prompt: string,
  signal: AbortSignal,
  label: string
): Promise<string> => {
  const response = await deps.summarize({
    system: SUMMARIZATION_SYSTEM_PROMPT,
    prompt,
    signal,
  });
  const failure = summarizationFailure(
    response.finishReason,
    response.text,
    label
  );
  if (failure) {
    throw new Error(failure);
  }
  return response.text.trim();
};

interface Kept {
  entry: StoredMessage;
  message: ModelMessage;
}

/** Pi's compact(): the summary (and a split turn's start), then the save. */
const compactOnce = async (
  deps: MemoryDeps,
  kept: readonly Kept[],
  previous: string | undefined,
  tokensBefore: number
): Promise<{ firstKeptIndex: number; summary: string } | undefined> => {
  const messages = kept.map((item) => item.message);
  const plan = planCompaction(messages, deps.budget.keepRecentTokens);
  const first = plan ? kept[plan.firstKeptIndex] : undefined;
  if (!(plan && first)) {
    return;
  }
  deps.onCompactionStart?.();
  const summary = await bounded(
    async (signal) => {
      const [historyText, prefixText] = await Promise.all([
        plan.toSummarize.length > 0
          ? summaryText(
              deps,
              summaryPromptText(plan.toSummarize, previous),
              signal,
              "Summarization"
            )
          : Promise.resolve(previous ?? NO_PRIOR_HISTORY),
        plan.turnPrefix.length > 0
          ? summaryText(
              deps,
              turnPrefixPromptText(plan.turnPrefix),
              signal,
              "Turn prefix summarization"
            )
          : Promise.resolve(undefined),
      ]);
      return prefixText === undefined
        ? historyText
        : mergeSplitTurnSummary(historyText, prefixText);
    },
    deps.timeoutMs(),
    deps.signal
  );
  await deps.saveSummary({
    summary,
    cut: { order: first.entry.order, stepOrder: first.entry.stepOrder },
    tokensBefore,
    tokensAfter:
      summaryTokens(summary) +
      estimateMessagesTokens(messages.slice(plan.firstKeptIndex)),
  });
  return { firstKeptIndex: plan.firstKeptIndex, summary };
};

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The history to send this call, compacting first when it is over the
 * threshold. Never throws for a failed summary: it falls back to today's
 * clipped history (with the stored summary still in front).
 */
export const replayHistory = async (deps: MemoryDeps): Promise<Replayed> => {
  const stored = await deps.loadSummary();
  const entries = await deps.loadSince(
    stored ? { order: stored.order, stepOrder: stored.stepOrder } : null
  );
  const fetchedChars = messagesChars(entries.map((entry) => entry.message));
  const kept: Kept[] = [];
  for (const entry of entries) {
    const message = sanitizeMessage(entry.message, {
      dropReasoning: true,
      currentTurn: true,
    });
    if (message) {
      kept.push({ entry, message });
    }
  }
  let summary = stored?.summary;
  let messages = kept.map((item) => item.message);
  const tokensBefore =
    summaryTokens(summary) + estimateMessagesTokens(messages);
  let compacted = false;
  if (shouldCompact(tokensBefore, deps.budget)) {
    const fallback = (): Replayed => {
      const history = [
        ...(summary ? [summaryMessage(summary)] : []),
        ...prepareHistory(entries.map((entry) => entry.message)),
      ];
      return {
        compacted: false,
        fellBack: true,
        fetchedChars,
        history,
        tokensSent: estimateMessagesTokens(history),
      };
    };
    if (deps.timeoutMs() <= 0) {
      return fallback();
    }
    try {
      const done = await compactOnce(deps, kept, summary, tokensBefore);
      if (done) {
        deps.onCompactionEnd?.({ ok: true });
        ({ summary } = done);
        messages = messages.slice(done.firstKeptIndex);
        compacted = true;
      }
    } catch (error) {
      const message = errorText(error);
      console.warn(`history compaction failed, sending it clipped: ${message}`);
      deps.onCompactionEnd?.({ ok: false, error: message });
      return fallback();
    }
  }
  const history = assembleHistory(summary, messages, deps.budget);
  return {
    compacted,
    fellBack: false,
    fetchedChars,
    history,
    tokensSent: estimateMessagesTokens(history),
  };
};

/** How long a compaction may take with `timeLeft` ms of the turn left. */
export const compactionTimeoutMs = (timeLeft: number): number =>
  timeLeft < COMPACTION_MIN_TIME_MS
    ? 0
    : Math.min(COMPACTION_TIMEOUT_MS, timeLeft - COMPACTION_MIN_TIME_MS);
