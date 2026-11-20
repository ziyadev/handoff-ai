import {
  ACCENTS,
  DENSITIES,
  MOTIONS,
} from "@handoff/backend/convex/preferenceFields";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { currentUserQuery } from "#/lib/auth-user.ts";
import { createLocalStore, oneOf, useLocalStore } from "#/lib/local-store.ts";
import {
  storedPreferencesQuery,
  useUpdatePreferences,
} from "#/lib/preferences.ts";
import { useThemePreference } from "#/lib/theme.ts";

export {
  ACCENTS,
  DENSITIES,
  MOTIONS,
} from "@handoff/backend/convex/preferenceFields";

// Appearance (DESIGN.md 10.4 Appearance): theme, accent, density and motion.
// The server (Convex `userPreferences`, api.preferences) is the source of
// truth, so choices follow the user to every browser. localStorage only
// caches the last values so the <head> init scripts can paint them before
// hydration (no flash): theme in lib/theme.ts, the rest here.
// Each option is applied as a `data-*` attribute on <html> that styles.css reads.

export type Accent = (typeof ACCENTS)[number];
export type Density = (typeof DENSITIES)[number];
export type Motion = (typeof MOTIONS)[number];

/** Light / dark swatch colours from DESIGN.md 2.1 (alternate accents). */
export const accentSwatch: Record<Accent, { dark: string; light: string }> = {
  indigo: { light: "#4b5bd6", dark: "#8e9af3" },
  blue: { light: "#2f6cd4", dark: "#74a7f0" },
  violet: { light: "#7348cc", dark: "#ae93f0" },
  teal: { light: "#1a7f7a", dark: "#5cc4ba" },
  rose: { light: "#b93d68", dark: "#ec8dae" },
  graphite: { light: "#34332f", dark: "#d9d6cf" },
};

export interface Appearance {
  accent: Accent;
  /** Row height in lists and card padding on boards. */
  density: Density;
  motion: Motion;
  /** Sidebar row height (26px when compact). */
  sidebarDensity: Density;
}

const APPEARANCE_KEYS = [
  "accent",
  "density",
  "motion",
  "sidebarDensity",
] as const satisfies readonly (keyof Appearance)[];

export const APPEARANCE_STORAGE_KEY = "handoff-appearance";
/** Which account the cached appearance + theme belong to. */
const APPEARANCE_OWNER_KEY = "handoff-appearance-owner";

export const defaultAppearance: Appearance = {
  accent: "indigo",
  density: "comfortable",
  motion: "system",
  sidebarDensity: "comfortable",
};

const validate = (raw: unknown): Partial<Appearance> => {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const value = raw as Record<string, unknown>;
  return {
    accent: oneOf(ACCENTS, value.accent),
    density: oneOf(DENSITIES, value.density),
    motion: oneOf(MOTIONS, value.motion),
    sidebarDensity: oneOf(DENSITIES, value.sidebarDensity),
  };
};

/** Fast-paint cache of the server values (see the file comment). */
export const appearanceStore = createLocalStore(
  APPEARANCE_STORAGE_KEY,
  defaultAppearance,
  validate
);

const applyAppearance = (value: Appearance) => {
  const root = document.documentElement;
  root.dataset.accent = value.accent;
  root.dataset.density = value.density;
  root.dataset.sidebarDensity = value.sidebarDensity;
  root.dataset.motion = value.motion;
};

// Runs in <head> before paint (next to themeInitScript) so the cached accent
// and density apply without a flash. Mirrors `applyAppearance`.
export const appearanceInitScript = `(function(){try{var a=JSON.parse(localStorage.getItem("${APPEARANCE_STORAGE_KEY}")||"{}")||{};var d=document.documentElement.dataset;d.accent=a.accent||"indigo";d.density=a.density||"comfortable";d.sidebarDensity=a.sidebarDensity||"comfortable";d.motion=a.motion||"system";}catch(e){}})();`;

const readOwner = () => {
  try {
    return localStorage.getItem(APPEARANCE_OWNER_KEY);
  } catch {
    return null;
  }
};

const writeOwner = (userId: string) => {
  try {
    localStorage.setItem(APPEARANCE_OWNER_KEY, userId);
  } catch {
    // Storage unavailable: the replace below still applies for this session.
  }
};

