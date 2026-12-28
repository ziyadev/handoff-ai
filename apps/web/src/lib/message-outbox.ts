import { ConvexError } from "convex/values";

// A person's messages on their way to the backend, in the order they were
// typed. One call goes out at a time; what is typed while it's on its way
// goes in the next call, together, so a busy computer (each call slow)
// still takes a burst of messages in a few calls instead of one per
// message queued behind the others. Every message carries its own
// `clientId`: a call retried after a dropped connection can't store a
// message twice (the backend skips an id it already has). A refused message
// (the backend's own error) fails alone; anything else is retried, and only
// after the retries is the message given back to the person.

/** What the backend gets: the message plus its `clientId`. */
export interface OutboxMessage {
  clientId: string;
}

export type OutboxResult<Value> =
  | { ok: true; value: Value }
  | { error: unknown; ok: false };

interface Entry<Message, Value> {
  message: Message;
  settle: (result: OutboxResult<Value>) => void;
}

/** Most messages one call carries. */
const MAX_BATCH = 20;
/** Tries per call before its messages go back to the person. */
const MAX_ATTEMPTS = 8;
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 10_000;

/** Messages pushed and not settled yet, across every outbox (pending-sends.ts). */
let queued = 0;
/** Of those, the ones in a call right now (Convex counts them already). */
let inCall = 0;

/** Messages typed that aren't in a call to the backend (not in Convex's own count). */
export const queuedMessageCount = (): number => queued - inCall;

/** A new id for one message (the backend stores it once per id). */
export const newClientId = (): string => crypto.randomUUID();

const retryDelay = (attempt: number): number =>
  Math.min(FIRST_RETRY_MS * 2 ** (attempt - 1), MAX_RETRY_MS);

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** The backend said no to the message itself: sending it again won't help. */
const isRefusal = (error: unknown): boolean => error instanceof ConvexError;

export const createMessageOutbox = <Message extends OutboxMessage, Value>({
  maxAttempts = MAX_ATTEMPTS,
  send,
  sleep = defaultSleep,
}: {
  maxAttempts?: number;
  /** Stores the messages in order; one value per message. */
  send: (messages: Message[]) => Promise<Value[]>;
  sleep?: (ms: number) => Promise<void>;
}) => {
  const queue: Entry<Message, Value>[] = [];
  let pumping = false;
  /** After a refused call, its messages go one by one to find the refused one. */
  let alone = 0;

  const finish = (
    count: number,
    result: (index: number) => OutboxResult<Value>
  ) => {
    const done = queue.splice(0, count);
    queued -= done.length;
    for (const [index, entry] of done.entries()) {
      entry.settle(result(index));
    }
  };

  /** One call; meanwhile its messages are in Convex's own count, not ours. */
  const call = async (messages: Message[]): Promise<Value[]> => {
    inCall += messages.length;
    try {
      return await send(messages);
    } finally {
      inCall -= messages.length;
    }
  };

  /** Sends the front of the queue until it's stored, refused or out of tries. */
  const sendFront = async () => {
    const count = alone > 0 ? 1 : Math.min(queue.length, MAX_BATCH);
    const messages = queue.slice(0, count).map((entry) => entry.message);
    for (let attempt = 1; ; attempt += 1) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: retries, one at a time.
        const values = await call(messages);
        alone = Math.max(0, alone - 1);
        finish(count, (index) => ({ ok: true, value: values[index] as Value }));
        return;
      } catch (error) {
        if (isRefusal(error) && count > 1) {
          alone = count;
          return;
        }
        if (isRefusal(error) || attempt >= maxAttempts) {
          alone = Math.max(0, alone - 1);
          finish(count, () => ({ ok: false, error }));
          return;
        }
        await sleep(retryDelay(attempt));
      }
    }
  };

  const pump = async () => {
    if (pumping) {
      return;
    }
    pumping = true;
    try {
      while (queue.length > 0) {
        // biome-ignore lint/performance/noAwaitInLoops: in order, one call at a time.
        await sendFront();
      }
    } finally {
      pumping = false;
    }
  };

  return {
    /** Resolves once the message is stored (ok) or given back (not ok). */
    push: (message: Message): Promise<OutboxResult<Value>> =>
      new Promise((settle) => {
        queue.push({ message, settle });
        queued += 1;
        pump().catch(() => undefined);
      }),
  };
};
