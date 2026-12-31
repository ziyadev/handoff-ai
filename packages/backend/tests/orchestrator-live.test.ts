import { describe, expect, test } from "bun:test";
import { outOfTurnTime, stepDidWork } from "../convex/orchestratorAgent";
import {
  createDraftCapture,
  createDraftReporter,
  createLiveReporter,
  createSerial,
  createTurnClock,
  DRAFT_THROTTLE_MS,
  LIVE_LABEL_MAX,
  LIVE_THROTTLE_MS,
  liveLabelFor,
  MODEL_SILENCE_MS,
  partialJsonStringField,
  shortLinkLabel,
  shownDraft,
  TURN_BUDGET_MS,
  TURN_WRAP_UP_MS,
} from "../convex/orchestratorLive";
import { newTurnState } from "../convex/orchestratorTools";
import {
  messageLength as countedLength,
  ORCHESTRATOR_MESSAGE_MAX,
  STALE_TURN_MS,
} from "../convex/threadModel";

// Live progress labels for an orchestrator turn (`agentLive` rows).

describe("live labels", () => {
  test("map each tool and its safe arguments to a short line", () => {
    expect(liveLabelFor("delegate", { role: "fixer", task: "secret" })).toEqual(
      { phase: "tool", label: "Delegating to @fixer" }
    );
    expect(liveLabelFor("message_worker", { agent: "@fixer-2" })).toEqual({
      phase: "tool",
      label: "Messaging @fixer-2",
    });
    expect(liveLabelFor("post_message", { text: "hi" })).toEqual({
      phase: "writing",
      label: "Writing a message",
    });
    expect(liveLabelFor("open_pull_request", {}).label).toBe(
      "Opening a pull request"
    );
    expect(liveLabelFor("request_approval", {}).label).toBe(
      "Asking for approval"
    );
    expect(liveLabelFor("update_role", { role: "fixer" }).label).toBe(
      "Switching @fixer's model here"
    );
    expect(
      liveLabelFor("link", {
        url: "https://github.com/ziyadev/feedbackr/pull/20",
      }).label
    ).toBe("Linking feedbackr#20");
    expect(liveLabelFor("thread_state", {}).label).toBe("Checking the thread");
    expect(liveLabelFor("set_status", { status: "review" }).label).toBe(
      "Moving the thread to Ready for you"
    );
    expect(liveLabelFor("unknown_tool", {}).label).toBe("Working");
  });

  test("handles are sanitized and labels clamped", () => {
    const { label } = liveLabelFor("delegate", {
      role: `fixer ${"x".repeat(100)} ghp_secret$(rm)`,
    });
    expect(label.length).toBeLessThanOrEqual(LIVE_LABEL_MAX);
    expect(label).not.toContain(" ghp");
    expect(label).not.toContain("$(");
    expect(liveLabelFor("delegate", {}).label).toBe("Delegating to a worker");
  });

  test("short link labels", () => {
    expect(shortLinkLabel("https://linear.app/acme/issue/ENG-12/x")).toBe(
      "ENG-12"
    );
    expect(shortLinkLabel("https://sentry.io/issues/1")).toBe("sentry.io");
    expect(shortLinkLabel("not a url")).toBe("a link");
  });
});