/** Server values for the appearance keys, falling back to the defaults. */
const appearanceFromServer = (
  data: Partial<Record<(typeof APPEARANCE_KEYS)[number], string>>
): Appearance => {
  const next: Partial<Appearance> = {};
  for (const key of APPEARANCE_KEYS) {
    const value = data[key];
    if (value !== undefined) {
      (next as Record<string, string>)[key] = value;
    }
  }
  return { ...defaultAppearance, ...next };
};

/**
 * Keeps the theme (lib/theme.ts, also changed from the user menu) and the
 * server in sync: server changes win on arrival; local changes are saved.
 */
const useThemeSync = (
  serverTheme: "system" | "light" | "dark" | undefined,
  loaded: boolean,
  save: ReturnType<typeof useUpdatePreferences>,
  { preference, setPreference }: ReturnType<typeof useThemePreference>
) => {
  // Last server value applied locally, last local value seen, and whether
  // this commit applied a server value (the local effect below then still
  // sees the stale preference and must not save it back).
  const appliedServer = useRef<string | undefined>(undefined);
  const seenLocal = useRef(preference);
  const justApplied = useRef<boolean>(false);

  useEffect(() => {
    if (
      !loaded ||
      serverTheme === undefined ||
      serverTheme === appliedServer.current
    ) {
      return;
    }
    appliedServer.current = serverTheme;
    if (serverTheme !== preference) {
      seenLocal.current = serverTheme;
      justApplied.current = true;
      setPreference(serverTheme);
    }
  }, [loaded, serverTheme, preference, setPreference]);

  useEffect(() => {
    if (justApplied.current) {
      justApplied.current = false;
      return;
    }
    if (preference === seenLocal.current) {
      return;
    }
    seenLocal.current = preference;
    if (loaded) {
      appliedServer.current = preference;
      save({ theme: preference });
    }
  }, [loaded, preference, save]);
};

/**
 * Current appearance + setter. Mounted by the app shell, so it also applies
 * the attributes app-wide and mirrors server values into the paint cache.
 */
export const useAppearance = () => {
  const [appearance, setLocal] = useLocalStore(
    appearanceStore,
    defaultAppearance
  );
  const { data } = useQuery(storedPreferencesQuery);
  const { data: user } = useQuery(currentUserQuery);
  const save = useUpdatePreferences();
  const themePreference = useThemePreference();
  const loaded = data !== undefined && data !== null;
  const userId = user?._id;

  // The cache is per browser, not per account: when a different account signs
  // in, replace it (accent, density, motion and theme) with that account's
  // server values so the previous user's choices don't leak through.
  useEffect(() => {
    if (!(userId && data) || readOwner() === userId) {
      return;
    }
    writeOwner(userId);
    setLocal(appearanceFromServer(data));
    themePreference.setPreference(data.theme ?? "system");
  }, [userId, data, setLocal, themePreference.setPreference]);

  // Server -> cache (and therefore the page).
  useEffect(() => {
    if (!data) {
      return;
    }
    const patch: Partial<Appearance> = {};
    for (const key of APPEARANCE_KEYS) {
      const value = data[key];
      if (value !== undefined && value !== appearanceStore.get()[key]) {
        (patch as Record<string, string>)[key] = value;
      }
    }
    if (Object.keys(patch).length > 0) {
      setLocal(patch);
    }
  }, [data, setLocal]);

  useThemeSync(data?.theme, loaded, save, themePreference);

  // Applying in an effect keeps SSR markup stable; the init script already
  // set the attributes for the first paint.
  useEffect(() => {
    applyAppearance(appearance);
  }, [appearance]);

  const setAppearance = useCallback(
    (patch: Partial<Appearance>) => {
      setLocal(patch);
      save(patch);
    },
    [setLocal, save]
  );

  return { appearance, setAppearance };
};

/**
 * Appearance for the settings page: current values + a setter that updates
 * the paint cache and saves to the server. (Syncing and applying is done by
 * the shell's `useAppearance`.)
 */
export const useAppearanceSettings = () => {
  const [appearance, setLocal] = useLocalStore(
    appearanceStore,
    defaultAppearance
  );
  const save = useUpdatePreferences();
  const setAppearance = useCallback(
    (patch: Partial<Appearance>) => {
      setLocal(patch);
      save(patch);
    },
    [setLocal, save]
  );
  return { appearance, setAppearance };
};
