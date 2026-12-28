import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import {
  clearComposerDrafts,
  saveComposerDraft,
  takeComposerDraft,
} from "../src/lib/composer-draft";

// What the browser keeps between visits: thread drafts shared by two tabs,
// and the Home composer's text on a computer two people use.

type Memory = typeof import("../src/lib/thread-memory");
type StorageListener = (event: { key: string | null }) => void;

/** Web Storage over own properties, like the real one (`Object.keys`). */
const createStorage = () => {
  const storage = {} as Record<string, string>;
  const hidden = (value: unknown) => ({ value, enumerable: false });
  Object.defineProperties(storage, {
    getItem: hidden((key: string) => storage[key] ?? null),
    removeItem: hidden((key: string) => {
      Reflect.deleteProperty(storage, key);
    }),
    setItem: hidden((key: string, value: string) => {
      storage[key] = value;
    }),
  });
  return storage as unknown as Storage;
};

/** One browser tab: its own copy of the module, over the shared storage. */
const openTab = async (name: string) => {
  const hide: (() => void)[] = [];
  const stored: StorageListener[] = [];
  const page = {
    addEventListener: (type: string, listener: () => void) => {
      if (type === "pagehide") {
        hide.push(listener);
      } else if (type === "storage") {
        stored.push(listener);
      }
    },
    clearTimeout: () => undefined,
    // Writes happen in `save`, never on a timer.
    setTimeout: () => 1,
  };
  const path = `../src/lib/thread-memory?tab=${name}`;
  const memory = (await import(path)) as Memory;
  const inTab = <T>(run: () => T): T => {
    Object.assign(globalThis, { window: page });
    return run();
  };
  return {
    draft: () => inTab(() => memory.recallThread("u", "t").draft),
    notify: (key: string | null) =>
      inTab(() => {
        for (const listener of stored) {
          listener({ key });
        }
      }),
    remember: (patch: Parameters<Memory["rememberThread"]>[2]) =>
      inTab(() => memory.rememberThread("u", "t", patch)),
    save: () =>
      inTab(() => {
        for (const listener of hide) {
          listener();
        }
      }),
  };
};

const KEY = "handoff:thread-memory:u";
const saved = () => JSON.parse(localStorage.getItem(KEY) ?? "{}").t;

const GLOBALS = ["localStorage", "sessionStorage", "window"] as const;
const before = GLOBALS.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
);

const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value,
    writable: true,
  });

beforeAll(() => {
  define("window", undefined);
});

beforeEach(() => {
  define("localStorage", createStorage());
  define("sessionStorage", createStorage());
});

afterAll(() => {
  for (const [name, descriptor] of before) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

describe("one thread open in two tabs", () => {
  test("reading in one keeps the draft written in the other", async () => {
    const [writer, reader] = [await openTab("w1"), await openTab("r1")];
    reader.draft();
    writer.remember({ draft: "not sent yet" });
    writer.save();
    reader.remember({ seenAt: 5 });
    reader.save();
    expect(saved()).toMatchObject({ draft: "not sent yet", seenAt: 5 });
  });

  test("a sent message doesn't come back as a draft", async () => {
    const [writer, reader] = [await openTab("w2"), await openTab("r2")];
    writer.remember({ draft: "hello" });
    writer.save();
    expect(reader.draft()).toBe("hello");
    writer.remember({ draft: undefined });
    writer.save();
    reader.remember({ seenAt: 5 });
    reader.save();
    expect(saved().seenAt).toBe(5);
    expect(saved().draft).toBeUndefined();
  });

  test("the other tab hears of it, and keeps what it hasn't saved", async () => {
    const [writer, reader] = [await openTab("w3"), await openTab("r3")];
    writer.remember({ draft: "hello" });
    writer.save();
    expect(reader.draft()).toBe("hello");
    writer.remember({ draft: undefined });
    writer.save();
    reader.notify(KEY);
    expect(reader.draft()).toBeUndefined();
    reader.remember({ draft: "mine" });
    reader.notify(KEY);
    expect(reader.draft()).toBe("mine");
  });

  test("typing never touches storage; one write follows", async () => {
    const tab = await openTab("w4");
    tab.draft();
    let calls = 0;
    const { getItem, setItem } = localStorage;
    define("localStorage", {
      getItem: (key: string) => {
        calls += 1;
        return getItem(key);
      },
      setItem: (key: string, value: string) => {
        calls += 1;
        setItem(key, value);
      },
    });
    for (let length = 1; length <= 200; length += 1) {
      tab.remember({ draft: "x".repeat(length) });
      tab.draft();
    }
    expect(calls).toBe(0);
    tab.save();
    expect(calls).toBe(2);
    expect(saved().draft).toHaveLength(200);
  });

  test("storage that is full keeps everything until the page closes", async () => {
    const tab = await openTab("w5");
    tab.draft();
    define("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
    });
    tab.remember({ draft: "kept" });
    tab.save();
    tab.remember({ seenAt: 5 });
    tab.save();
    expect(tab.draft()).toBe("kept");
  });
});

describe("the Home composer's text", () => {
  test("is read once, by the person who wrote it", () => {
    saveComposerDraft("ana", "private plan");
    expect(takeComposerDraft("ben")).toBe("");
    expect(takeComposerDraft("ana")).toBe("private plan");
    expect(takeComposerDraft("ana")).toBe("");
  });

  test("clearing leaves other keys alone", () => {
    saveComposerDraft("ana", "private plan");
    sessionStorage.setItem("other", "1");
    clearComposerDrafts();
    expect(takeComposerDraft("ana")).toBe("");
    expect(sessionStorage.getItem("other")).toBe("1");
  });

  test("is gone after signing out", async () => {
    mock.module("better-auth/react", () => ({
      createAuthClient: () => ({
        signOut: ({
          fetchOptions,
        }: {
          fetchOptions: { onSuccess: () => void };
        }) => Promise.resolve(fetchOptions.onSuccess()),
      }),
    }));
    const visited: string[] = [];
    define("window", {
      location: { assign: (url: string) => visited.push(url) },
    });
    // A fresh copy: another test file may have loaded the real client first.
    const path = "../src/lib/auth-client?signed-out";
    const { signOut } = (await import(
      path
    )) as typeof import("../src/lib/auth-client");
    saveComposerDraft("ana", "private plan");
    await signOut();
    expect(visited).toEqual(["/sign-in"]);
    expect(takeComposerDraft("ana")).toBe("");
  });
});
