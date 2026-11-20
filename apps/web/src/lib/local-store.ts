import { useCallback, useSyncExternalStore } from "react";

/**
 * A tiny localStorage-backed store for per-device settings (appearance,
 * preferences). Reads are validated against `defaults` so a stale or
 * hand-edited value never leaks into the UI; writes merge into the stored
 * object and notify every subscriber (including other tabs via `storage`).
 */
export interface LocalStore<T extends object> {
  get: () => T;
  set: (patch: Partial<T>) => void;
  subscribe: (onChange: () => void) => () => void;
}

export const createLocalStore = <T extends object>(
  key: string,
  defaults: T,
  validate: (raw: unknown) => Partial<T>
): LocalStore<T> => {
  const listeners = new Set<() => void>();
  let cache: T | null = null;

  const read = (): T => {
    if (cache) {
      return cache;
    }
    let stored: Partial<T> = {};
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        stored = validate(JSON.parse(raw));
      }
    } catch {
      // Storage can be unavailable (private mode) or hold junk; use defaults.
    }
    cache = { ...defaults, ...stored };
    return cache;
  };

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const set = (patch: Partial<T>) => {
    cache = { ...read(), ...patch };
    try {
      localStorage.setItem(key, JSON.stringify(cache));
    } catch {
      // The in-memory value still applies for this session.
    }
    notify();
  };

  const subscribe = (onChange: () => void) => {
    listeners.add(onChange);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) {
        cache = null;
        onChange();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(onChange);
      window.removeEventListener("storage", onStorage);
    };
  };

  return { get: read, set, subscribe };
};

/** React binding: returns the current value and a `patch` setter. */
export const useLocalStore = <T extends object>(
  store: LocalStore<T>,
  serverValue: T
) => {
  const value = useSyncExternalStore(
    store.subscribe,
    store.get,
    () => serverValue
  );
  const patch = useCallback((next: Partial<T>) => store.set(next), [store]);
  return [value, patch] as const;
};

/** Keeps a value only if it is one of `options`. */
export const oneOf = <const O extends readonly string[]>(
  options: O,
  value: unknown
): O[number] | undefined =>
  typeof value === "string" && options.includes(value)
    ? (value as O[number])
    : undefined;

export const asBoolean = (value: unknown): boolean | undefined =>
  typeof value === "boolean" ? value : undefined;
