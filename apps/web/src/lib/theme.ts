import { useCallback, useSyncExternalStore } from "react";
import type { ThemeId } from "#/lib/themes.ts";
import { isDarkOnly, THEMES } from "#/lib/themes.ts";

// Mode (light / dark / system): the `dark` class on <html>. The theme preset
// (`data-theme`, lib/appearance.ts) can force dark: dark-only presets
// (Midnight, Terminal) keep `.dark` on while the stored mode is preserved, so
// switching back to a two-mode preset restores it. The no-flash init script
// for both lives in lib/appearance.ts.

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";

export const THEME_STORAGE_KEY = "handoff-theme";
export const SYSTEM_QUERY = "(prefers-color-scheme: dark)";

const subscribeToClass = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
};

const getTheme = (): Theme =>
  document.documentElement.classList.contains("dark") ? "dark" : "light";

const getServerTheme = (): Theme => "light";

const readPreference = (): ThemePreference => {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") {
      return stored;
    }
  } catch {
    // Storage can be unavailable (private mode); fall through to system.
  }
  return "system";
};

const getServerPreference = (): ThemePreference => "system";

const currentPresetForcesDark = () => {
  const preset = document.documentElement.dataset.theme;
  return (
    (THEMES as readonly (string | undefined)[]).includes(preset) &&
    isDarkOnly(preset as ThemeId)
  );
};

/** Sets the `dark` class from a mode preference and the current preset. */
const applyModeClass = (preference: ThemePreference) => {
  const dark =
    currentPresetForcesDark() ||
    (preference === "system"
      ? window.matchMedia(SYSTEM_QUERY).matches
      : preference === "dark");
  document.documentElement.classList.toggle("dark", dark);
};

const preferenceListeners = new Set<() => void>();

/** Re-applies the stored mode, e.g. after the theme preset changed. */
export const syncModeClass = () => applyModeClass(readPreference());

const applyPreference = (next: ThemePreference) => {
  try {
    if (next === "system") {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    }
  } catch {
    // Storage can be unavailable (private mode); the class still applies.
  }
  applyModeClass(next);
  // The class may not change (forced dark); still notify preference readers.
  for (const listener of preferenceListeners) {
    listener();
  }
};

// Preference changes are signalled through the class mutation and the direct
// listeners above, plus system changes while in "system" mode.
const subscribeToPreference = (onChange: () => void) => {
  const unsubscribeClass = subscribeToClass(onChange);
  preferenceListeners.add(onChange);
  const mql = window.matchMedia(SYSTEM_QUERY);
  const onSystemChange = () => {
    syncModeClass();
    onChange();
  };
  mql.addEventListener("change", onSystemChange);
  return () => {
    unsubscribeClass();
    preferenceListeners.delete(onChange);
    mql.removeEventListener("change", onSystemChange);
  };
};

export const useTheme = () => {
  const theme = useSyncExternalStore(
    subscribeToClass,
    getTheme,
    getServerTheme
  );

  const setTheme = useCallback((next: Theme) => {
    applyPreference(next);
  }, []);

  const toggleTheme = useCallback(() => {
    applyPreference(getTheme() === "dark" ? "light" : "dark");
  }, []);

  return { theme, setTheme, toggleTheme };
};

/** Light / Dark / System, as shown in the user menu Theme submenu. */
export const useThemePreference = () => {
  const preference = useSyncExternalStore(
    subscribeToPreference,
    readPreference,
    getServerPreference
  );

  const setPreference = useCallback((next: ThemePreference) => {
    applyPreference(next);
  }, []);

  return { preference, setPreference };
};