describe("live reporter", () => {
  const fakeClock = () => {
    const state = { clock: 1000 };
    const writes: { at: number; label: string; step: number }[] = [];
    const sleeps: number[] = [];
    const live = createLiveReporter({
      now: () => state.clock,
      sleep: (ms) => {
        sleeps.push(ms);
        state.clock += ms;
        return Promise.resolve();
      },
      write: (progress) => {
        writes.push(progress);
        return Promise.resolve();
      },
    });
    return { live, sleeps, state, writes };
  };

  test("numbers steps and keeps writes 1000 ms apart, in order", async () => {
    const { live, sleeps, state, writes } = fakeClock();
    live.report("thinking", "Reading the thread");
    live.tool("delegate", { role: "fixer" });
    await live.settle();
    state.clock += 500;
    live.tool("post_message", {});
    await live.settle();
    expect(writes.map((write) => [write.step, write.label])).toEqual([
      [1, "Reading the thread"],
      [2, "Delegating to @fixer"],
      [3, "Writing a message"],
    ]);
    expect(sleeps).toEqual([LIVE_THROTTLE_MS, LIVE_THROTTLE_MS - 500]);
    expect(writes[1]?.at).toBe(1000 + LIVE_THROTTLE_MS);
    expect(writes[2]?.at).toBe(1000 + 2 * LIVE_THROTTLE_MS);
  });

  test("a waiting step is replaced by a newer one", async () => {
    const { live, writes } = fakeClock();
    live.report("thinking", "Reading the thread");
    live.tool("delegate", { role: "fixer" });
    live.tool("link", { url: "https://sentry.io/issues/1" });
    live.tool("post_message", {});
    await live.settle();
    expect(writes.map((write) => [write.step, write.label])).toEqual([
      [1, "Reading the thread"],
      [4, "Writing a message"],
    ]);
  });

  test("stopping doesn't wait for the throttle and writes nothing more", async () => {
    const writes: string[] = [];
    const live = createLiveReporter({
      // The throttle never elapses: a turn must be able to end anyway.
      sleep: () => new Promise<void>(() => undefined),
      write: ({ label }) => {
        writes.push(label);
        return Promise.resolve();
      },
    });
    live.report("thinking", "Reading the thread");
    live.tool("post_message", {});
    await live.stop();
    live.report("thinking", "Thinking");
    expect(writes).toEqual(["Reading the thread"]);
  });
});

describe("message cap with links and code", () => {
  test("backticks and URLs pass; a URL counts as 20 characters", async () => {
    const { checkOrchestratorMessage, messageLength, URL_CHARS } = await import(
      "../convex/threadModel"
    );
    const url = `https://github.com/ziyadev/feedbackr/pull/20?${"q".repeat(200)}`;
    expect(messageLength(`see ${url}`)).toBe(4 + URL_CHARS);
    const text = `**Fixed** \`truncate()\` in \`packages/utils/src/truncate.ts\`, PR ${url}`;
    expect(checkOrchestratorMessage(text)).toBe(text);
  });
});

