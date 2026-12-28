/**
 * One folder routine's queue of events waiting to start a run
 * (routine-watch.ts): at most `maxPerMinute` runs start in any 60 seconds,
 * the rest wait their turn in order; the same event (its key) is queued
 * once; a failed send (the backend restarting) goes back to the front and
 * is retried after a pause. Pure timing logic, unit-tested with a fake
 * clock (event-queue.test.ts).
 */

const WINDOW_MS = 60_000;
/** Events waiting per routine; past this the oldest are dropped (and logged). */
export const MAX_QUEUED = 1000;
/** After a failed send, wait this long before the next try. */
export const RETRY_MS = 5000;
/** Keys remembered as sent, so a re-seen event isn't queued again. */
const MAX_SENT_KEYS = 5000;

export interface QueuedEvent {
  eventKey: string;
}

export interface EventQueueOptions<T extends QueuedEvent> {
  log?: (message: string) => void;
  maxPerMinute: number;
  now?: () => number;
  /** Starts the run; throws when it couldn't be sent (retried). */
  send: (event: T) => Promise<void>;
}

export class EventQueue<T extends QueuedEvent> {
  readonly #opts: EventQueueOptions<T>;
  readonly #now: () => number;
  readonly #queue: T[] = [];
  readonly #queuedKeys = new Set<string>();
  readonly #sentKeys = new Set<string>();
  readonly #sentAt: number[] = [];
  #pausedUntil = 0;
  #pumping = false;
  #maxPerMinute: number;

  constructor(opts: EventQueueOptions<T>) {
    this.#opts = opts;
    this.#now = opts.now ?? Date.now;
    this.#maxPerMinute = Math.max(1, opts.maxPerMinute);
  }

  get size(): number {
    return this.#queue.length;
  }

  setMaxPerMinute(value: number): void {
    this.#maxPerMinute = Math.max(1, value);
  }

  /** Queues an event unless it's queued or was sent already. */
  push(event: T): boolean {
    if (
      this.#queuedKeys.has(event.eventKey) ||
      this.#sentKeys.has(event.eventKey)
    ) {
      return false;
    }
    this.#queue.push(event);
    this.#queuedKeys.add(event.eventKey);
    while (this.#queue.length > MAX_QUEUED) {
      const dropped = this.#queue.shift();
      if (dropped) {
        this.#queuedKeys.delete(dropped.eventKey);
        this.#opts.log?.(`queue full: dropped ${dropped.eventKey}`);
      }
    }
    return true;
  }

  /** Runs this many more may start now. */
  room(): number {
    const now = this.#now();
    while (
      this.#sentAt.length > 0 &&
      (this.#sentAt[0] ?? 0) <= now - WINDOW_MS
    ) {
      this.#sentAt.shift();
    }
    if (now < this.#pausedUntil) {
      return 0;
    }
    return Math.max(0, this.#maxPerMinute - this.#sentAt.length);
  }

  /** Sends what the rate allows, oldest first; returns how many were sent. */
  async pump(): Promise<number> {
    // biome-ignore lint/suspicious/noUnnecessaryConditions: set while an earlier pump() awaits a send.
    if (this.#pumping) {
      return 0;
    }
    this.#pumping = true;
    let sent = 0;
    try {
      while (this.#queue.length > 0 && this.room() > 0) {
        const event = this.#queue[0] as T;
        try {
          // biome-ignore lint/performance/noAwaitInLoops: in order, one at a time.
          await this.#opts.send(event);
        } catch (error) {
          this.#pausedUntil = this.#now() + RETRY_MS;
          this.#opts.log?.(
            `sending ${event.eventKey} failed: ${String(error)}`
          );
          break;
        }
        this.#queue.shift();
        this.#queuedKeys.delete(event.eventKey);
        this.#rememberSent(event.eventKey);
        this.#sentAt.push(this.#now());
        sent += 1;
      }
    } finally {
      this.#pumping = false;
    }
    return sent;
  }

  #rememberSent(key: string): void {
    this.#sentKeys.add(key);
    if (this.#sentKeys.size > MAX_SENT_KEYS) {
      const oldest = this.#sentKeys.values().next().value;
      if (oldest !== undefined) {
        this.#sentKeys.delete(oldest);
      }
    }
  }
}
