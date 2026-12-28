import { describe, expect, test } from "bun:test";
import type { SaveStatus } from "../src/lib/autosave.ts";
import {
  createAutosaver,
  createSerialQueue,
  saveWithConflictRetry,
} from "../src/lib/autosave.ts";

/** Timers the test fires by hand. */
const manualTimers = () => {
  let nextId = 0;
  const pending = new Map<number, () => void>();
  return {
    timers: {
      set: (run: () => void) => {
        nextId += 1;
        pending.set(nextId, run);
        return nextId;
      },
      clear: (handle: unknown) => {
        pending.delete(handle as number);
      },
    },
    /** Fires every timer that is due (all of them: time is not modelled). */
    elapse: () => {
      const due = [...pending.values()];
      pending.clear();
      for (const run of due) {
        run();
      }
    },
    count: () => pending.size,
  };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

class Conflict extends Error {}

/** A save that records what it was sent. */
const recordInto =
  (saves: string[]) =>
  (value: string): Promise<void> => {
    saves.push(value);
    return Promise.resolve();
  };
const isConflict = (error: unknown) => error instanceof Conflict;

describe("a field that saves itself", () => {
  test("typing fast saves only the last value, once, after the pause", async () => {
    const clock = manualTimers();
    const saves: string[] = [];
    const saver = createAutosaver("", {
      save: recordInto(saves),
      timers: clock.timers,
    });
    saver.change("a");
    saver.change("ab");
    saver.change("abc");
    expect(clock.count()).toBe(1);
    expect(saves).toEqual([]);
    clock.elapse();
    await settle();
    expect(saves).toEqual(["abc"]);
  });

  test("blur saves at once, and the pause timer then does nothing", async () => {
    const clock = manualTimers();
    const saves: string[] = [];
    const saver = createAutosaver("old", {
      save: recordInto(saves),
      timers: clock.timers,
    });
    saver.change("new");
    await saver.flush();
    expect(saves).toEqual(["new"]);
    expect(clock.count()).toBe(0);
    expect(saver.pending()).toBe(false);
  });

  test("an unchanged value never saves", async () => {
    const saves: string[] = [];
    const saver = createAutosaver("same", {
      save: recordInto(saves),
      timers: manualTimers().timers,
    });
    saver.change("same");
    await saver.flush();
    saver.change("other");
    saver.change("same");
    await saver.flush();
    expect(saves).toEqual([]);
  });

  test("after a reset to the server's copy, that copy doesn't save", async () => {
    const saves: string[] = [];
    const saver = createAutosaver("v1", {
      save: recordInto(saves),
      timers: manualTimers().timers,
    });
    saver.reset("v2");
    saver.change("v2");
    await saver.flush();
    expect(saves).toEqual([]);
  });

  test("saves never overlap and land in order", async () => {
    const log: string[] = [];
    let release: (() => void) | null = null;
    const saver = createAutosaver("", {
      save: (value) => {
        log.push(`start ${value}`);
        return new Promise<void>((resolve) => {
          release = () => {
            log.push(`end ${value}`);
            resolve();
          };
        });
      },
      timers: manualTimers().timers,
    });
    saver.change("one");
    const first = saver.flush();
    saver.change("two");
    const second = saver.flush();
    await settle();
    expect(log).toEqual(["start one"]);
    release?.();
    await first;
    await settle();
    expect(log).toEqual(["start one", "end one", "start two"]);
    release?.();
    await second;
    expect(log.at(-1)).toBe("end two");
  });

  test("status goes saving → saved, or saving → error", async () => {
    const statuses: SaveStatus[] = [];
    const network: { down: boolean } = { down: false };
    const saver = createAutosaver("", {
      save: () =>
        network.down ? Promise.reject(new Error("offline")) : Promise.resolve(),
      onStatus: (status) => statuses.push(status),
      timers: manualTimers().timers,
    });
    saver.change("ok");
    await saver.flush();
    network.down = true;
    saver.change("broken");
    await saver.flush();
    expect(statuses).toEqual(["saving", "saved", "saving", "error"]);
  });

  test("a failed save is tried again on the next change", async () => {
    const saves: string[] = [];
    const network: { down: boolean } = { down: true };
    const saver = createAutosaver("", {
      save: (value) =>
        network.down
          ? Promise.reject(new Error("offline"))
          : recordInto(saves)(value),
      timers: manualTimers().timers,
    });
    saver.change("draft");
    await saver.flush();
    network.down = false;
    saver.change("draft");
    await saver.flush();
    expect(saves).toEqual(["draft"]);
  });

  test("cancel drops the pending value", async () => {
    const clock = manualTimers();
    const saves: string[] = [];
    const saver = createAutosaver("", {
      save: recordInto(saves),
      timers: clock.timers,
    });
    saver.change("typed then Esc");
    saver.cancel();
    clock.elapse();
    await saver.flush();
    expect(saves).toEqual([]);
  });
});

describe("someone else saved first", () => {
  test("retries once on the newer copy, re-applying only this change", async () => {
    let revision = 4;
    const sent: number[] = [];
    const result = await saveWithConflictRetry({
      attempt: () => {
        sent.push(revision);
        return sent.length === 1
          ? Promise.reject(new Conflict())
          : Promise.resolve(revision + 1);
      },
      isConflict,
      wait: () => {
        // The newer copy arrives while we wait.
        revision = 5;
        return Promise.resolve();
      },
    });
    expect(sent).toEqual([4, 5]);
    expect(result).toBe(6);
  });

  test("gives up after the retry", async () => {
    let attempts = 0;
    const save = saveWithConflictRetry({
      attempt: () => {
        attempts += 1;
        return Promise.reject(new Conflict());
      },
      isConflict,
      wait: async () => undefined,
    });
    await expect(save).rejects.toBeInstanceOf(Conflict);
    expect(attempts).toBe(2);
  });

  test("other errors are not retried", async () => {
    let attempts = 0;
    const save = saveWithConflictRetry({
      attempt: () => {
        attempts += 1;
        return Promise.reject(new Error("invalid"));
      },
      isConflict,
      wait: async () => undefined,
    });
    await expect(save).rejects.toThrow("invalid");
    expect(attempts).toBe(1);
  });
});

describe("the save queue", () => {
  test("a failed task doesn't block the next", async () => {
    const enqueue = createSerialQueue();
    const failed = enqueue(() => Promise.reject(new Error("boom")));
    const next = enqueue(async () => "ran");
    await expect(failed).rejects.toThrow("boom");
    expect(await next).toBe("ran");
  });
});
