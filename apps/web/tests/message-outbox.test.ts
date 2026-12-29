import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import type { OutboxLocks } from "#/lib/message-outbox.ts";
import {
  createMessageOutbox,
  keyLock,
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

/**
 * A backend whose answers come late, as Convex's do: a mutation is committed
 * (stored) when the call arrives, but the page hears back only when `ack`
 * runs, once its queries have caught up.
 */
const lateAckBackend = () => {
  const stored: string[] = [];
  const unanswered: (() => void)[] = [];
  const send = (batch: readonly { clientId: string }[]) => {
    for (const item of batch) {
      if (!stored.includes(item.clientId)) {
        stored.push(item.clientId);
      }
    }
    return new Promise<void>((resolve) => {
      unanswered.push(resolve);
    });
  };
  /** Delivers every answer so far, then lets the page act on them. */
  const ack = async () => {
    for (const answer of unanswered.splice(0)) {
      answer();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { ack, send, stored };
};

const savedIds = (storage: ReturnType<typeof memoryStorage>) =>
  savedOutboxes(storage).flatMap((queue) =>
    queue.messages.map((message) => message.clientId)
  );

test("the reload journey: stored, then off disk once the answer comes", async () => {
  const storage = memoryStorage();
  const key = savedOutboxKey("chat", "c1");
  // Left on disk by the page before the reload; m1 already got through.
  const before = savedQueue<Sent>(storage, key);
  for (const index of [1, 2, 3, 4, 5]) {
    before.add({ clientId: `m${index}`, text: `reload ${index}` });
  }
  const backend = lateAckBackend();
  backend.stored.push("m1");

  const restored = restoreSavedOutboxes(storage, (_kind, _target, batch) =>
    backend.send(batch)
  );
  await Promise.resolve();
  // m1 is on its way; the backend skips it.
  expect(backend.stored).toEqual(["m1"]);
  await backend.ack();
  expect(savedIds(storage)).toEqual(["m2", "m3", "m4", "m5"]);
  // The rest are stored: a check reading the backend now sees all of them,
  // but the page hasn't heard yet, so they are still on disk (a close now
  // sends them again next launch, and the backend skips them).
  expect(backend.stored).toEqual(["m1", "m2", "m3", "m4", "m5"]);
  expect(savedIds(storage)).toEqual(["m2", "m3", "m4", "m5"]);
  // The answer: nothing is left, and nothing comes back later.
  await backend.ack();
  await restored;
  expect(savedIds(storage)).toEqual([]);
  expect(storage.getItem(key)).toBeNull();
});

test("the launch-time sender and the composer share a key without undoing each other", async () => {
  const storage = memoryStorage();
  const key = savedOutboxKey("chat", "c1");
  savedQueue<Sent>(storage, key).add({ clientId: "old1", text: "old 1" });
  savedQueue<Sent>(storage, key).add({ clientId: "old2", text: "old 2" });
  const backend = lateAckBackend();
  const restored = restoreSavedOutboxes(storage, (_kind, _target, batch) =>
    backend.send(batch)
  );
  // The person types in the same chat while the saved ones go out.
  const composer = createMessageOutbox<Sent, null>({
    saved: savedQueue(storage, key),
    send: async (batch) => {
      await backend.send(batch);
      return batch.map(() => null);
    },
  });
  const typed = [composer.push({ clientId: "new1", text: "new 1" })];
  await Promise.resolve();
  expect(savedIds(storage)).toEqual(["old1", "old2", "new1"]);

  // Each side's answer drops only its own messages, in whichever order the
  // answers come; a message typed meanwhile is never dropped with them.
  await backend.ack();
  typed.push(composer.push({ clientId: "new2", text: "new 2" }));
  expect(savedIds(storage)).toEqual(["old2", "new2"]);
  await backend.ack();
  await restored;
  expect((await Promise.all(typed)).every((result) => result.ok)).toBe(true);
  expect(backend.stored).toEqual(["old1", "new1", "old2", "new2"]);
  expect(storage.getItem(key)).toBeNull();
});

/** Web Locks for one origin (every window shares it): exclusive, in turn. */
const fakeLocks = () => {
  const held = new Set<string>();
  const waiting = new Map<string, (() => void)[]>();
  const release = (name: string) => {
    const next = waiting.get(name)?.shift();
    if (next) {
      next();
    } else {
      held.delete(name);
    }
  };
  const locks: OutboxLocks = {
    request: async (name, options, run) => {
      if (held.has(name)) {
        if (options.ifAvailable) {
          return await run(null);
        }
        await new Promise<void>((granted) => {
          waiting.set(name, [...(waiting.get(name) ?? []), granted]);
        });
      } else {
        held.add(name);
      }
      try {
        return await run({ name });
      } finally {
        release(name);
      }
    },
  };
  return { held, locks };
};

/** One window's composer outbox on a chat, sharing disk and locks. */
const windowOutbox = (
  storage: ReturnType<typeof memoryStorage>,
  locks: OutboxLocks,
  send: (batch: readonly Sent[]) => Promise<void>
) => {
  const key = savedOutboxKey("chat", "c1");
  return createMessageOutbox<Sent, null>({
    lock: keyLock(key, locks),
    saved: savedQueue(storage, key),
    send: async (batch) => {
      await send(batch);
      return batch.map(() => null);
    },
  });
};

test("two windows on one chat take turns: nothing lost, doubled or left on disk", async () => {
  const storage = memoryStorage();
  const { held, locks } = fakeLocks();
  const backend = lateAckBackend();
  const one = windowOutbox(storage, locks, backend.send);
  const two = windowOutbox(storage, locks, backend.send);
  const key = savedOutboxKey("chat", "c1");

  // Window one's first message is on its way (answer pending)…
  const results = [one.push({ clientId: "a1", text: "one 1" })];
  await Promise.resolve();
  expect(held.has(key)).toBe(true);
  // …while both type. Window two waits its turn; its message isn't on disk
  // yet, since window one owns the key.
  results.push(two.push({ clientId: "b1", text: "two 1" }));
  results.push(one.push({ clientId: "a2", text: "one 2" }));
  expect(savedIds(storage)).toEqual(["a1", "a2"]);
  expect(backend.stored).toEqual(["a1"]);

  // A window opening now: its launch-time sender leaves window one's key alone.
  const resent: string[] = [];
  await restoreSavedOutboxes(
    storage,
    (_kind, _target, batch) => {
      resent.push(...batch.map((message) => message.clientId));
      return Promise.resolve();
    },
    { locks }
  );
  expect(resent).toEqual([]);
  expect(savedIds(storage)).toEqual(["a1", "a2"]);

  for (let round = 0; round < 4; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one answer at a time.
    await backend.ack();
  }
  expect((await Promise.all(results)).every((result) => result.ok)).toBe(true);
  expect(backend.stored).toEqual(["a1", "a2", "b1"]);
  expect(storage.getItem(key)).toBeNull();
  expect(held.has(key)).toBe(false);
});

test("a closed window's leftovers go out once its lock is gone", async () => {
  const storage = memoryStorage();
  const { locks } = fakeLocks();
  const key = savedOutboxKey("chat", "c1");
  savedQueue<Sent>(storage, key).add({ clientId: "x", text: "left behind" });
  const backend = lateAckBackend();
  const restored = restoreSavedOutboxes(
    storage,
    (_kind, _target, batch) => backend.send(batch),
    { locks }
  );
  // Typed meanwhile in this window: waits for the restore, then follows it.
  const typed = windowOutbox(storage, locks, backend.send).push({
    clientId: "y",
    text: "new",
  });
  await Promise.resolve();
  expect(backend.stored).toEqual(["x"]);
  await backend.ack();
  await restored;
  await backend.ack();
  expect((await typed).ok).toBe(true);
  expect(backend.stored).toEqual(["x", "y"]);
  expect(storage.getItem(key)).toBeNull();
});
