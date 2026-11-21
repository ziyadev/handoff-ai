import { describe, expect, test } from "bun:test";
import {
  createLiveReporter,
  createTurnClock,
  LIVE_LABEL_MAX,
  LIVE_THROTTLE_MS,
  liveLabelFor,
  shortLinkLabel,
} from "../convex/orchestratorLive";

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
      "Moving the thread to In review"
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
    await live.tool("delegate", { role: "fixer" });
    state.clock += 500;
    await live.tool("post_message", {});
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
    await live.tool("post_message", {});
    await live.settle();
    expect(writes.map((write) => [write.step, write.label])).toEqual([
      [1, "Reading the thread"],
      [4, "Writing a message"],
    ]);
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

  test("a step past 90 s aborts; steps reset it; idle fires after 60 s", () => {
    const fake = fakeTimers();
    let idle = 0;
    const clock = createTurnClock({
      timers: fake.timers,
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
    expect(clock.signal.aborted).toBe(false);
    fake.advance(30_000);
    expect(clock.timedOut()).toBe("step");
    expect(clock.signal.aborted).toBe(true);
    clock.dispose();
  });

  test("the whole turn is capped at 3 minutes", () => {
    const fake = fakeTimers();
    const clock = createTurnClock({
      timers: fake.timers,
      onIdle: () => undefined,
    });
    for (let elapsed = 0; elapsed < 180_000; elapsed += 50_000) {
      fake.advance(50_000);
      clock.step();
    }
    expect(clock.timedOut()).toBe("turn");
  });
});
