/** One live Durable Object instance with its storage, alarms and container. */
import type { HostContainer } from "./host-container.ts";
import type { DurableObjectClass } from "./namespace.ts";
import type { LocalStorage } from "./storage.ts";

/** setTimeout's ceiling; longer alarms re-arm when it fires. */
const MAX_TIMER_MS = 2_147_483_647;
const MAX_ALARM_RETRIES = 6;
const RETRY_BASE_MS = 2000;

export interface AlarmCapable {
  alarm?: (info?: AlarmInvocationInfo) => unknown;
}

export class LocalObject<T extends AlarmCapable> {
  readonly instance: T;
  readonly storage: LocalStorage;
  readonly container: HostContainer | undefined;
  readonly #label: string;
  readonly #log: (message: string) => void;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: boolean;

  constructor(
    cls: DurableObjectClass<T>,
    env: unknown,
    label: string,
    storage: LocalStorage,
    container: HostContainer | undefined,
    log: (message: string) => void
  ) {
    this.#label = label;
    this.#running = false;
    this.#log = log;
    this.storage = storage;
    this.container = container;
    const pending = new Set<Promise<unknown>>();
    const ctx = {
      id: { name: label, toString: () => label, equals: () => false },
      storage,
      container,
      waitUntil: (promise: Promise<unknown>) => {
        const tracked = Promise.resolve(promise).catch((error: unknown) => {
          log(`[${label}] waitUntil failed: ${String(error)}`);
        });
        pending.add(tracked);
        tracked.finally(() => pending.delete(tracked));
      },
      blockConcurrencyWhile: async <R>(fn: () => Promise<R>) => await fn(),
      abort: (reason?: string) => {
        log(`[${label}] abort: ${reason ?? ""}`);
      },
      getWebSockets: () => [],
    } as unknown as DurableObjectState;
    this.instance = new cls(ctx, env as never);
    storage.attachAlarmHost({ onAlarmChanged: (time) => this.schedule(time) });
    this.schedule(storage.alarmTime());
  }

  schedule(time: number | null, retryCount = 0): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (time === null) {
      return;
    }
    const delay = Math.max(0, time - Date.now());
    this.#timer = setTimeout(
      () => {
        if (delay > MAX_TIMER_MS) {
          this.schedule(time, retryCount);
          return;
        }
        this.#fire(retryCount).catch(() => undefined);
      },
      Math.min(delay, MAX_TIMER_MS)
    );
  }

  async #fire(retryCount: number): Promise<void> {
    if (this.#running) {
      this.schedule(Date.now() + RETRY_BASE_MS, retryCount);
      return;
    }
    const handler = this.instance.alarm;
    this.storage.takeAlarm();
    if (!handler) {
      return;
    }
    this.#running = true;
    try {
      await handler.call(this.instance, {
        isRetry: retryCount > 0,
        retryCount,
        scheduledTime: Date.now(),
      });
    } catch (error) {
      this.#log(`[${this.#label}] alarm failed: ${String(error)}`);
      if (retryCount < MAX_ALARM_RETRIES && this.storage.alarmTime() === null) {
        this.storage.setAlarm(Date.now() + RETRY_BASE_MS * 2 ** retryCount);
        this.schedule(this.storage.alarmTime(), retryCount + 1);
      }
    } finally {
      this.#running = false;
    }
  }

  shutdown(): void {
    clearTimeout(this.#timer);
    this.container?.stopProcesses();
    this.storage.close();
  }
}
