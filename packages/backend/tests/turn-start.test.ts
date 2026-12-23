import { describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { turn } from "../convex/orchestratorRuntime";

// How a turn starts (orchestratorRuntime.turn): its events and its context
// are read at the same time, and a failure of either still ends the turn.

const EVENT = { _id: "e1", at: 1, kind: "human-message", text: "Hi" };

const start = (reads: {
  events: () => Promise<unknown>;
  setup: () => Promise<unknown>;
  thread?: { paused: boolean; status: string };
}) => {
  const asked: string[] = [];
  const finished: Record<string, unknown>[] = [];
  const ctx = {
    runQuery: (ref: unknown) => {
      const name = getFunctionName(ref as never);
      asked.push(name);
      return name === "orchestratorContext:load"
        ? reads.setup()
        : reads
            .events()
            .then((events) => ({ events, thread: reads.thread ?? null }));
    },
    runMutation: (_ref: unknown, args: Record<string, unknown>) => {
      finished.push(args);
      return Promise.resolve("idle");
    },
  };
  const { _handler } = turn as unknown as {
    _handler: (ctx: unknown, args: unknown) => Promise<null>;
  };
  const done = _handler(ctx, { threadId: "t1", turnSeq: 3 });
  return { asked: [...asked], done, finished };
};

describe("turn start", () => {
  test("asks for the context before the events have arrived", async () => {
    const events = Promise.withResolvers<unknown>();
    const { asked, done, finished } = start({
      events: () => events.promise,
      setup: () => Promise.resolve(null),
    });
    expect(asked.sort()).toEqual([
      "orchestratorContext:load",
      "orchestratorMcp:turnTools",
      "orchestratorRuntime:pendingEvents",
    ]);
    events.resolve([EVENT]);
    await done;
    expect(finished).toMatchObject([{ turnSeq: 3, consumedIds: ["e1"] }]);
  });

  test("a failed context read is a retry that keeps the events", async () => {
    const { done, finished } = start({
      events: () => Promise.resolve([EVENT]),
      setup: () => Promise.reject(new Error("Server Error")),
    });
    await done;
    expect(finished).toMatchObject([
      { turnSeq: 3, consumedIds: [], retry: { kind: "backend" } },
    ]);
  });

  test("a context read before the thread moved is read again", async () => {
    const setup = (status: string, orchestratorPaused: boolean) => ({
      context: { thread: { status } },
      orchestratorPaused,
    });
    // Each second read is paused, so the turn ends right after it.
    const reads = async (first: unknown, status = "progress") => {
      const queue = [first, setup(status, true)];
      const { done } = start({
        events: () => Promise.resolve([EVENT]),
        setup: () => Promise.resolve(queue.shift()),
        thread: { paused: true, status },
      });
      await done;
      return 2 - queue.length;
    };
    expect(await reads(setup("backlog", true))).toBe(2);
    expect(await reads(setup("progress", false))).toBe(2);
    expect(await reads(setup("progress", true))).toBe(1);
  });

  test("with no events, a failed context read doesn't matter", async () => {
    const { done, finished } = start({
      events: () => Promise.resolve([]),
      setup: () => Promise.reject(new Error("Server Error")),
    });
    await done;
    expect(finished).toEqual([{ threadId: "t1", turnSeq: 3, consumedIds: [] }]);
  });
});
