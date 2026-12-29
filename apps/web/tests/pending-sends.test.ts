import { describe, expect, test } from "bun:test";
import {
  pendingSendsWarning,
  reloadUnlessSending,
  waitForSends,
} from "#/lib/pending-sends.ts";

const clientWith = (counts: number[]) => {
  let index = 0;
  return {
    connectionState: () => {
      const inflightMutations = counts[Math.min(index, counts.length - 1)] ?? 0;
      index += 1;
      return { inflightMutations } as never;
    },
  };
};

// The page's outboxes are module state other test files fill: count none here.
const noQueue = () => 0;

describe("reloadUnlessSending", () => {
  test("reloads straight away when nothing is waiting", () => {
    let reloaded = false;
    let asked = false;
    const done = reloadUnlessSending(
      clientWith([0]),
      () => {
        reloaded = true;
      },
      () => {
        asked = true;
        return false;
      },
      noQueue
    );
    expect([done, reloaded, asked]).toEqual([true, true, false]);
  });

  test("asks first while messages are waiting, and keeps them on no", () => {
    let reloaded = false;
    const questions: string[] = [];
    const done = reloadUnlessSending(
      clientWith([2]),
      () => {
        reloaded = true;
      },
      (message) => {
        questions.push(message);
        return false;
      },
      noQueue
    );
    expect([done, reloaded]).toEqual([false, false]);
    expect(questions).toEqual([pendingSendsWarning(2)]);
  });

  test("reloads when the person says so", () => {
    let reloaded = false;
    reloadUnlessSending(
      clientWith([1]),
      () => {
        reloaded = true;
      },
      () => true,
      noQueue
    );
    expect(reloaded).toBe(true);
  });
});

describe("waitForSends", () => {
  const noSleep = () => Promise.resolve();

  test("resolves true once the queue drains", async () => {
    expect(
      await waitForSends(clientWith([3, 1, 0]), 1000, noSleep, noQueue)
    ).toBe(true);
  });

  test("gives up after the timeout", async () => {
    expect(await waitForSends(clientWith([1]), 300, noSleep, noQueue)).toBe(
      false
    );
  });

  test("warning reads right for one and many", () => {
    expect(pendingSendsWarning(1)).toContain("hasn't reached");
    expect(pendingSendsWarning(3)).toContain("3 messages");
  });
});
