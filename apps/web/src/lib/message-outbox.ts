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
//
// The queue is also kept on disk (localStorage, one key per chat or task)
// until the backend has each message: closing or reloading the app
// mid-queue loses nothing, the next launch sends what's left
// (`restoreSavedOutboxes`), and the `clientId` keeps a message that did get
// through before the close from being stored twice.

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

/** The part of `localStorage` the saved queues use. */
export type OutboxStorage = Pick<
  Storage,
  "getItem" | "key" | "length" | "removeItem" | "setItem"
>;

const SAVED_PREFIX = "handoff:outbox:";

/** Where a queue is saved: `chat` (chats.sendMany) or `thread` (threads.sendMessages). */
export type OutboxKind = "chat" | "thread";

export const savedOutboxKey = (kind: OutboxKind, target: string): string =>
  `${SAVED_PREFIX}${kind}:${target}`;

/** The messages saved under one key, in order (junk reads as none). */
const readSaved = <Message extends OutboxMessage>(
  storage: OutboxStorage,
  key: string
): Message[] => {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is Message =>
            typeof item === "object" &&
            item !== null &&
            typeof (item as { clientId?: unknown }).clientId === "string"
        )
      : [];
  } catch {
    return [];
  }
};

const writeSaved = (
  storage: OutboxStorage,
  key: string,
  messages: readonly OutboxMessage[]
) => {
  try {
    if (messages.length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(messages));
    }
  } catch {
    // Full or unavailable storage: the queue still works in memory.
  }
};

/** A queue's copy on disk: added on push, dropped once settled. */
export interface SavedQueue<Message extends OutboxMessage> {
  add: (message: Message) => void;
  remove: (clientIds: readonly string[]) => void;
}

export const savedQueue = <Message extends OutboxMessage>(
  storage: OutboxStorage,
  key: string
): SavedQueue<Message> => ({
  add: (message) => {
    const saved = readSaved<Message>(storage, key);
    if (!saved.some((item) => item.clientId === message.clientId)) {
      writeSaved(storage, key, [...saved, message]);
    }
  },
  remove: (clientIds) => {
    writeSaved(
      storage,
      key,
      readSaved<Message>(storage, key).filter(
        (item) => !clientIds.includes(item.clientId)
      )
    );
  },
});

/** Every saved queue: its kind, target and messages. */
export const savedOutboxes = (
  storage: OutboxStorage
): { kind: OutboxKind; messages: OutboxMessage[]; target: string }[] => {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(SAVED_PREFIX)) {
      keys.push(key);
    }
  }
  return keys.flatMap((key) => {
    const [kind, ...rest] = key.slice(SAVED_PREFIX.length).split(":");
    const target = rest.join(":");
    if (!(kind === "chat" || kind === "thread") || target === "") {
      return [];
    }
    const messages = readSaved(storage, key);
    return messages.length > 0 ? [{ kind, messages, target }] : [];
  });
};

/** The browser's localStorage, when there is one. */
export const browserStorage = (): OutboxStorage | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    // Reading `localStorage` can throw (storage blocked): keep the queue in memory.
  }
};

/** The backend said no to the message itself: sending it again won't help. */
const isRefusal = (error: unknown): boolean => error instanceof ConvexError;

export const createMessageOutbox = <Message extends OutboxMessage, Value>({
  maxAttempts = MAX_ATTEMPTS,
  saved,
  send,
  sleep = defaultSleep,
}: {
  maxAttempts?: number;
  /** Keeps the queue on disk until each message is settled. */
  saved?: SavedQueue<Message>;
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
    saved?.remove(done.map((entry) => entry.message.clientId));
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
        saved?.add(message);
        pump().catch(() => undefined);
      }),
  };
};

/**
 * Sends what a closed or reloaded app left in its saved queues, in order,
 * one queue per chat or task. `send` stores one queue's messages (the
 * backend skips any `clientId` it already has). Resolves once each saved
 * message is stored, refused, or put back for the next launch.
 */
export const restoreSavedOutboxes = async (
  storage: OutboxStorage,
  send: (
    kind: OutboxKind,
    target: string,
    messages: OutboxMessage[]
  ) => Promise<unknown>,
  options: { maxAttempts?: number; sleep?: (ms: number) => Promise<void> } = {}
): Promise<void> => {
  await Promise.all(
    savedOutboxes(storage).map(async ({ kind, messages, target }) => {
      const saved = savedQueue(storage, savedOutboxKey(kind, target));
      const outbox = createMessageOutbox<OutboxMessage, null>({
        ...options,
        saved,
        send: async (batch) => {
          await send(kind, target, batch);
          return batch.map(() => null);
        },
      });
      const results = await Promise.all(
        messages.map((message) => outbox.push(message))
      );
      // Still no connection after the retries: keep them for the next
      // launch (nobody is there to hand them back to). A refused message is
      // dropped: sending it again won't help.
      for (const [index, result] of results.entries()) {
        const message = messages[index];
        if (message && !result.ok && !isRefusal(result.error)) {
          saved.add(message);
        }
      }
    })
  );
};
