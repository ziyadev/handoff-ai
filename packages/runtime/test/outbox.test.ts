import { describe, expect, test } from "bun:test";
import type { OutboxStorage, SendOutcome } from "../src/outbox.ts";
import {
  createOutbox,
  MAX_ATTEMPTS,
  MAX_PENDING,
  RETRY_BACKOFF_MS,
  TERMINAL_MAX_ATTEMPTS,
  TERMINAL_TTL_MS,
} from "../src/outbox.ts";

const ENTRY_KEY = /^outbox:\d{10}$/u;

interface Payload {
  event: string;
  n?: number;
  seq?: number;
}

/** The DO's synchronous KV, in memory (list sorted by key, like SQLite). */
const memoryStorage = (): OutboxStorage & { map: Map<string, unknown> } => {
  const map = new Map<string, unknown>();
  return {
    map,
    get: <T>(key: string) => map.get(key) as T | undefined,
    put: (key, value) => {
      map.set(key, structuredClone(value));
    },
    delete: (key) => map.delete(key),
    list: <T>({ prefix }: { prefix: string }) =>
      [...map.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : 1)) as [string, T][],
  };
};

interface Harness {
  arms: number[];
  clock: { now: number };
  outbox: ReturnType<typeof createOutbox<Payload>>;
  script: SendOutcome[];
  sent: Payload[];
  storage: ReturnType<typeof memoryStorage>;
}

/** `script` answers the sends in order; an empty script acks. */
const harness = (
  storage = memoryStorage(),
  clock = { now: 1_000_000 }
): Harness => {
  const sent: Payload[] = [];
  const arms: number[] = [];
  const script: SendOutcome[] = [];
  const outbox = createOutbox<Payload>({
    storage,
    now: () => clock.now,
    send: (payload) => {
      sent.push(payload);
      return Promise.resolve(script.shift() ?? "ack");
    },
    onArm: (at) => {
      arms.push(at);
    },
  });
  return { outbox, storage, sent, arms, script, clock };
};

const settle = async (outbox: Harness["outbox"]): Promise<void> => {
  await outbox.drain();
  await outbox.drain();
};

