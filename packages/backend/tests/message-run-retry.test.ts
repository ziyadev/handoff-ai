import { describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";

const threadRuns = await import("../convex/threadRuns");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const messageRun = (threadRuns.messageRun as unknown as { _handler: Handler })
  ._handler;

interface Call {
  args: unknown;
  name: string;
}

/** An action ctx whose every query fails with `error`. */
const failingCtx = (error: Error) => {
  const mutations: Call[] = [];
  const scheduled: (Call & { ms: number })[] = [];
  const ctx = {
    runQuery: () => Promise.reject(error),
    runMutation: (ref: unknown, args: unknown) => {
      mutations.push({ name: getFunctionName(ref as never), args });
      return Promise.resolve(null);
    },
    scheduler: {
      runAfter: (ms: number, ref: unknown, args: unknown) => {
        scheduled.push({ ms, name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
    },
  };
  return { ctx, mutations, scheduled };
};

const ARGS = { sessionId: "sessions:1", text: "hi", messageId: "queue:q1" };

describe("a follow-up whose preparation fails", () => {
  test("a failed Convex read is tried again later, same message id", async () => {
    const { ctx, mutations, scheduled } = failingCtx(
      new Error("Function execution timed out (maximum duration: 1s)")
    );
    await messageRun(ctx, ARGS);
    expect(mutations).toHaveLength(0);
    expect(scheduled).toEqual([
      {
        ms: 2000,
        name: "threadRuns:messageRun",
        args: { ...ARGS, attempt: 1 },
      },
    ]);
  });

  test("after the last try the session says it couldn't take the message", async () => {
    const { ctx, mutations, scheduled } = failingCtx(new Error("timed out"));
    await messageRun(ctx, { ...ARGS, attempt: 3 });
    expect(scheduled).toHaveLength(0);
    expect(mutations.map((call) => call.name)).toEqual([
      "threadRuns:noteDeliveryFailure",
    ]);
  });

  test("a deliberate refusal is not retried", async () => {
    const { ctx, mutations, scheduled } = failingCtx(
      new ConvexError("Plan mode isn't supported here.")
    );
    await messageRun(ctx, ARGS);
    expect(scheduled).toHaveLength(0);
    expect(mutations.map((call) => call.name)).toEqual([
      "threadRuns:noteDeliveryFailure",
    ]);
  });
});

describe("an approval's answer (approvalRestart.ts)", () => {
  const ANSWER = { ...ARGS, approvalId: "threadActivities:1" };

  test("stays marked for the next start while it is tried again", async () => {
    const { ctx, mutations } = failingCtx(new Error("timed out"));
    await messageRun(ctx, ANSWER);
    expect(mutations).toHaveLength(0);
  });

  test("is no longer sent again once delivery gave up", async () => {
    const { ctx, mutations } = failingCtx(new Error("timed out"));
    await messageRun(ctx, { ...ANSWER, attempt: 3 });
    expect(mutations).toEqual([
      expect.objectContaining({ name: "threadRuns:noteDeliveryFailure" }),
      {
        name: "approvalRestart:answerSettled",
        args: { approvalId: "threadActivities:1" },
      },
    ]);
  });
});
