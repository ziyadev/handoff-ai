// Autosave for in-place editing (the agent peek and profiles): no Save
// button, no form. A field saves on blur / Enter, or a short pause after
// typing; saves to one agent run one at a time, in order; a save that lost a
// race (`conflict`: someone saved first) is retried once on the newer copy,
// so only the one field this person changed is re-applied. Framework-free so
// it is testable without a DOM; the React side is components/team/peek/use-save.ts.

export type SaveStatus = "idle" | "saving" | "saved" | "error";

/** Quiet time after the last keystroke before a field saves on its own. */
export const AUTOSAVE_DELAY_MS = 700;

/** How long "Saved" stays before the indicator goes quiet again. */
export const SAVED_VISIBLE_MS = 1600;

/** Lets a newer server copy arrive (Convex pushes it) before a retry. */
export const CONFLICT_RETRY_MS = 350;

interface Timers {
  clear: (handle: unknown) => void;
  set: (run: () => void, ms: number) => unknown;
}

const realTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Runs tasks one after another; a failed task never blocks the next. */
export const createSerialQueue = () => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
};

export interface RetryOptions<T> {
  /** One save, reading the latest revision each time it is called. */
  attempt: () => Promise<T>;
  isConflict: (error: unknown) => boolean;
  /** Retries after a conflict (default 1). */
  retries?: number;
  /** Waits for the newer copy before the retry. */
  wait?: () => Promise<void>;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * `attempt()`, and on a conflict, once more after `wait()`. Anything else,
 * or a conflict on the last try, throws.
 */
export const saveWithConflictRetry = async <T>({
  attempt,
  isConflict,
  retries = 1,
  wait = () => sleep(CONFLICT_RETRY_MS),
}: RetryOptions<T>): Promise<T> => {
  try {
    return await attempt();
  } catch (error) {
    if (retries <= 0 || !isConflict(error)) {
      throw error;
    }
    await wait();
    return saveWithConflictRetry({
      attempt,
      isConflict,
      retries: retries - 1,
      wait,
    });
  }
};

export interface AutosaverOptions<T> {
  delayMs?: number;
  /** Two values that save the same (skips a no-op save). */
  equals?: (a: T, b: T) => boolean;
  onStatus?: (status: SaveStatus) => void;
  /** Saves one value. Rejects on failure (the status turns `error`). */
  save: (value: T) => Promise<void>;
  timers?: Timers;
}

export interface Autosaver<T> {
  /** Drops a pending (not yet started) save. */
  cancel: () => void;
  /** A new value: saved once typing pauses for `delayMs`. */
  change: (value: T) => void;
  /** Saves the pending value now (blur, Enter, leaving the panel). */
  flush: () => Promise<void>;
  /** Whether a value is waiting for its pause. */
  pending: () => boolean;
  /** Sets what the server has, so an unchanged value never saves. */
  reset: (saved: T) => void;
}

/**
 * Debounced, serialized saves of one field. Only the latest value is saved
 * (typing "abc" fast saves "abc" once), and never a value equal to the last
 * one saved.
 */
export const createAutosaver = <T>(
  initial: T,
  {
    delayMs = AUTOSAVE_DELAY_MS,
    equals = Object.is,
    onStatus,
    save,
    timers = realTimers,
  }: AutosaverOptions<T>
): Autosaver<T> => {
  const enqueue = createSerialQueue();
  let saved = initial;
  let next: { value: T } | null = null;
  let timer: unknown = null;

  const stopTimer = () => {
    if (timer !== null) {
      timers.clear(timer);
      timer = null;
    }
  };

  const flush = (): Promise<void> => {
    stopTimer();
    if (!next) {
      return Promise.resolve();
    }
    const { value } = next;
    next = null;
    return enqueue(async () => {
      if (equals(value, saved)) {
        return;
      }
      onStatus?.("saving");
      try {
        await save(value);
        saved = value;
        onStatus?.("saved");
      } catch {
        onStatus?.("error");
      }
    });
  };

  return {
    change: (value) => {
      next = { value };
      stopTimer();
      timer = timers.set(() => {
        timer = null;
        flush().catch(() => undefined);
      }, delayMs);
    },
    flush,
    cancel: () => {
      stopTimer();
      next = null;
    },
    pending: () => next !== null,
    reset: (value) => {
      saved = value;
    },
  };
};
