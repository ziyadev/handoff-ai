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
// The queue is also kept on disk (localStorage) until the backend has each
// message: closing or reloading the app mid-queue loses nothing, the next
// launch sends what's left (`restoreSavedOutboxes`), and the `clientId`
// keeps a message that did get through before the close from being stored
// twice.
//
// Several windows share that disk, so each window writes only its own keys
// (`handoff:outbox:<kind>:<id>:<windowId>`), saved the moment a message is
// typed, and holds its own Web Lock (`navigator.locks`) for as long as it is
// open. A key whose window lock is free belongs to a closed or reloaded
// window: the launch-time sender adopts it (taking that lock while it does,
// so no two windows adopt the same one) and sends what's in it. Sending to
// one chat or task takes turns across windows (another lock, per chat or
// task), so messages go out in the order typed. Without Web Locks (old
// webviews) the launch-time sender adopts every other window's keys: the
// `clientId` still keeps each message stored once.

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
const WINDOW_LOCK_PREFIX = "handoff:outbox-window:";
const SEND_LOCK_PREFIX = "handoff:outbox-send:";

/** Where a queue is saved: `chat` (chats.sendMany) or `thread` (threads.sendMessages). */
export type OutboxKind = "chat" | "thread";

/** One window's saved queue for one chat or task. */
export const savedOutboxKey = (
  kind: OutboxKind,
  target: string,
  windowId: string
): string => `${SAVED_PREFIX}${kind}:${target}:${windowId}`;

/** Held by an open window for as long as it is open. */
const windowLockName = (windowId: string): string =>
  `${WINDOW_LOCK_PREFIX}${windowId}`;

/** Held by whichever window is sending to the chat or task right now. */
export const sendLockName = (kind: OutboxKind, target: string): string =>
  `${SEND_LOCK_PREFIX}${kind}:${target}`;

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

export interface SavedOutbox {
  key: string;
  kind: OutboxKind;
  messages: OutboxMessage[];
  target: string;
  /** The window that saved it (none: saved before keys were per window). */
  windowId: string | undefined;
}

/** Every saved queue: its kind, target, window and messages. */
export const savedOutboxes = (storage: OutboxStorage): SavedOutbox[] => {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(SAVED_PREFIX)) {
      keys.push(key);
    }
  }
  return keys.flatMap((key) => {
    const [kind, target, windowId, ...extra] = key
      .slice(SAVED_PREFIX.length)
      .split(":");
    const isValid =
      (kind === "chat" || kind === "thread") &&
      Boolean(target) &&
      extra.length === 0;
    if (!(isValid && target)) {
      return [];
    }
    const messages = readSaved(storage, key);
    return messages.length > 0
      ? [{ key, kind: kind as OutboxKind, messages, target, windowId }]
      : [];
  });
};

/** The part of `navigator.locks` (Web Locks) the saved queues use. */
export interface OutboxLocks {
  request: <Result>(
    name: string,
    options: { ifAvailable?: boolean },
    run: (lock: unknown) => Promise<Result>
  ) => Promise<Result>;
}

/** Runs `run` holding a lock. */
export type HeldLock = (run: () => Promise<void>) => Promise<void>;

/** The browser's Web Locks, when there are any. */
export const browserLocks = (): OutboxLocks | undefined => {
  try {
    return typeof navigator === "undefined" ? undefined : navigator.locks;
  } catch {
    // No Web Locks: the queues work unguarded.
  }
};

/** Waits for the named lock, then runs `run` holding it (none without Web Locks). */
export const namedLock = (
  name: string,
  locks: OutboxLocks | undefined = browserLocks()
): HeldLock | undefined => locks && ((run) => locks.request(name, {}, run));

/** This window: its id, and its lock, held until the window goes. */
export interface OutboxWindow {
  id: string;
  /** Holds its lock already (always, without Web Locks). */
  isOwned: () => boolean;
  /** Resolves once the window holds its lock (at once without Web Locks). */
  owned: Promise<void>;
}

/** Takes a new window id and holds its lock for as long as the page lives. */
export const claimWindow = (
  locks: OutboxLocks | undefined,
  id: string = crypto.randomUUID()
): OutboxWindow => {
  if (!locks) {
    return { id, isOwned: () => true, owned: Promise.resolve() };
  }
  let isOwned = false;
  const owned = new Promise<void>((resolve) => {
    const own = () => {
      isOwned = true;
      resolve();
    };
    locks
      .request(windowLockName(id), {}, () => {
        own();
        // Never released: the browser drops it when the window goes.
        return new Promise<never>(() => undefined);
      })
      .catch(own);
  });
  return { id, isOwned: () => isOwned, owned };
};

let current: OutboxWindow | undefined;

/** This page's window (claimed on first use). */
export const thisWindow = (): OutboxWindow => {
  current ??= claimWindow(browserLocks());
  return current;
};

/**
 * One window's saved queue. Until the window holds its lock, writes wait
 * (in order) so a window launching meanwhile can't take the key for an
 * orphan; that is a moment at page load.
 */
