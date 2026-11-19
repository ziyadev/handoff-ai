import { useCallback, useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";

const THEME_STORAGE_KEY = "handoff-theme";
const SYSTEM_QUERY = "(prefers-color-scheme: dark)";

// Runs in <head> before paint so the stored (or system) theme applies without
// a flash. Kept dependency-free: next-themes renders a <script> from a React
// component, which React 19 warns about on the client.
export const themeInitScript = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");var d=t==="dark"||t==="light"?t==="dark":window.matchMedia("${SYSTEM_QUERY}").matches;document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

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

const applyPreference = (next: ThemePreference) => {
  const dark =
    next === "system"
      ? window.matchMedia(SYSTEM_QUERY).matches
      : next === "dark";
  document.documentElement.classList.toggle("dark", dark);
  try {
    if (next === "system") {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    }
  } catch {
    // Storage can be unavailable (private mode); the class still applies.
  }
};

// Preference changes are signalled through the class mutation (applyPreference
// always toggles the class), plus system changes while in "system" mode.
const subscribeToPreference = (onChange: () => void) => {
  const unsubscribeClass = subscribeToClass(onChange);
  const mql = window.matchMedia(SYSTEM_QUERY);
  const onSystemChange = () => {
    if (readPreference() === "system") {
      document.documentElement.classList.toggle("dark", mql.matches);
    }
    onChange();
  };
  mql.addEventListener("change", onSystemChange);
  return () => {
    unsubscribeClass();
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
