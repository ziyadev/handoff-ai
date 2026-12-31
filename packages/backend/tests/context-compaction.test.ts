import { describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import {
  COMPACTION_SUMMARY_PREFIX,
  DEFAULT_CONTEXT_WINDOW,
  estimateMessagesTokens,
  findCutPoint,
  HISTORY_TOKEN_CEILING,
  historyBudget,
  planCompaction,
  SUMMARIZATION_PROMPT,
  SUMMARIZATION_SYSTEM_PROMPT,
  serializeConversation,
  shouldCompact,
  stubToolResults,
  summaryMessage,
  TOOL_RESULT_MAX_CHARS,
  UPDATE_SUMMARIZATION_PROMPT,
} from "../convex/contextCompaction";
import type {
  CutMarker,
  MemoryDeps,
  SavedSummary,
  StoredMessage,
  StoredSummary,
  SummaryRequest,
  SummaryResponse,
} from "../convex/historyMemory";
import {
  assembleHistory,
  COMPACTION_MIN_TIME_MS,
  COMPACTION_TIMEOUT_MS,
  compactionTimeoutMs,
  replayHistory,
} from "../convex/historyMemory";
import {
  BROWSER_TURN_PART_MAX,
  clipTurnMessages,
  HISTORY_PART_MAX,
} from "../convex/orchestratorHistory";

// Long orchestrator threads keep a faithful memory (contextCompaction.ts,
// Pi's compaction ported; historyMemory.ts, run in a turn): past the
// model's threshold the older part is summarized and only the summary and
// the recent turns are sent; old big tool results become one-line stubs;
// a failed or slow summary never holds the turn up.

const page = (index: number, size: number) =>
  `- Page URL: https://shop.test/page-${index}\nFACT ${index}: the code is C${index}\n${"x".repeat(size)}`;

/** One browser call: the call, then its result. */
const browserCall = (index: number, size: number): ModelMessage[] => [
  {
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: `call-${index}`,
        toolName: "browser_navigate",
        input: { url: `https://shop.test/page-${index}` },
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: `call-${index}`,
        toolName: "browser_navigate",
        output: {
          type: "json",
          value: { ok: true, result: page(index, size) },
        },
      },
    ],
  },
];

const prompt = (text: string): ModelMessage => ({
  role: "user",
  content: text,
});

/** A turn: its prompt and `calls` browser calls of `size` chars each. */
const turn = (first: number, calls: number, size: number): ModelMessage[] => {
  const out: ModelMessage[] = [prompt(`New events: continue (${first})`)];
  for (let index = first; index < first + calls; index += 1) {
    out.push(...browserCall(index, size));
  }
  return out;
};

const stored = (messages: readonly ModelMessage[]): StoredMessage[] =>
  messages.map((message, index) => ({ message, order: index, stepOrder: 0 }));

const textOf = (messages: readonly ModelMessage[]): string =>
  JSON.stringify(messages);

describe("history budget (threshold from the model's window)", () => {
  test("Pi's reserve, a quarter of the window, and the ceiling", () => {
    expect(historyBudget(1_000_000)).toEqual({
      threshold: HISTORY_TOKEN_CEILING,
      keepRecentTokens: 20_000,
    });
    expect(historyBudget(128_000)).toEqual({
      threshold: 32_000,
      keepRecentTokens: 12_800,
    });
    // A small window: Pi's own rule (window - 16384 reserve) is tighter.
    expect(historyBudget(20_000).threshold).toBe(3616);
    expect(historyBudget(undefined)).toEqual(
      historyBudget(DEFAULT_CONTEXT_WINDOW)
    );
    expect(historyBudget(Number.NaN)).toEqual(
      historyBudget(DEFAULT_CONTEXT_WINDOW)
    );
  });

  test("compacts only past the threshold", () => {
    const budget = historyBudget(128_000);
    expect(shouldCompact(32_000, budget)).toBe(false);
    expect(shouldCompact(32_001, budget)).toBe(true);
  });
});

describe("cut point (Pi's findCutPoint)", () => {
  test("keeps about keepRecentTokens and never cuts at a tool result", () => {
    const messages = [...turn(0, 6, 7000), ...turn(6, 6, 7000)];
    const keep = 6000;
    const cut = findCutPoint(messages, keep);
    expect(messages[cut.firstKeptIndex]?.role).not.toBe("tool");
    // Pi keeps from the closest cut point at or after the message that
    // reached the budget: what is kept is just under it, one more is over.
    expect(
      estimateMessagesTokens(messages.slice(cut.firstKeptIndex))
    ).toBeLessThan(keep);
    expect(
      estimateMessagesTokens(messages.slice(cut.firstKeptIndex - 1))
    ).toBeGreaterThanOrEqual(keep);
    // Cut at a tool call inside the second turn: a split turn.
    expect(cut.isSplitTurn).toBe(true);
    expect(cut.turnStartIndex).toBe(13);
  });

  test("history under the kept budget is not cut", () => {
    const messages = turn(0, 2, 100);
    expect(findCutPoint(messages, 20_000)).toEqual({
      firstKeptIndex: 0,
      turnStartIndex: -1,
      isSplitTurn: false,
    });
    expect(planCompaction(messages, 20_000)).toBeUndefined();
  });

  test("a split turn's start is summarized apart (Pi's turn prefix)", () => {
    const messages = [...turn(0, 4, 7000), ...turn(4, 6, 7000)];
    const plan = planCompaction(messages, 6000);
    expect(plan).toBeDefined();
    expect(plan?.toSummarize).toEqual(messages.slice(0, 9));
    expect(plan?.turnPrefix[0]).toEqual(messages[9]);
    expect(plan?.turnPrefix.length).toBe((plan?.firstKeptIndex ?? 0) - 9);
  });
});

