/**
 * Durable callback outbox for a run session (one per `TaskRunner` Durable
 * Object). Every `kind: "run"` callback is numbered (`seq`, from 1, never
 * reset for the life of the session) and stored before it is sent, so a
 * Convex outage, a deploy or a DO eviction delays an event instead of
 * losing it. Events go out strictly in `seq` order: nothing after an entry
 * waiting for a retry is sent before it is acknowledged or dropped. Convex
 * dedupes by `seq`, so a retried delivery is applied once.
 *
 * Bounds: at most `MAX_PENDING` entries (the oldest non-terminal ones are
 * dropped first; terminal events never for space), a non-terminal entry is
 * dropped after `MAX_ATTEMPTS` failed sends, a terminal one is dead-lettered
 * after `TERMINAL_MAX_ATTEMPTS` failed sends (over an hour of backoff) or
 * `TERMINAL_TTL_MS` after it was queued, whichever comes first, so one event
 * the backend always rejects cannot hold everything behind it. A
 * dead-lettered terminal is logged, stays readable as `lastTerminal` and is
 * named in `status().deadLetter`. Dropping leaves a gap in `seq` (Convex
 * accepts gaps); reordering never happens.
 */
import { logWarning } from "./redact.ts";

/** What one delivery attempt came to (see `sendRunCallback`). */
export type SendOutcome = "ack" | "drop" | "retry";

/** The slice of the DO's synchronous KV the outbox uses (`ctx.storage.kv`). */
export interface OutboxStorage {
  delete: (key: string) => boolean;
  get: <T = unknown>(key: string) => T | undefined;
  list: <T = unknown>(options: { prefix: string }) => Iterable<[string, T]>;
  put: <T>(key: string, value: T) => void;
}

export interface OutboxEntry<P> {
  attempts: number;
  firstAt: number;
  payload: P;
  seq: number;
  terminal: boolean;
  turn?: number;
}

/** The last terminal entry given up on (see `TERMINAL_MAX_ATTEMPTS`). */
export interface DeadLetter {
  /** When it was given up on. */
  at: number;
  attempts: number;
  seq: number;
}

export interface OutboxStatus {
  /** The last terminal entry given up on, if any. */
  deadLetter?: DeadLetter;
  /** The last `seq` handed out (0 = none yet). */
  lastSeq: number;
  /** `firstAt` of the oldest pending entry. */
  oldestAt?: number;
  pending: number;
}

export interface Outbox<P> {
  /**
   * Sends pending entries in order until one must wait. Single-flight: a
   * call while one runs gets the same promise. Never rejects. Without
   * `force` it does nothing before the stored retry time.
   */
  drain: (options?: { force?: boolean }) => Promise<void>;
  /** Numbers, stores and starts sending one payload; returns its `seq`. */
  enqueue: (
    payload: P,
    options: { terminal: boolean; turn?: number }
  ) => number;
  /** The last terminal payload queued (kept after delivery, with its `seq`). */
  lastTerminal: () => P | undefined;
  status: () => OutboxStatus;
  /** When the outbox wants the alarm (undefined = nothing pending). */
  wakeAt: () => number | undefined;
}

export interface OutboxOptions<P> {
  now?: () => number;
  /** Asks for the alarm at `at` (or earlier) to retry. */
  onArm: (at: number) => Promise<void> | void;
  send: (payload: P) => Promise<SendOutcome>;
  storage: OutboxStorage;
}

export const OUTBOX_PREFIX = "outbox:";
const NEXT_KEY = "outbox:next";
const RETRY_KEY = "outbox:retry";
const LAST_TERMINAL_KEY = "outbox:lastTerminal";
const DEAD_LETTER_KEY = "outbox:deadLetter";
const ENTRY_KEY = /^outbox:\d{10}$/u;
const SEQ_DIGITS = 10;

export const MAX_PENDING = 500;
export const MAX_ATTEMPTS = 10;
/**
 * Failed sends after which a terminal entry is dead-lettered: with
 * `RETRY_BACKOFF_MS` that is over an hour of retries.
 */
export const TERMINAL_MAX_ATTEMPTS = 20;
export const TERMINAL_TTL_MS = 24 * 60 * 60 * 1000;
/** Wait after the 1st, 2nd, ... failed send; the last one repeats. */
export const RETRY_BACKOFF_MS = [2000, 5000, 15_000, 60_000, 5 * 60_000];

export const backoffMs = (attempts: number): number => {
  const index = Math.min(Math.max(attempts, 1), RETRY_BACKOFF_MS.length) - 1;
  return RETRY_BACKOFF_MS[index] ?? 5 * 60_000;
};

export const outboxKey = (seq: number): string =>
  `${OUTBOX_PREFIX}${String(seq).padStart(SEQ_DIGITS, "0")}`;

interface RetryState {
  nextAt: number;
  seq: number;
}

