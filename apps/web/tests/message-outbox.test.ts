import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import {
  createMessageOutbox,
  queuedMessageCount,
  restoreSavedOutboxes,
  savedOutboxes,
  savedOutboxKey,
  savedQueue,
} from "#/lib/message-outbox.ts";

interface Sent {
  clientId: string;
  text: string;
}

/** A backend that takes `ms` per call and records each call's batch. */
const slowBackend = (ms: number) => {
  const calls: Sent[][] = [];
  const stored: string[] = [];
  const send = async (batch: Sent[]) => {
    calls.push(batch);
    await new Promise((resolve) => setTimeout(resolve, ms));
    for (const item of batch) {
      if (!stored.includes(item.clientId)) {
        stored.push(item.clientId);
      }
    }
    return batch.map((item) => item.clientId);
  };
  return { calls, send, stored };
};

const noWait = () => Promise.resolve();

describe("message outbox", () => {
  test("messages typed while one is on its way go together, in order", async () => {
    const backend = slowBackend(20);
    const outbox = createMessageOutbox({ send: backend.send, sleep: noWait });
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        outbox.push({ clientId: `c${index}`, text: `spam ${index}` })
      )
    );
    expect(results.every((result) => result.ok)).toBe(true);
    expect(backend.stored).toEqual(
      Array.from({ length: 10 }, (_, index) => `c${index}`)
    );
    // The first goes alone; the nine typed meanwhile follow in one call.
    expect(backend.calls.map((batch) => batch.length)).toEqual([1, 9]);
  });

  test("a dropped call is retried with the same ids, and nothing overtakes it", async () => {
    let failures = 1;
    const stored: string[] = [];
    const outbox = createMessageOutbox({
      send: (batch: Sent[]) => {
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(new Error("Connection lost"));
        }
        stored.push(...batch.map((item) => item.clientId));
        return Promise.resolve(batch.map(() => null));
      },
      sleep: noWait,
    });
    const first = outbox.push({ clientId: "a", text: "one" });
    const second = outbox.push({ clientId: "b", text: "two" });
    expect((await first).ok).toBe(true);
    expect((await second).ok).toBe(true);
    expect(stored).toEqual(["a", "b"]);
  });

  test("a refused message fails alone; the ones around it still go", async () => {
    const stored: string[] = [];
    const outbox = createMessageOutbox({
      send: (batch: Sent[]) => {
        if (batch.some((item) => item.text === "bad")) {
          return Promise.reject(
            new ConvexError({ code: "invalid", message: "Too long" })
          );
        }
        stored.push(...batch.map((item) => item.text));
        return Promise.resolve(batch.map(() => null));
      },
      sleep: noWait,
    });
    const results = await Promise.all([
      outbox.push({ clientId: "1", text: "before" }),
      outbox.push({ clientId: "2", text: "bad" }),
      outbox.push({ clientId: "3", text: "after" }),
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, false, true]);
    expect(stored).toEqual(["before", "after"]);
    const [, refused] = results;
    expect(refused && !refused.ok && refused.error).toBeInstanceOf(ConvexError);
  });

  test("gives up after its retries and says so (the text goes back)", async () => {
    const outbox = createMessageOutbox({
      send: () => Promise.reject(new Error("Server error")),
      sleep: noWait,
      maxAttempts: 3,
    });
    const result = await outbox.push({ clientId: "x", text: "lost?" });
    expect(result.ok).toBe(false);
  });

  test("counts what waits outside a call, so a restart can ask first", async () => {
    let wake: () => void = () => undefined;
    let tries = 0;
    const outbox = createMessageOutbox({
      send: (batch: Sent[]) => {
        tries += 1;
        return tries === 1
          ? Promise.reject(new Error("Connection lost"))
          : Promise.resolve(batch.map(() => null));
      },
      sleep: () =>
        new Promise<void>((resolve) => {
          wake = resolve;
        }),
    });
    const before = queuedMessageCount();
    const sent = outbox.push({ clientId: "q", text: "wait" });
    // In a call, Convex's own count has it; waiting to retry, this does.
    expect(queuedMessageCount()).toBe(before);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(queuedMessageCount()).toBe(before + 1);
    wake();
    expect((await sent).ok).toBe(true);
    expect(queuedMessageCount()).toBe(before);
  });
});

/** An in-memory stand-in for localStorage. */
const memoryStorage = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
};

test("a reload mid-queue loses nothing and stores nothing twice", async () => {
  const storage = memoryStorage();
  const stored: string[] = [];
  const store = (batch: readonly Sent[]) => {
    for (const item of batch) {
      if (!stored.includes(item.clientId)) {
        stored.push(item.clientId);
      }
    }
  };
  // Before the reload: the first call reaches the backend (stored) but its
  // answer never comes back; the page goes away with the rest still queued.
  const before = createMessageOutbox<Sent, null>({
    saved: savedQueue(storage, savedOutboxKey("chat", "c1")),
    send: (batch) => {
      store(batch);
      return new Promise<null[]>(() => undefined);
    },
  });
  for (const index of [0, 1, 2, 3, 4]) {
    before.push({ clientId: `m${index}`, text: `message ${index}` });
  }
  await Promise.resolve();
  expect(stored).toEqual(["m0"]);
  expect(savedOutboxes(storage)).toEqual([
    {
      kind: "chat",
      messages: [0, 1, 2, 3, 4].map((index) => ({
        clientId: `m${index}`,
        text: `message ${index}`,
      })),
      target: "c1",
    },
  ]);

  // The next launch sends what was saved; the backend skips m0.
  const calls: string[] = [];
  await restoreSavedOutboxes(storage, (kind, target, batch) => {
    calls.push(`${kind}:${target}`);
    store(batch as Sent[]);
    return Promise.resolve();
  });
  expect(stored).toEqual(["m0", "m1", "m2", "m3", "m4"]);
  expect(new Set(calls)).toEqual(new Set(["chat:c1"]));
  expect(savedOutboxes(storage)).toEqual([]);
});

test("saved messages the next launch can't send yet stay saved", async () => {
  const storage = memoryStorage();
  savedQueue<Sent>(storage, savedOutboxKey("thread", "t1")).add({
    clientId: "a",
    text: "hello",
  });
  await restoreSavedOutboxes(
    storage,
    () => Promise.reject(new Error("offline")),
    { maxAttempts: 2, sleep: noWait }
  );
  expect(savedOutboxes(storage)).toEqual([
    {
      kind: "thread",
      messages: [{ clientId: "a", text: "hello" }],
      target: "t1",
    },
  ]);
});
