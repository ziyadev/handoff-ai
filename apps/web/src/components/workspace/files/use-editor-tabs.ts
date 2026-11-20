import { useCallback, useEffect, useState } from "react";

// Editor tabs of the Files tab, VS Code style: a single click opens a
// *preview* tab (italic) that the next single click replaces; a double click
// pins it. At most `MAX_EDITOR_TABS` stay open (the leftmost tab that is
// not active goes first). Persisted per session in sessionStorage so a reload
// keeps the strip; the active file itself lives in the URL (`?file=`).

export const MAX_EDITOR_TABS = 8;
const STORAGE_PREFIX = "handoff:ws-files:";

export interface EditorTab {
  path: string;
  /** False for the preview tab (replaced by the next single-click open). */
  pinned: boolean;
}

interface StoredTabs {
  /** Last active file, restored when the tab opens without `?file=`. */
  active?: string;
  tabs: EditorTab[];
}

const isEditorTab = (value: unknown): value is EditorTab =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as EditorTab).path === "string" &&
  typeof (value as EditorTab).pinned === "boolean";

const readStored = (key: string, exists: (path: string) => boolean) => {
  try {
    const raw = sessionStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed !== "object" || parsed === null) {
      return { tabs: [] };
    }
    const { active, tabs } = parsed as Partial<StoredTabs>;
    const valid = (Array.isArray(tabs) ? tabs : [])
      .filter(isEditorTab)
      .filter((tab) => exists(tab.path))
      .slice(0, MAX_EDITOR_TABS);
    return {
      active:
        typeof active === "string" && valid.some((tab) => tab.path === active)
          ? active
          : undefined,
      tabs: valid,
    } satisfies StoredTabs;
  } catch {
    // Storage blocked (private mode, sandboxed preview) or junk: start empty.
    return { tabs: [] };
  }
};

const writeStored = (key: string, value: StoredTabs) => {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The in-memory strip still works for this page view.
  }
};

/** Drops the leftmost (oldest) tabs over the cap, never `keep`. */
const capTabs = (tabs: EditorTab[], keep: string): EditorTab[] => {
  const next = [...tabs];
  while (next.length > MAX_EDITOR_TABS) {
    const victim = next.findIndex((tab) => tab.path !== keep);
    if (victim < 0) {
      break;
    }
    next.splice(victim, 1);
  }
  return next;
};

/** Opens `path`: reuses its tab, else (preview) takes the preview slot, else appends. */
export const withOpened = (
  tabs: EditorTab[],
  path: string,
  pin: boolean
): EditorTab[] => {
  const existing = tabs.find((tab) => tab.path === path);
  if (existing) {
    return pin && !existing.pinned
      ? tabs.map((tab) => (tab.path === path ? { path, pinned: true } : tab))
      : tabs;
  }
  const opened: EditorTab = { path, pinned: pin };
  // A preview open takes over the preview slot; a pinned open sits beside it.
  const previewIndex = pin ? -1 : tabs.findIndex((tab) => !tab.pinned);
  const next =
    previewIndex >= 0
      ? tabs.map((tab, index) => (index === previewIndex ? opened : tab))
      : [...tabs, opened];
  return capTabs(next, path);
};

/** The tab to activate after closing `path` (right neighbour, else left). */
export const neighbourOf = (
  tabs: EditorTab[],
  path: string
): string | undefined => {
  const index = tabs.findIndex((tab) => tab.path === path);
  if (index < 0) {
    return;
  }
  return (tabs[index + 1] ?? tabs[index - 1])?.path;
};

/**
 * The editor tab strip for one session. Starts empty on the server and
 * hydrates from sessionStorage after mount, so SSR markup always matches.
 */
export const useEditorTabs = (
  sessionId: string,
  exists: (path: string) => boolean
) => {
  const key = `${STORAGE_PREFIX}${sessionId}`;
  const [state, setState] = useState<StoredTabs>({ tabs: [] });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  // Load once per session (switching sessions swaps the whole strip).
  useEffect(() => {
    setState(readStored(key, exists));
    setLoadedKey(key);
  }, [exists, key]);

  // Persist only after this session's strip has loaded, never the empty seed.
  useEffect(() => {
    if (loadedKey === key) {
      writeStored(key, state);
    }
  }, [key, loadedKey, state]);

  const open = useCallback((path: string, pinned = false) => {
    setState((prev) => ({
      active: path,
      tabs: withOpened(prev.tabs, path, pinned),
    }));
  }, []);

  const pin = useCallback((path: string) => {
    setState((prev) => ({
      ...prev,
      tabs: prev.tabs.map((tab) =>
        tab.path === path ? { path, pinned: true } : tab
      ),
    }));
  }, []);

  const close = useCallback((path: string) => {
    setState((prev) => {
      const tabs = prev.tabs.filter((tab) => tab.path !== path);
      const active =
        prev.active === path ? neighbourOf(prev.tabs, path) : prev.active;
      return { active, tabs };
    });
  }, []);

  return {
    /** Last active path from storage (restores the editor on a bare URL). */
    lastActive: state.active,
    loaded: loadedKey === key,
    tabs: state.tabs,
    open,
    pin,
    close,
  };
};
