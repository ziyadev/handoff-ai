import { useCallback } from "react";
import type { LocalStore } from "#/lib/local-store.ts";
import { createLocalStore, useLocalStore } from "#/lib/local-store.ts";

// Which orchestrator rows are expanded in the main sidebar, kept per user on
// this device (same shape as threads/board/view-preference.ts). Slugs, not
// ids, so the store survives a re-seed and matches the URL.

interface SidebarOrchestrators {
  open: string[];
}

const defaults: SidebarOrchestrators = { open: [] };

/** Upper bound on stored slugs, so a junk value can't grow without limit. */
const MAX_OPEN = 50;

const validate = (raw: unknown): Partial<SidebarOrchestrators> => {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const { open } = raw as Record<string, unknown>;
  if (!Array.isArray(open)) {
    return {};
  }
  return {
    open: open
      .filter((slug): slug is string => typeof slug === "string")
      .slice(0, MAX_OPEN),
  };
};

const stores = new Map<string, LocalStore<SidebarOrchestrators>>();

const storeFor = (userKey: string) => {
  const existing = stores.get(userKey);
  if (existing) {
    return existing;
  }
  const store = createLocalStore(
    `handoff:sidebar-orchestrators:${userKey}`,
    defaults,
    validate
  );
  stores.set(userKey, store);
  return store;
};

/**
 * Expanded orchestrator rows for `userKey` (the signed-in email): the open
 * slugs, plus setters to toggle one or force one open.
 */
export const useSidebarOrchestrators = (userKey: string) => {
  const store = storeFor(userKey);
  const [value, patch] = useLocalStore(store, defaults);
  const { open } = value;

  const setOpen = useCallback(
    (slug: string, next: boolean) => {
      const current = store.get().open;
      const has = current.includes(slug);
      if (has === next) {
        return;
      }
      patch({
        open: next
          ? [...current, slug].slice(-MAX_OPEN)
          : current.filter((item) => item !== slug),
      });
    },
    [patch, store]
  );

  return { open, setOpen } as const;
};