export const windowQueue = <Message extends OutboxMessage>(
  storage: OutboxStorage,
  key: string,
  window: OutboxWindow
): SavedQueue<Message> => {
  const queue = savedQueue<Message>(storage, key);
  let pending = window.owned;
  /** Writes waiting for the lock; later ones wait behind them, in order. */
  let waiting = 0;
  const run = (write: () => void) => {
    if (window.isOwned() && waiting === 0) {
      write();
      return;
    }
    waiting += 1;
    pending = pending.then(() => {
      waiting -= 1;
      write();
    });
  };
  return {
    add: (message) => run(() => queue.add(message)),
    remove: (clientIds) => run(() => queue.remove(clientIds)),
  };
};

/** Where an outbox for one chat or task keeps its queue, and whose turn it is to send. */
export const outboxPersistence = <Message extends OutboxMessage>(
  kind: OutboxKind,
  target: string,
  {
    locks = browserLocks(),
    storage = browserStorage(),
    window = thisWindow(),
  }: {
    locks?: OutboxLocks;
    storage?: OutboxStorage;
    window?: OutboxWindow;
  } = {}
): { lock?: HeldLock; saved?: SavedQueue<Message> } => ({
  lock: namedLock(sendLockName(kind, target), locks),
  saved:
    storage &&
    windowQueue<Message>(
      storage,
      savedOutboxKey(kind, target, window.id),
      window
    ),
});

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
  lock,
  maxAttempts = MAX_ATTEMPTS,
  saved,
  send,
  sleep = defaultSleep,
}: {
  /**
   * Held while sending (`outboxPersistence`): one window at a time sends
   * to a chat or task, so messages go out in the order typed.
   */
  lock?: HeldLock;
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

  const drain = async () => {
    while (queue.length > 0) {
      // biome-ignore lint/performance/noAwaitInLoops: in order, one call at a time.
      await sendFront();
    }
  };

  const drainInTurn = async () => {
    if (!lock) {
      await drain();
      return;
    }
    let granted = false;
    try {
      await lock(() => {
        granted = true;
        return drain();
      });
    } catch {
      // The lock itself failed (never granted): send anyway rather than
      // keep the messages forever.
      if (!granted) {
        await drain();
      }
    }
  };

  const pump = async () => {
    if (pumping) {
      return;
    }
    pumping = true;
    try {
      await drainInTurn();
    } finally {
      pumping = false;
    }
    // Pushed after the last send, before the turn ended: send it too.
    if (queue.length > 0) {
      await pump();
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
 * Sends what closed or reloaded windows left in their saved queues: every
 * key but this window's whose window lock is free, holding that lock while
 * it does. One chat or task's queues go one after the other, in turn with
 * the live windows sending to it; `send` stores one queue's messages (the
 * backend skips any `clientId` it already has). Resolves once each adopted
 * message is stored, refused, or put back for the next launch.
 */
export const restoreSavedOutboxes = async (
  storage: OutboxStorage,
  send: (
    kind: OutboxKind,
    target: string,
    messages: OutboxMessage[]
  ) => Promise<unknown>,
  {
    locks = browserLocks(),
    window = thisWindow(),
    ...options
  }: {
    /** Web Locks: a key whose window is open is left to it. */
    locks?: OutboxLocks;
    maxAttempts?: number;
    sleep?: (ms: number) => Promise<void>;
    /** This window (its own keys are its composer's). */
    window?: OutboxWindow;
  } = {}
): Promise<void> => {
  await window.owned;

  const replay = async ({ key, kind, target }: SavedOutbox) => {
    // Read as the key's owner: what's there now, not at launch.
    const messages = readSaved(storage, key);
    if (messages.length === 0) {
      return;
    }
    const saved = savedQueue(storage, key);
    const outbox = createMessageOutbox<OutboxMessage, null>({
      ...options,
      lock: namedLock(sendLockName(kind, target), locks),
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
  };

  /** Replays a key if its window is gone (and nobody else adopted it). */
  const adopt = async (outbox: SavedOutbox) => {
    if (!locks) {
      await replay(outbox);
      return;
    }
    await locks.request(
      outbox.windowId ? windowLockName(outbox.windowId) : outbox.key,
      { ifAvailable: true },
      async (lock) => {
        if (lock !== null) {
          await replay(outbox);
        }
      }
    );
  };

  const byTarget = new Map<string, SavedOutbox[]>();
  for (const outbox of savedOutboxes(storage)) {
    if (outbox.windowId === window.id) {
      continue;
    }
    const target = sendLockName(outbox.kind, outbox.target);
    byTarget.set(target, [...(byTarget.get(target) ?? []), outbox]);
  }
  await Promise.all(
    [...byTarget.values()].map(async (outboxes) => {
      for (const outbox of outboxes) {
        // biome-ignore lint/performance/noAwaitInLoops: one queue after the other.
        await adopt(outbox);
      }
    })
  );
};