describe("serialized conversation (Pi's serializeConversation)", () => {
  test("tool results cut to 2000 chars; calls as name(args)", () => {
    const text = serializeConversation([
      prompt("find the code"),
      ...browserCall(0, 10_000),
    ]);
    expect(text).toContain("[User]: find the code");
    expect(text).toContain(
      '[Assistant tool calls]: browser_navigate(url="https://shop.test/page-0")'
    );
    expect(text).toContain("FACT 0: the code is C0");
    expect(text).toContain("more characters truncated]");
    const result = text.slice(text.indexOf("[Tool result]: "));
    expect(result.length).toBeLessThan(TOOL_RESULT_MAX_CHARS + 200);
  });
});

describe("old big tool results become stubs", () => {
  test("tool, what it was called on, size; small results and calls stay", () => {
    const messages = [...browserCall(0, 12_000), ...browserCall(1, 100)];
    const stubbed = stubToolResults(messages, HISTORY_PART_MAX);
    const [call, result, , small] = stubbed;
    expect(call).toBe(messages[0]);
    expect(small).toBe(messages[3]);
    const text = JSON.stringify(result);
    expect(text).toContain("browser_navigate");
    expect(text).toContain("https://shop.test/page-0");
    expect(text).toContain("KB result left out of older history");
    expect(text).not.toContain("FACT 0");
    // One line, and the call keeps its result.
    expect(text.length).toBeLessThan(500);
    expect(text).toContain('"toolCallId":"call-0"');
  });

  test("sent history: recent results whole, older ones stubbed", () => {
    const budget = historyBudget(128_000);
    const messages = turn(0, 10, 12_000);
    const sent = assembleHistory(undefined, messages, budget);
    const text = textOf(sent);
    expect(text).toContain("FACT 9: the code is C9");
    expect(text).not.toContain("FACT 0: the code is C0");
    expect(text).toContain("result left out of older history");
    expect(estimateMessagesTokens(sent)).toBeLessThanOrEqual(budget.threshold);
  });

  test("the turn that called the browser reads the whole page", () => {
    const messages: ModelMessage[] = [prompt("go"), ...browserCall(0, 14_000)];
    const clipped = clipTurnMessages(messages, 1);
    expect(textOf(clipped ?? messages)).toContain("x".repeat(14_000));
    expect(BROWSER_TURN_PART_MAX).toBeGreaterThan(14_000);
  });
});

interface Fake {
  calls: SummaryRequest[];
  deps: MemoryDeps;
  ends: { error?: string; ok: boolean }[];
  saved: SavedSummary[];
  starts: number;
}

const fakeDeps = (
  messages: readonly ModelMessage[],
  options: {
    answer?: (request: SummaryRequest) => Promise<SummaryResponse>;
    summary?: StoredSummary | null;
    timeoutMs?: number;
    window?: number;
  } = {}
): Fake => {
  const fake: Fake = {
    calls: [],
    ends: [],
    saved: [],
    starts: 0,
    deps: {} as MemoryDeps,
  };
  const all = stored(messages);
  fake.deps = {
    budget: historyBudget(options.window ?? 128_000),
    loadSummary: () => Promise.resolve(options.summary ?? null),
    loadSince: (cut: CutMarker | null) =>
      Promise.resolve(
        cut ? all.filter((entry) => entry.order >= cut.order) : all
      ),
    saveSummary: (saved) => {
      fake.saved.push(saved);
      return Promise.resolve();
    },
    summarize: (request) => {
      fake.calls.push(request);
      return options.answer
        ? options.answer(request)
        : Promise.resolve({
            text: "SUMMARY: codes C0..",
            finishReason: "stop",
          });
    },
    timeoutMs: () => options.timeoutMs ?? COMPACTION_TIMEOUT_MS,
    onCompactionStart: () => {
      fake.starts += 1;
    },
    onCompactionEnd: (end) => {
      fake.ends.push(end);
    },
  };
  return fake;
};