describe("run callback outbox", () => {
  test("numbers from 1 and sends in order", async () => {
    const h = harness();
    h.outbox.enqueue({ event: "started" }, { terminal: false });
    h.outbox.enqueue({ event: "items" }, { terminal: false });
    h.outbox.enqueue({ event: "turn-finished" }, { terminal: true });
    await settle(h.outbox);
    expect(h.sent.map((p) => [p.seq, p.event])).toEqual([
      [1, "started"],
      [2, "items"],
      [3, "turn-finished"],
    ]);
    expect(h.outbox.status()).toEqual({ pending: 0, lastSeq: 3 });
  });

  test("nothing after a retried entry goes out until it succeeds", async () => {
    const h = harness();
    h.script.push("retry");
    h.outbox.enqueue({ event: "items", n: 1 }, { terminal: false });
    h.outbox.enqueue({ event: "items", n: 2 }, { terminal: false });
    h.outbox.enqueue({ event: "turn-finished" }, { terminal: true });
    await settle(h.outbox);
    expect(h.sent.map((p) => p.seq)).toEqual([1]);
    expect(h.outbox.status().pending).toBe(3);
    // Before the retry time a drain sends nothing.
    await h.outbox.drain();
    expect(h.sent).toHaveLength(1);
    h.clock.now += RETRY_BACKOFF_MS[0] ?? 0;
    await settle(h.outbox);
    expect(h.sent.map((p) => p.seq)).toEqual([1, 1, 2, 3]);
    expect(h.outbox.status().pending).toBe(0);
  });

  test("a forced drain ignores the retry time", async () => {
    const h = harness();
    h.script.push("retry");
    h.outbox.enqueue({ event: "failed" }, { terminal: true });
    await settle(h.outbox);
    await h.outbox.drain({ force: true });
    expect(h.sent.map((p) => p.seq)).toEqual([1, 1]);
    expect(h.outbox.status().pending).toBe(0);
  });

  test("entries and the counter survive a new outbox over the same storage", async () => {
    const storage = memoryStorage();
    const first = harness(storage);
    first.script.push("retry");
    first.outbox.enqueue({ event: "items" }, { terminal: false });
    first.outbox.enqueue({ event: "turn-finished" }, { terminal: true });
    await settle(first.outbox);
    // The DO is evicted: a new instance over the same storage.
    const second = harness(storage, first.clock);
    expect(second.outbox.status().pending).toBe(2);
    expect(second.outbox.wakeAt()).toBe(
      first.clock.now + (RETRY_BACKOFF_MS[0] ?? 0)
    );
    second.outbox.enqueue({ event: "stopped" }, { terminal: true });
    second.clock.now += 60_000;
    await settle(second.outbox);
    expect(second.sent.map((p) => [p.seq, p.event])).toEqual([
      [1, "items"],
      [2, "turn-finished"],
      [3, "stopped"],
    ]);
    // A third instance (a reopen) keeps counting.
    const third = harness(storage, first.clock);
    third.outbox.enqueue({ event: "resumed" }, { terminal: true });
    await settle(third.outbox);
    expect(third.sent.map((p) => p.seq)).toEqual([4]);
  });

  test("seq never repeats, even after everything was delivered", async () => {
    const h = harness();
    const seqs: number[] = [];
    for (let n = 0; n < 5; n += 1) {
      seqs.push(h.outbox.enqueue({ event: "items", n }, { terminal: false }));
      // biome-ignore lint/performance/noAwaitInLoops: one at a time on purpose
      await settle(h.outbox);
    }
    expect(seqs).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(h.sent.map((p) => p.seq)).size).toBe(5);
  });

  test("a dropped entry (404) is deleted and the next one goes out", async () => {
    const h = harness();
    h.script.push("drop");
    h.outbox.enqueue({ event: "turn-finished" }, { terminal: true });
    h.outbox.enqueue({ event: "stopped" }, { terminal: true });
    await settle(h.outbox);
    expect(h.sent.map((p) => p.seq)).toEqual([1, 2]);
    expect(h.outbox.status().pending).toBe(0);
  });

  test("backs off 2 s, 5 s, 15 s, 60 s, then 5 min", async () => {
    const h = harness();
    const start = h.clock.now;
    h.script.push("retry", "retry", "retry", "retry", "retry", "retry");
    h.outbox.enqueue({ event: "failed" }, { terminal: true });
    await settle(h.outbox);
    const waits: number[] = [];
    let previous = start;
    for (let n = 0; n < 5; n += 1) {
      const at = h.arms.at(-1) ?? 0;
      waits.push(at - previous);
      previous = at;
      h.clock.now = at;
      // biome-ignore lint/performance/noAwaitInLoops: one retry at a time
      await settle(h.outbox);
    }
    waits.push((h.arms.at(-1) ?? 0) - previous);
    expect(waits).toEqual([2000, 5000, 15_000, 60_000, 300_000, 300_000]);
    expect(h.outbox.wakeAt()).toBe(h.arms.at(-1));
  });

  test("single-flight: concurrent enqueues send each entry once, in order", async () => {
    const storage = memoryStorage();
    const sent: number[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const outbox = createOutbox<Payload>({
      storage,
      send: async (payload) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        sent.push(payload.seq ?? 0);
        inFlight -= 1;
        return "ack";
      },
      onArm: () => undefined,
    });
    for (let n = 0; n < 10; n += 1) {
      outbox.enqueue({ event: "items", n }, { terminal: false });
    }
    const first = outbox.drain();
    expect(outbox.drain()).toBe(first);
    await first;
    await outbox.drain();
    expect(sent).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(maxInFlight).toBe(1);
  });

  test("over 500 pending, the oldest non-terminal entries go first", async () => {
    const h = harness();
    h.script.push("retry");
    h.outbox.enqueue({ event: "turn-finished" }, { terminal: true });
    await settle(h.outbox);
    for (let n = 0; n < MAX_PENDING + 5; n += 1) {
      h.outbox.enqueue({ event: "items", n }, { terminal: false });
    }
    h.outbox.enqueue({ event: "stopped" }, { terminal: true });
    const keys = [...h.storage.map.keys()].filter((key) => ENTRY_KEY.test(key));
    expect(keys).toHaveLength(MAX_PENDING);
    // The terminal head stays; items 2..8 (the oldest seven) were dropped.
    expect(keys[0]).toBe("outbox:0000000001");
    expect(keys[1]).toBe("outbox:0000000009");
    expect(keys.at(-1)).toBe("outbox:0000000507");
  });

  test("terminal entries are never dropped for space", () => {
    const h = harness();
    h.script.push("retry");
    for (let n = 0; n < MAX_PENDING + 3; n += 1) {
      h.outbox.enqueue({ event: "failed", n }, { terminal: true });
    }
    expect(h.outbox.status().pending).toBe(MAX_PENDING + 3);
  });

  test("a non-terminal entry is dropped after 10 failed attempts", async () => {
    const h = harness();
    for (let n = 0; n < MAX_ATTEMPTS; n += 1) {
      h.script.push("retry");
    }
    h.outbox.enqueue({ event: "items" }, { terminal: false });
    h.outbox.enqueue({ event: "turn-finished" }, { terminal: true });
    for (let n = 0; n < MAX_ATTEMPTS; n += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one retry at a time
      await settle(h.outbox);
      h.clock.now = Math.max(h.clock.now, h.arms.at(-1) ?? 0);
    }
    await settle(h.outbox);
    expect(h.sent.filter((p) => p.event === "items")).toHaveLength(
      MAX_ATTEMPTS
    );
    expect(h.sent.at(-1)?.event).toBe("turn-finished");
    expect(h.outbox.status().pending).toBe(0);
  });

  test("a terminal entry is dead-lettered after 20 failed sends; later entries go out", async () => {
    const h = harness();
    const start = h.clock.now;
    for (let n = 0; n < TERMINAL_MAX_ATTEMPTS; n += 1) {
      h.script.push("retry");
    }
    h.outbox.enqueue({ event: "turn-finished" }, { terminal: true });
    h.outbox.enqueue({ event: "items" }, { terminal: false });
    await settle(h.outbox);
    for (let n = 1; n < TERMINAL_MAX_ATTEMPTS - 1; n += 1) {
      h.clock.now = Math.max(h.clock.now, h.arms.at(-1) ?? 0);
      // biome-ignore lint/performance/noAwaitInLoops: one retry at a time
      await settle(h.outbox);
    }
    // One send short: still held, nothing behind it went out.
    expect(h.outbox.status().pending).toBe(2);
    expect(h.sent.every((p) => p.event === "turn-finished")).toBe(true);
    // More than an hour of retries so far.
    expect(h.clock.now - start).toBeGreaterThan(60 * 60 * 1000);
    h.clock.now = Math.max(h.clock.now, h.arms.at(-1) ?? 0);
    await settle(h.outbox);
    expect(h.sent.filter((p) => p.event === "turn-finished")).toHaveLength(
      TERMINAL_MAX_ATTEMPTS
    );
    expect(h.sent.at(-1)).toEqual({ event: "items", seq: 2 });
    expect(h.outbox.lastTerminal()).toEqual({ event: "turn-finished", seq: 1 });
    expect(h.outbox.status()).toEqual({
      pending: 0,
      lastSeq: 2,
      deadLetter: {
        seq: 1,
        attempts: TERMINAL_MAX_ATTEMPTS,
        at: h.clock.now,
      },
    });
    expect(h.outbox.wakeAt()).toBeUndefined();
  });

  test("a terminal entry is also given up on 24 hours after it was queued", async () => {
    const h = harness();
    const start = h.clock.now;
    h.script.push("retry", "retry");
    h.outbox.enqueue({ event: "failed" }, { terminal: true });
    await settle(h.outbox);
    expect(h.outbox.status().pending).toBe(1);
    h.clock.now = start + TERMINAL_TTL_MS;
    await h.outbox.drain({ force: true });
    expect(h.outbox.status()).toMatchObject({
      pending: 0,
      deadLetter: { seq: 1, attempts: 2 },
    });
    expect(h.outbox.wakeAt()).toBeUndefined();
  });

  test("lastTerminal keeps the last terminal payload with its seq", async () => {
    const h = harness();
    h.outbox.enqueue({ event: "items" }, { terminal: false });
    h.outbox.enqueue({ event: "turn-finished" }, { terminal: true });
    h.outbox.enqueue({ event: "items" }, { terminal: false });
    await settle(h.outbox);
    expect(h.outbox.lastTerminal()).toEqual({
      event: "turn-finished",
      seq: 2,
    });
    expect(h.outbox.status()).toEqual({ pending: 0, lastSeq: 3 });
  });

  test("status reports pending and the oldest entry's time", async () => {
    const h = harness();
    h.script.push("retry");
    const queuedAt = h.clock.now;
    h.outbox.enqueue({ event: "items" }, { terminal: false });
    h.clock.now += 500;
    h.outbox.enqueue({ event: "failed" }, { terminal: true });
    await settle(h.outbox);
    expect(h.outbox.status()).toEqual({
      pending: 2,
      lastSeq: 2,
      oldestAt: queuedAt,
    });
  });
});