describe("turn clock", () => {
  const fakeTimers = () => {
    let now = 0;
    let next = 1;
    const pending = new Map<number, { at: number; fn: () => void }>();
    return {
      timers: {
        set: (fn: () => void, ms: number) => {
          const id = next;
          next += 1;
          pending.set(id, { at: now + ms, fn });
          return id;
        },
        clear: (id: unknown) => {
          pending.delete(id as number);
        },
      },
      advance: (ms: number) => {
        now += ms;
        for (const [id, timer] of [...pending]) {
          if (timer.at <= now) {
            pending.delete(id);
            timer.fn();
          }
        }
      },
    };
  };

  test("silence past MODEL_SILENCE_MS aborts; steps and streamed chunks reset it; idle fires after 60 s", () => {
    const fake = fakeTimers();
    let idle = 0;
    const clock = createTurnClock({
      timers: fake.timers,
      // The turn budget is its own clock (next test).
      turnMs: 60 * 60_000,
      onIdle: () => {
        idle += 1;
      },
    });
    fake.advance(59_000);
    clock.step();
    fake.advance(59_000);
    expect(idle).toBe(0);
    fake.advance(2000);
    expect(idle).toBe(1);
    // A model that keeps streaming (long thinking) is never cut off.
    for (let elapsed = 0; elapsed < 3 * MODEL_SILENCE_MS; elapsed += 10_000) {
      fake.advance(10_000);
      clock.alive();
    }
    expect(clock.signal.aborted).toBe(false);
    fake.advance(MODEL_SILENCE_MS - 1000);
    expect(clock.signal.aborted).toBe(false);
    fake.advance(1000);
    expect(clock.timedOut()).toBe("silent");
    expect(clock.signal.aborted).toBe(true);
    clock.dispose();
  });

  test("the whole turn is capped at TURN_BUDGET_MS (under the 4 min watchdog)", () => {
    const fake = fakeTimers();
    const clock = createTurnClock({
      timers: fake.timers,
      onIdle: () => undefined,
    });
    for (let elapsed = 0; elapsed < TURN_BUDGET_MS; elapsed += 50_000) {
      fake.advance(50_000);
      clock.step();
    }
    expect(clock.timedOut()).toBe("turn");
    expect(TURN_BUDGET_MS).toBeLessThan(STALE_TURN_MS);
    // An aborted turn still records stats and finishes: 2 min of margin.
    expect(STALE_TURN_MS).toBeGreaterThanOrEqual(TURN_BUDGET_MS + 2 * 60_000);
  });

  test("timeLeft counts down from the turn budget to 0", () => {
    let now = 1000;
    const clock = createTurnClock({
      timers: fakeTimers().timers,
      now: () => now,
      onIdle: () => undefined,
    });
    expect(clock.timeLeft()).toBe(TURN_BUDGET_MS);
    now += 60_000;
    expect(clock.timeLeft()).toBe(TURN_BUDGET_MS - 60_000);
    now += TURN_BUDGET_MS;
    expect(clock.timeLeft()).toBe(0);
  });

  test("a turn wraps up between steps before its budget can cut a call off", () => {
    const turn = newTurnState();
    const browsing = { toolCalls: [{ toolName: "browser_navigate" }] };
    expect(outOfTurnTime(TURN_WRAP_UP_MS, turn, browsing)).toBe(false);
    expect(turn.cutWhileWorking).toBeUndefined();
    expect(outOfTurnTime(TURN_WRAP_UP_MS - 1, turn, browsing)).toBe(true);
    // It was mid-work: the next turn goes on.
    expect(turn.cutWhileWorking).toBe(true);
    // A turn whose last step spoke or waited was done, not cut off.
    const spoke = newTurnState();
    expect(
      outOfTurnTime(0, spoke, { toolCalls: [{ toolName: "post_message" }] })
    ).toBe(true);
    expect(spoke.cutWhileWorking).toBe(false);
    // The wrap-up leaves room for a whole browser call and the answer.
    expect(TURN_WRAP_UP_MS).toBeLessThan(TURN_BUDGET_MS);
  });

  test("a step did work when it called anything but say, report or wait", () => {
    expect(stepDidWork(undefined)).toBe(false);
    expect(stepDidWork({ toolCalls: [] })).toBe(false);
    expect(stepDidWork({ toolCalls: [{ toolName: "wait" }] })).toBe(false);
    expect(
      stepDidWork({
        toolCalls: [
          { toolName: "post_message" },
          { toolName: "browser_click" },
        ],
      })
    ).toBe(true);
  });
});

