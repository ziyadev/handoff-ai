import type { LocalStore } from "#/lib/local-store.ts";
import { createLocalStore, oneOf, useLocalStore } from "#/lib/local-store.ts";

// List | Board on /threads (docs/plans/multica-learnings.md 1.1): the board is
// the default. `?view=` in the URL wins (shareable links); otherwise the last
// choice, kept per user on this device (localStorage via local-store, which
// already survives blocked or junk storage).

export const THREAD_VIEWS = ["board", "list"] as const;
export type ThreadsViewMode = (typeof THREAD_VIEWS)[number];

interface ViewPreference {
  view: ThreadsViewMode;
}

const defaults: ViewPreference = { view: "board" };

const validate = (raw: unknown): Partial<ViewPreference> => {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const view = oneOf(THREAD_VIEWS, (raw as Record<string, unknown>).view);
  return view ? { view } : {};
};

const stores = new Map<string, LocalStore<ViewPreference>>();

const storeFor = (userKey: string) => {
  const existing = stores.get(userKey);
  if (existing) {
    return existing;
  }
  const store = createLocalStore(
    `handoff:threads-view:${userKey}`,
    defaults,
    validate
  );
  stores.set(userKey, store);
  return store;
};

/** The stored view for `userKey` (the signed-in email) and a setter. */
export const useThreadsViewPreference = (userKey: string) => {
  const [value, patch] = useLocalStore(storeFor(userKey), defaults);
  return [value.view, patch] as const;
};
