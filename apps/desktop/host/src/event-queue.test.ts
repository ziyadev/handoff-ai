import { expect, test } from "bun:test";
import { EventQueue, RETRY_MS } from "./event-queue.ts";

interface E {
  eventKey: string;
}

const setup = (maxPerMinute: number, fail?: () => boolean) => {
  let now = 0;
  const sent: string[] = [];
  const queue = new EventQueue<E>({
    maxPerMinute,
    now: () => now,
    send: (event) => {
      if (fail?.()) {
        return Promise.reject(new Error("backend down"));
      }
      sent.push(event.eventKey);
      return Promise.resolve();
    },
  });
  return {
    queue,
    sent,
    advance: (ms: number) => {
      now += ms;
    },
  };
};

test("at most N runs a minute; the rest wait in order", async () => {
  const { queue, sent, advance } = setup(3);
  for (const key of ["a", "b", "c", "d", "e"]) {
    queue.push({ eventKey: key });
  }
  expect(await queue.pump()).toBe(3);
  expect(sent).toEqual(["a", "b", "c"]);
  advance(30_000);
  expect(await queue.pump()).toBe(0);
  advance(30_001);
  expect(await queue.pump()).toBe(2);
  expect(sent).toEqual(["a", "b", "c", "d", "e"]);
  expect(queue.size).toBe(0);
});

test("the same event is queued and sent once", async () => {
  const { queue, sent } = setup(10);
  expect(queue.push({ eventKey: "a" })).toBe(true);
  expect(queue.push({ eventKey: "a" })).toBe(false);
  await queue.pump();
  expect(queue.push({ eventKey: "a" })).toBe(false);
  expect(sent).toEqual(["a"]);
});

test("a failed send stays first and is retried after a pause", async () => {
  let down = true;
  const { queue, sent, advance } = setup(10, () => down);
  queue.push({ eventKey: "a" });
  queue.push({ eventKey: "b" });
  expect(await queue.pump()).toBe(0);
  down = false;
  expect(await queue.pump()).toBe(0);
  advance(RETRY_MS);
  expect(await queue.pump()).toBe(2);
  expect(sent).toEqual(["a", "b"]);
});