describe("draft reply", () => {
  test("reads a partial JSON string value, escapes and all", () => {
    expect(partialJsonStringField("", "text")).toBeUndefined();
    expect(partialJsonStringField('{"te', "text")).toBeUndefined();
    expect(partialJsonStringField('{"text":', "text")).toBeUndefined();
    expect(partialJsonStringField('{"text": "', "text")).toBe("");
    expect(partialJsonStringField('{"text":"Hel', "text")).toBe("Hel");
    expect(
      partialJsonStringField('{"text":"a\\nb \\"q\\" \\u00e9', "text")
    ).toBe('a\nb "q" é');
    // A cut-off escape waits for the rest.
    expect(partialJsonStringField('{"text":"ab\\', "text")).toBe("ab");
    expect(partialJsonStringField('{"text":"ab\\u00', "text")).toBe("ab");
    // Only the top-level key counts, not a value or a nested key.
    expect(
      partialJsonStringField(
        '{"other":"text","x":{"text":"no"},"text":"yes',
        "text"
      )
    ).toBe("yes");
    expect(partialJsonStringField('{"text":"done"}', "text")).toBe("done");
  });

  test("writes are throttled, latest wins, and seal stops them", async () => {
    let clock = 0;
    const writes: string[] = [];
    const reporter = createDraftReporter({
      now: () => clock,
      sleep: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
      write: (draft) => {
        writes.push(draft);
        return Promise.resolve();
      },
    });
    reporter.set("H");
    reporter.set("He");
    reporter.set("Hel");
    await reporter.flush();
    expect(writes).toEqual(["H", "Hel"]);
    expect(clock).toBe(DRAFT_THROTTLE_MS);
    reporter.set("Hel");
    await reporter.flush();
    expect(writes).toEqual(["H", "Hel"]);
    await reporter.seal();
    reporter.set("Hello");
    await reporter.flush();
    expect(writes).toEqual(["H", "Hel"]);
    reporter.open();
    reporter.set("");
    await reporter.flush();
    expect(writes).toEqual(["H", "Hel", ""]);
  });

  test("a draft never ends in half an emoji", async () => {
    const writes: string[] = [];
    const reporter = createDraftReporter({
      now: () => 0,
      sleep: () => Promise.resolve(),
      write: (draft) => {
        writes.push(draft);
        return Promise.resolve();
      },
    });
    // The pair's second half hasn't streamed in yet.
    reporter.set(
      partialJsonStringField('{"text":"Done \\ud83d', "text") ?? "missing"
    );
    await reporter.flush();
    reporter.set(
      partialJsonStringField('{"text":"Done \\ud83d\\ude80', "text") ?? ""
    );
    await reporter.flush();
    expect(writes).toEqual(["Done ", "Done \u{1F680}"]);
  });

  test("captures a post_message body, else plain text, per step", async () => {
    const writes: string[] = [];
    let writing = 0;
    let canShow = true;
    const reporter = createDraftReporter({
      now: () => 0,
      sleep: () => Promise.resolve(),
      write: (draft) => {
        writes.push(draft);
        return Promise.resolve();
      },
    });
    const capture = createDraftCapture({
      reporter,
      canShow: () => canShow,
      onWriting: () => {
        writing += 1;
      },
    });
    capture({ type: "start-step" });
    capture({ type: "text-delta", id: "t", text: "Looking" });
    await reporter.flush();
    capture({ type: "tool-input-start", id: "c1", toolName: "post_message" });
    capture({ type: "tool-input-delta", id: "c1", delta: '{"text":"On ' });
    await reporter.flush();
    capture({ type: "tool-input-delta", id: "c1", delta: 'it."}' });
    capture({ type: "text-delta", id: "t", text: " ignored" });
    await reporter.flush();
    expect(writing).toBe(1);
    expect(writes).toEqual(["Looking", "On", "On it."]);
    canShow = false;
    capture({ type: "start-step" });
    capture({ type: "text-delta", id: "t", text: "Hidden" });
    await reporter.flush();
    expect(writes).toEqual(["Looking", "On", "On it.", ""]);
  });

  test("shows partial text with light checks only", () => {
    expect(shownDraft("  ")).toBe("");
    expect(shownDraft("# Heading-like ")).toBe("# Heading-like");
    expect(shownDraft("- a")).toBe("- a");
    expect(shownDraft("Summary: on it")).toBe("Summary: on it");
  });

  test("freezes a draft past the cap at the cap, with an ellipsis", () => {
    const long = "word ".repeat(100);
    const frozen = shownDraft(long);
    expect(frozen.endsWith("\u2026")).toBe(true);
    expect(countedLength(frozen)).toBeLessThanOrEqual(ORCHESTRATOR_MESSAGE_MAX);
    expect(frozen.length).toBeGreaterThan(ORCHESTRATOR_MESSAGE_MAX - 10);
    // More text streaming in keeps the same frozen draft.
    expect(shownDraft(`${long}more words`)).toBe(frozen);
    // A URL counts as URL_CHARS and is never cut in half.
    const url = `https://example.com/${"x".repeat(300)}`;
    const withUrl = shownDraft(`${"a".repeat(270)} ${url} tail`);
    expect(withUrl).toBe(`${"a".repeat(270)}\u2026`);
    expect(shownDraft(`See ${url} ok`)).toBe(`See ${url} ok`);
  });

  test("keeps a refused post_message draft until the retry replaces it", async () => {
    const writes: string[] = [];
    const reporter = createDraftReporter({
      now: () => 0,
      sleep: () => Promise.resolve(),
      write: (draft) => {
        writes.push(draft);
        return Promise.resolve();
      },
    });
    const capture = createDraftCapture({
      reporter,
      canShow: () => true,
      onWriting: () => undefined,
    });
    const long = "x".repeat(ORCHESTRATOR_MESSAGE_MAX + 20);
    capture({ type: "start-step" });
    capture({ type: "tool-input-start", id: "c1", toolName: "post_message" });
    capture({
      type: "tool-input-delta",
      id: "c1",
      delta: `{"text":"${long}"}`,
    });
    await reporter.flush();
    const frozen = `${"x".repeat(ORCHESTRATOR_MESSAGE_MAX - 1)}\u2026`;
    expect(writes).toEqual([frozen]);
    // The tool refused it: the next step keeps the bubble, plain text and an
    // empty body don't replace it, the retry's first characters do.
    capture({ type: "start-step" });
    capture({ type: "text-delta", id: "t", text: "Too long, retrying" });
    capture({ type: "tool-input-start", id: "c2", toolName: "post_message" });
    capture({ type: "tool-input-delta", id: "c2", delta: '{"text":"' });
    await reporter.flush();
    expect(writes).toEqual([frozen]);
    capture({ type: "tool-input-delta", id: "c2", delta: 'Short."}' });
    await reporter.flush();
    expect(writes).toEqual([frozen, "Short."]);
  });

  test("clears last step's narration, not a refused post_message", async () => {
    const writes: string[] = [];
    const reporter = createDraftReporter({
      now: () => 0,
      sleep: () => Promise.resolve(),
      write: (draft) => {
        writes.push(draft);
        return Promise.resolve();
      },
    });
    const capture = createDraftCapture({
      reporter,
      canShow: () => true,
      onWriting: () => undefined,
    });
    capture({ type: "start-step" });
    capture({ type: "text-delta", id: "t", text: "Sending it to the fixer" });
    await reporter.flush();
    capture({ type: "start-step" });
    await reporter.flush();
    expect(writes).toEqual(["Sending it to the fixer", ""]);
    capture({ type: "tool-input-start", id: "c1", toolName: "post_message" });
    capture({
      type: "tool-input-delta",
      id: "c1",
      delta: '{"text":"Too long"}',
    });
    await reporter.flush();
    capture({ type: "start-step" });
    await reporter.flush();
    expect(writes).toEqual(["Sending it to the fixer", "", "Too long"]);
  });

  test("a frozen draft never shrinks when a URL streams in at the cap", async () => {
    const writes: string[] = [];
    const reporter = createDraftReporter({
      now: () => 0,
      sleep: () => Promise.resolve(),
      write: (draft) => {
        writes.push(draft);
        return Promise.resolve();
      },
    });
    const capture = createDraftCapture({
      reporter,
      canShow: () => true,
      onWriting: () => undefined,
    });
    const lead = "a".repeat(ORCHESTRATOR_MESSAGE_MAX - 2);
    capture({ type: "start-step" });
    capture({ type: "tool-input-start", id: "c1", toolName: "post_message" });
    capture({ type: "tool-input-delta", id: "c1", delta: `{"text":"${lead} ` });
    await reporter.flush();
    for (const delta of [
      "ht",
      "tp",
      "s:",
      "//",
      "example.com/page",
      ' more"}',
    ]) {
      capture({ type: "tool-input-delta", id: "c1", delta });
      // biome-ignore lint/performance/noAwaitInLoops: each delta is checked in order
      await reporter.flush();
    }
    const frozen = `${lead}\u2026`;
    expect(writes).toEqual([lead, frozen]);
    // The pure cut also never lands inside a scheme that is still arriving.
    expect(shownDraft(`${lead} htt`)).toBe(frozen);
    expect(shownDraft(`${lead} https:/`)).toBe(frozen);
  });
});

describe("createSerial", () => {
  test("writes run one at a time in call order, past a failed one", async () => {
    const order: string[] = [];
    const gate = Promise.withResolvers<void>();
    const inTurn = createSerial();
    const first = inTurn(async () => {
      await gate.promise;
      order.push("first");
      throw new Error("lost");
    });
    const second = inTurn(() => {
      order.push("second");
      return Promise.resolve(2);
    });
    expect(order).toEqual([]);
    gate.resolve();
    await expect(first).rejects.toThrow("lost");
    expect(await second).toBe(2);
    expect(order).toEqual(["first", "second"]);
  });
});