describe("replayed history (compaction in a turn)", () => {
  test("under the threshold: no summary, everything replayed", async () => {
    const fake = fakeDeps(turn(0, 3, 2000));
    const replayed = await replayHistory(fake.deps);
    expect(fake.calls).toHaveLength(0);
    expect(replayed.compacted).toBe(false);
    expect(textOf(replayed.history)).toContain("FACT 2");
  });

  test("past it: Pi's prompt, the cut point stored, summary + recent sent", async () => {
    const messages = [...turn(0, 10, 12_000), ...turn(10, 10, 12_000)];
    const fake = fakeDeps(messages);
    const replayed = await replayHistory(fake.deps);
    expect(replayed.compacted).toBe(true);
    expect(fake.calls).toHaveLength(2);
    const [main] = fake.calls;
    expect(main.system).toBe(SUMMARIZATION_SYSTEM_PROMPT);
    expect(main.prompt).toContain("<conversation>\n[User]: New events");
    expect(main.prompt).toContain("FACT 0: the code is C0");
    expect(main.prompt.endsWith(SUMMARIZATION_PROMPT)).toBe(true);
    // The cut point is the first message kept, never a tool result.
    const [saved] = fake.saved;
    expect(saved).toBeDefined();
    const first = messages[saved.cut.order];
    expect(first?.role).not.toBe("tool");
    expect(saved.summary).toContain("SUMMARY: codes C0..");
    expect(saved.summary).toContain("**Turn Context (split turn):**");
    // Sent: the summary first, then only messages from the cut on.
    const [head] = replayed.history;
    expect(head?.role).toBe("user");
    expect(head).toEqual(summaryMessage(saved.summary));
    expect(textOf([head as ModelMessage])).toContain(
      JSON.stringify(COMPACTION_SUMMARY_PREFIX).slice(1, -1)
    );
    expect(textOf(replayed.history)).not.toContain("FACT 0: the code is C0");
    expect(replayed.tokensSent).toBeLessThanOrEqual(fake.deps.budget.threshold);
    expect(fake.starts).toBe(1);
    expect(fake.ends).toEqual([{ ok: true }]);
  });

  test("a later compaction folds the previous summary in", async () => {
    const messages = [...turn(0, 10, 12_000), ...turn(10, 10, 12_000)];
    const fake = fakeDeps(messages, {
      summary: { summary: "OLD: code C0", order: 0, stepOrder: 0 },
    });
    await replayHistory(fake.deps);
    const [main] = fake.calls;
    expect(main.prompt).toContain(
      "<previous-summary>\nOLD: code C0\n</previous-summary>"
    );
    expect(main.prompt.endsWith(UPDATE_SUMMARIZATION_PROMPT)).toBe(true);
  });

  test("a failed summary: today's clipped history, the old summary kept", async () => {
    const messages = [...turn(0, 10, 12_000), ...turn(10, 10, 12_000)];
    const fake = fakeDeps(messages, {
      summary: { summary: "OLD: code C0", order: 0, stepOrder: 0 },
      answer: () => Promise.reject(new Error("provider down")),
    });
    const replayed = await replayHistory(fake.deps);
    expect(replayed.fellBack).toBe(true);
    expect(fake.saved).toHaveLength(0);
    expect(fake.ends).toEqual([{ ok: false, error: "provider down" }]);
    expect(JSON.stringify(replayed.history[0])).toContain("OLD: code C0");
    // Clipped as before: no part over the history clip.
    expect(textOf(replayed.history)).not.toContain(
      "x".repeat(HISTORY_PART_MAX + 1)
    );
  });

  test("a summary cut off by the output cap is not kept", async () => {
    const messages = [...turn(0, 10, 12_000), ...turn(10, 10, 12_000)];
    const fake = fakeDeps(messages, {
      answer: () =>
        Promise.resolve({ text: "## Goal\nhalf", finishReason: "length" }),
    });
    const replayed = await replayHistory(fake.deps);
    expect(replayed.fellBack).toBe(true);
    expect(fake.saved).toHaveLength(0);
  });

  test("a summary that never answers is given up on in bounded time", async () => {
    const messages = [...turn(0, 10, 12_000), ...turn(10, 10, 12_000)];
    const fake = fakeDeps(messages, {
      timeoutMs: 50,
      answer: () => new Promise<SummaryResponse>(() => undefined),
    });
    const started = Date.now();
    const replayed = await replayHistory(fake.deps);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(replayed.fellBack).toBe(true);
    expect(fake.ends[0]?.ok).toBe(false);
  });

  test("no time left in the turn: no summary started", async () => {
    const messages = [...turn(0, 10, 12_000), ...turn(10, 10, 12_000)];
    const fake = fakeDeps(messages, { timeoutMs: 0 });
    const replayed = await replayHistory(fake.deps);
    expect(fake.calls).toHaveLength(0);
    expect(fake.starts).toBe(0);
    expect(replayed.fellBack).toBe(true);
  });

  test("the time a compaction gets from what is left of the turn", () => {
    expect(compactionTimeoutMs(COMPACTION_MIN_TIME_MS - 1)).toBe(0);
    expect(compactionTimeoutMs(30_000)).toBe(30_000 - COMPACTION_MIN_TIME_MS);
    expect(compactionTimeoutMs(200_000)).toBe(COMPACTION_TIMEOUT_MS);
  });
});
