import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import type { OutboxLocks, OutboxWindow } from "#/lib/message-outbox.ts";
import {
  claimWindow,
  createMessageOutbox,
  outboxPersistence,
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

/** A window without Web Locks, with this id. */
const plainWindow = (id: string): OutboxWindow => ({
  id,
  isOwned: () => true,
  owned: Promise.resolve(),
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
    saved: savedQueue(storage, savedOutboxKey("chat", "c1", "w1")),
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
  expect(savedIds(storage)).toEqual(["m0", "m1", "m2", "m3", "m4"]);

  // The next launch (a new window) sends what was saved; the backend skips m0.
  const calls: string[] = [];
  await restoreSavedOutboxes(
    storage,
    (kind, target, batch) => {
      calls.push(`${kind}:${target}`);
      store(batch as Sent[]);
      return Promise.resolve();
    },
    { locks: undefined, window: plainWindow("w2") }
  );
  expect(stored).toEqual(["m0", "m1", "m2", "m3", "m4"]);
  expect(new Set(calls)).toEqual(new Set(["chat:c1"]));
  expect(savedOutboxes(storage)).toEqual([]);
});

test("saved messages the next launch can't send yet stay saved", async () => {
  const storage = memoryStorage();
  const key = savedOutboxKey("thread", "t1", "w1");
  savedQueue<Sent>(storage, key).add({ clientId: "a", text: "hello" });
  await restoreSavedOutboxes(
    storage,
    () => Promise.reject(new Error("offline")),
    {
      locks: undefined,
      maxAttempts: 2,
      sleep: noWait,
      window: plainWindow("w2"),
    }
  );
  expect(savedOutboxes(storage)).toEqual([
    {
      key,
      kind: "thread",
      messages: [{ clientId: "a", text: "hello" }],
      target: "t1",
      windowId: "w1",
    },
  ]);
});

test("a window's own queue is left to its composer", async () => {
  const storage = memoryStorage();
  savedQueue<Sent>(storage, savedOutboxKey("chat", "c1", "w1")).add({
    clientId: "a",
    text: "mine",
  });
  const sent: string[] = [];
  await restoreSavedOutboxes(
    storage,
    (_kind, _target, batch) => {
      sent.push(...batch.map((message) => message.clientId));
      return Promise.resolve();
    },
    { locks: undefined, window: plainWindow("w1") }
  );
  expect(sent).toEqual([]);
  expect(savedIds(storage)).toEqual(["a"]);
});

test("the reload journey: stored, then off disk once the answer comes", async () => {
  const storage = memoryStorage();
  const key = savedOutboxKey("chat", "c1", "w1");
  // Left on disk by the page before the reload; m1 already got through.
  const before = savedQueue<Sent>(storage, key);
  for (const index of [1, 2, 3, 4, 5]) {
    before.add({ clientId: `m${index}`, text: `reload ${index}` });
  }
  const backend = lateAckBackend();
  backend.stored.push("m1");

  const restored = restoreSavedOutboxes(
    storage,
    (_kind, _target, batch) => backend.send(batch),
    { locks: undefined, window: plainWindow("w2") }
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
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

/**
 * Web Locks for one origin: each window is a client; closing one drops what
 * it holds and what it waits for, as the browser does when a page goes.
 */
const lockTable = () => {
  const holders = new Map<string, symbol>();
  const waiters = new Map<string, { client: symbol; grant: () => void }[]>();
  const grantNext = (name: string) => {
    const next = waiters.get(name)?.shift();
    if (next) {
      holders.set(name, next.client);
      next.grant();
    } else {
      holders.delete(name);
    }
  };
  const open = (id: string) => {
    const client = Symbol(id);
    let closed = false;
    const locks: OutboxLocks = {
      request: async (name, options, run) => {
        if (holders.has(name)) {
          if (options.ifAvailable) {
            return await run(null);
          }
          await new Promise<void>((grant) => {
            waiters.set(name, [
              ...(waiters.get(name) ?? []),
              { client, grant },
            ]);
          });
        } else {
          holders.set(name, client);
        }
        try {
          return await run({ name });
        } finally {
          if (!closed && holders.get(name) === client) {
            grantNext(name);
          }
        }
      },
    };
    const close = () => {
      closed = true;
      for (const [name, list] of waiters) {
        waiters.set(
          name,
          list.filter((waiter) => waiter.client !== client)
        );
      }
      for (const [name, holder] of [...holders]) {
        if (holder === client) {
          grantNext(name);
        }
      }
    };
    return { close, locks, window: claimWindow(locks, id) };
  };
  return { open };
};

type FakeWindow = ReturnType<ReturnType<typeof lockTable>["open"]>;

/** A window's composer on chat c1; once the window is closed, its calls go nowhere. */
const composerIn = (
  storage: ReturnType<typeof memoryStorage>,
  win: FakeWindow,
  backend: ReturnType<typeof lateAckBackend>,
  isClosed: () => boolean = () => false
) =>
  createMessageOutbox<Sent, null>({
    ...outboxPersistence<Sent>("chat", "c1", {
      locks: win.locks,
      storage,
      window: win.window,
    }),
    send: async (batch) => {
      if (isClosed()) {
        await new Promise(() => undefined);
      }
      await backend.send(batch);
      return batch.map(() => null);
    },
  });

/** Answers until `done` settles (a few rounds at most). */
const ackUntil = async (
  backend: ReturnType<typeof lateAckBackend>,
  done: Promise<unknown>
) => {
  let settled = false;
  done.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    }
  );
  for (let round = 0; round < 10 && !settled; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one answer at a time.
    await backend.ack();
  }
  await done;
};

test("two open windows on one chat: each saves at once, they send in turn", async () => {
  const storage = memoryStorage();
  const table = lockTable();
  const backend = lateAckBackend();
  const one = table.open("w1");
  const two = table.open("w2");
  await Promise.all([one.window.owned, two.window.owned]);
  const inOne = composerIn(storage, one, backend);
  const inTwo = composerIn(storage, two, backend);

  const results = [inOne.push({ clientId: "a1", text: "one 1" })];
  await Promise.resolve();
  results.push(inTwo.push({ clientId: "b1", text: "two 1" }));
  results.push(inOne.push({ clientId: "a2", text: "one 2" }));
  // All on disk the moment they're typed, each window under its own key;
  // window two's waits for window one's turn to send.
  expect(savedIds(storage).sort()).toEqual(["a1", "a2", "b1"]);
  expect(backend.stored).toEqual(["a1"]);

  // A third window opening now leaves both open windows' keys alone.
  const three = table.open("w3");
  const resent: string[] = [];
  await restoreSavedOutboxes(
    storage,
    (_kind, _target, batch) => {
      resent.push(...batch.map((message) => message.clientId));
      return Promise.resolve();
    },
    { locks: three.locks, window: three.window }
  );
  expect(resent).toEqual([]);

  await ackUntil(backend, Promise.all(results));
  expect((await Promise.all(results)).every((result) => result.ok)).toBe(true);
  expect(backend.stored).toEqual(["a1", "a2", "b1"]);
  expect(savedOutboxes(storage)).toEqual([]);
});

test("a window closed while its message waits: the next launch sends it once", async () => {
  const storage = memoryStorage();
  const table = lockTable();
  const backend = lateAckBackend();
  const one = table.open("w1");
  const two = table.open("w2");
  await Promise.all([one.window.owned, two.window.owned]);
  let twoClosed = false;
  const inOne = composerIn(storage, one, backend);
  const inTwo = composerIn(storage, two, backend, () => twoClosed);

  // Window one's call hangs; window two types, then is closed.
  const fromOne = [inOne.push({ clientId: "a1", text: "one 1" })];
  await Promise.resolve();
  fromOne.push(inOne.push({ clientId: "a2", text: "one 2" }));
  inTwo.push({ clientId: "b1", text: "two 1" });
  inTwo.push({ clientId: "b2", text: "two 2" });
  twoClosed = true;
  two.close();
  expect(savedIds(storage).sort()).toEqual(["a1", "a2", "b1", "b2"]);

  // Reopened: it adopts window two's orphaned queue (not window one's, still
  // open) and sends it after window one's turn.
  const reopened = table.open("w3");
  const restored = restoreSavedOutboxes(
    storage,
    (_kind, _target, batch) => backend.send(batch),
    { locks: reopened.locks, window: reopened.window }
  );
  await ackUntil(backend, Promise.all([restored, ...fromOne]));
  expect(backend.stored).toEqual(["a1", "a2", "b1", "b2"]);
  expect(savedOutboxes(storage)).toEqual([]);
});

test("two windows launching together adopt an orphan once", async () => {
  const storage = memoryStorage();
  const table = lockTable();
  savedQueue<Sent>(storage, savedOutboxKey("chat", "c1", "gone")).add({
    clientId: "x",
    text: "left behind",
  });
  const backend = lateAckBackend();
  const calls: string[][] = [];
  const send = (
    _kind: string,
    _target: string,
    batch: { clientId: string }[]
  ) => {
    calls.push(batch.map((message) => message.clientId));
    return backend.send(batch);
  };
  const one = table.open("w1");
  const two = table.open("w2");
  const both = Promise.all([
    restoreSavedOutboxes(storage, send, {
      locks: one.locks,
      window: one.window,
    }),
    restoreSavedOutboxes(storage, send, {
      locks: two.locks,
      window: two.window,
    }),
  ]);
  await ackUntil(backend, both);
  expect(calls).toEqual([["x"]]);
  expect(savedOutboxes(storage)).toEqual([]);
});

test("writes made before the window holds its lock keep their order", async () => {
  const storage = memoryStorage();
  let owned = false;
  let grant: () => void = () => undefined;
  const win: OutboxWindow = {
    id: "w1",
    isOwned: () => owned,
    owned: new Promise<void>((resolve) => {
      grant = resolve;
    }),
  };
  const key = savedOutboxKey("chat", "c1", "w1");
  const { saved } = outboxPersistence<Sent>("chat", "c1", {
    locks: undefined,
    storage,
    window: win,
  });
  saved?.add({ clientId: "a", text: "early" });
  // Settled right as the lock arrives, before the waiting add has run: the
  // drop must still come after it.
  owned = true;
  saved?.remove(["a"]);
  grant();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(storage.getItem(key)).toBeNull();
});