export const createOutbox = <P extends object>({
  storage,
  send,
  now = Date.now,
  onArm,
}: OutboxOptions<P>): Outbox<P> => {
  let running: Promise<void> | undefined;

  const entries = (): [string, OutboxEntry<P>][] => {
    const found: [string, OutboxEntry<P>][] = [];
    for (const [key, entry] of storage.list<OutboxEntry<P>>({
      prefix: OUTBOX_PREFIX,
    })) {
      if (ENTRY_KEY.test(key)) {
        found.push([key, entry]);
      }
    }
    return found;
  };

  const first = (): [string, OutboxEntry<P>] | undefined => {
    for (const [key, entry] of storage.list<OutboxEntry<P>>({
      prefix: OUTBOX_PREFIX,
    })) {
      if (ENTRY_KEY.test(key)) {
        return [key, entry];
      }
    }
  };

  /** Over the cap: the oldest non-terminal entries go first. */
  const trim = (): void => {
    const pending = entries();
    let over = pending.length - MAX_PENDING;
    for (const [key, entry] of pending) {
      if (over <= 0) {
        return;
      }
      if (!entry.terminal) {
        storage.delete(key);
        over -= 1;
      }
    }
  };

  const sendSafely = async (payload: P): Promise<SendOutcome> => {
    try {
      return await send(payload);
    } catch {
      return "retry";
    }
  };

  /** A failed send: count it, drop the entry when it is spent, else wait. */
  const failed = async (
    key: string,
    entry: OutboxEntry<P>
  ): Promise<"continue" | "wait"> => {
    const attempts = entry.attempts + 1;
    const at = now();
    if (!entry.terminal && attempts >= MAX_ATTEMPTS) {
      storage.delete(key);
      return "continue";
    }
    if (
      entry.terminal &&
      (attempts >= TERMINAL_MAX_ATTEMPTS ||
        at - entry.firstAt >= TERMINAL_TTL_MS)
    ) {
      logWarning(
        `run callback seq ${entry.seq} (terminal) dead-lettered after ${attempts} failed deliveries over ${Math.round((at - entry.firstAt) / 60_000)} min`
      );
      storage.put<DeadLetter>(DEAD_LETTER_KEY, {
        seq: entry.seq,
        attempts,
        at,
      });
      storage.delete(key);
      return "continue";
    }
    // Dropped for space while it was being sent: nothing to keep.
    if (storage.get(key) === undefined) {
      return "continue";
    }
    storage.put(key, { ...entry, attempts });
    const nextAt = at + backoffMs(attempts);
    storage.put<RetryState>(RETRY_KEY, { nextAt, seq: entry.seq });
    try {
      await onArm(nextAt);
    } catch (error) {
      logWarning("outbox alarm failed:", String(error));
    }
    return "wait";
  };

  /** Sends the head entry, then the next one, until empty or waiting. */
  const sendFrom = async (): Promise<void> => {
    const head = first();
    if (!head) {
      storage.delete(RETRY_KEY);
      return;
    }
    const [key, entry] = head;
    const outcome = await sendSafely(entry.payload);
    if (outcome === "retry") {
      if ((await failed(key, entry)) === "wait") {
        return;
      }
      return sendFrom();
    }
    storage.delete(key);
    storage.delete(RETRY_KEY);
    return sendFrom();
  };

  const loop = (force: boolean): Promise<void> => {
    const retry = storage.get<RetryState>(RETRY_KEY);
    if (retry && !force && now() < retry.nextAt && first()) {
      return Promise.resolve();
    }
    return sendFrom();
  };

  const wakeAt = (): number | undefined => {
    if (!first()) {
      return;
    }
    // Pending without a stored retry time: the DO went away mid-send.
    return storage.get<RetryState>(RETRY_KEY)?.nextAt ?? now() + backoffMs(1);
  };

  /** One drain: false when it broke off on an error (no immediate rerun). */
  const runLoop = async (force: boolean): Promise<boolean> => {
    try {
      await loop(force);
      return true;
    } catch (error) {
      logWarning("outbox drain failed:", String(error));
      return false;
    }
  };

  const drain = (options?: { force?: boolean }): Promise<void> => {
    if (running) {
      return running;
    }
    const finish = (finished: boolean): void => {
      if (running === work) {
        running = undefined;
      }
      // An entry queued while this drain was finishing: send it too.
      if (finished && !storage.get(RETRY_KEY) && first()) {
        drain().catch(() => undefined);
      }
    };
    const work = runLoop(options?.force === true).then(finish);
    running = work;
    return work;
  };

  const enqueue = (
    payload: P,
    options: { terminal: boolean; turn?: number }
  ): number => {
    const seq = storage.get<number>(NEXT_KEY) ?? 1;
    storage.put(NEXT_KEY, seq + 1);
    const numbered = { ...payload, seq };
    const entry: OutboxEntry<P> = {
      seq,
      payload: numbered,
      terminal: options.terminal,
      attempts: 0,
      firstAt: now(),
      ...(options.turn === undefined ? {} : { turn: options.turn }),
    };
    storage.put(outboxKey(seq), entry);
    if (options.terminal) {
      storage.put(LAST_TERMINAL_KEY, numbered);
    }
    trim();
    drain().catch(() => undefined);
    return seq;
  };

  return {
    enqueue,
    drain,
    wakeAt,
    lastTerminal: () => storage.get<P>(LAST_TERMINAL_KEY),
    status: () => {
      const pending = entries();
      const oldestAt = pending[0]?.[1].firstAt;
      const deadLetter = storage.get<DeadLetter>(DEAD_LETTER_KEY);
      return {
        pending: pending.length,
        lastSeq: (storage.get<number>(NEXT_KEY) ?? 1) - 1,
        ...(oldestAt === undefined ? {} : { oldestAt }),
        ...(deadLetter ? { deadLetter } : {}),
      };
    },
  };
};
