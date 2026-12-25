import {
  ACCENTS,
  DENSITIES,
  MOTIONS,
} from "@handoff/backend/convex/preferenceFields";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { currentUserQuery } from "#/lib/auth-user.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { loadFont } from "#/lib/fonts.ts";
import { createLocalStore, oneOf, useLocalStore } from "#/lib/local-store.ts";
import {
  storedPreferencesQuery,
  useUpdatePreferences,
} from "#/lib/preferences.ts";
import {
  SYSTEM_QUERY,
  syncModeClass,
  THEME_STORAGE_KEY,
  useTheme,
  useThemePreference,
} from "#/lib/theme.ts";
import type { FontId, RadiusId, ThemeId } from "#/lib/themes.ts";
import {
  DEFAULT_THEME,
  FONTS,
  RADII,
  THEME_PRESETS,
  THEMES,
} from "#/lib/themes.ts";

export {
  ACCENTS,
  DENSITIES,
  MOTIONS,
} from "@handoff/backend/convex/preferenceFields";

// Appearance (DESIGN.md 10.4 Appearance and "Themes"): theme preset, font and
// radius overrides, accent, density and motion. The server (Convex
// `userPreferences`, api.preferences) is the source of truth, so choices
// follow the user to every browser. localStorage only caches the last values
// so the <head> init script can paint them before hydration (no flash).
// Each option is applied as a `data-*` attribute on <html> that styles.css
// reads; the mode (light / dark / system) is lib/theme.ts.

export type Accent = (typeof ACCENTS)[number];
export type Density = (typeof DENSITIES)[number];
export type Motion = (typeof MOTIONS)[number];

/** Light / dark swatch colours for the accent overrides (styles.css). */
export const accentSwatch: Record<
  Exclude<Accent, "theme">,
  { dark: string; light: string }
> = {
  indigo: { light: "oklch(0.53 0.188 273)", dark: "oklch(0.714 0.13 277)" },
  blue: { light: "oklch(0.54 0.15 258)", dark: "oklch(0.73 0.12 256)" },
  violet: { light: "oklch(0.53 0.17 295)", dark: "oklch(0.73 0.14 296)" },
  teal: { light: "oklch(0.5 0.09 190)", dark: "oklch(0.76 0.1 187)" },
  rose: { light: "oklch(0.54 0.16 0)", dark: "oklch(0.75 0.12 357)" },
  graphite: { light: "oklch(0.28 0.008 262)", dark: "oklch(0.9 0.005 262)" },
};

export interface Appearance {
  /** `theme` keeps the preset's own accent (Handoff: orange, black buttons). */
  accent: Accent;
  /** Row height in lists and card padding on boards. */
  density: Density;
  /** Font override; unset follows the theme. */
  font?: FontId;
  motion: Motion;
  /** Radius override; unset follows the theme. */
  radius?: RadiusId;
  /** Sidebar row height (26px when compact). */
  sidebarDensity: Density;
  theme: ThemeId;
}

/** Fields that always have a value (unset on the server = default). */
const VALUE_KEYS = [
  "theme",
  "accent",
  "density",
  "motion",
  "sidebarDensity",
] as const satisfies readonly (keyof Appearance)[];

/** Per-theme overrides: unset on the server means "follow the theme". */
const OVERRIDE_KEYS = [
  "font",
  "radius",
] as const satisfies readonly (keyof Appearance)[];

export const APPEARANCE_STORAGE_KEY = "handoff-appearance";
/** Which account the cached appearance + theme belong to. */
const APPEARANCE_OWNER_KEY = "handoff-appearance-owner";

export const defaultAppearance: Appearance = {
  theme: DEFAULT_THEME,
  accent: "theme",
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
    theme: oneOf(THEMES, value.theme),
    font: oneOf(FONTS, value.font),
    radius: oneOf(RADII, value.radius),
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

/**
 * The desktop app has one look, Handoff's own theme in light or dark: theme
 * presets, fonts, corners and accents stay stored (the web uses them) but
 * never apply there.
 */
export const shownAppearance = (value: Appearance): Appearance =>
  IS_DESKTOP
    ? {
        ...value,
        theme: DEFAULT_THEME,
        font: undefined,
        radius: undefined,
        accent: "theme",
      }
    : value;

/** Font and radius after applying the theme's defaults. */
export const resolveAppearance = (value: Appearance) => {
  const preset = THEME_PRESETS[value.theme] ?? THEME_PRESETS[DEFAULT_THEME];
  return {
    preset,
    font: value.font ?? preset.font,
    radius: value.radius ?? preset.radius,
  };
};

/** Fonts that are always available (static import or system UI font). */
const isInstantFont = (font: FontId) =>
  font === "inter" || font === "geist" || font === "system";

let requestedFont: FontId | undefined;

const applyFont = (font: FontId) => {
  requestedFont = font;
  const root = document.documentElement;
  if (isInstantFont(font)) {
    root.dataset.font = font;
    return;
  }
  // Switch only once the faces are ready: one swap, no fallback flash.
  loadFont(font).then(() => {
    if (requestedFont === font) {
      root.dataset.font = font;
    }
  });
};

const syncThemeColor = (
  value: Appearance,
  dark = document.documentElement.classList.contains("dark")
) => {
  const { preset } = resolveAppearance(shownAppearance(value));
  const color = dark ? preset.appBg.dark : preset.appBg.light;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && color) {
    meta.setAttribute("content", color);
  }
};

const applyAppearance = (stored: Appearance) => {
  const value = shownAppearance(stored);
  const root = document.documentElement;
  const { preset, font, radius } = resolveAppearance(value);
  root.dataset.theme = preset.id;
  root.dataset.radius = radius;
  root.dataset.accent = value.accent;
  root.dataset.density = value.density;
  root.dataset.sidebarDensity = value.sidebarDensity;
  root.dataset.motion = value.motion;
  applyFont(font);
  // Dark-only presets force `.dark`; two-mode presets restore the stored mode.
  syncModeClass();
  syncThemeColor(value);
};

/** What the init script needs per preset: font, radius, dark-only, app-bg. */
const initPresets = Object.fromEntries(
  THEMES.map((id) => {
    const preset = THEME_PRESETS[id];
    return [
      id,
      {
        f: preset.font,
        r: preset.radius,
        d: preset.modes.includes("light") ? 0 : 1,
        l: preset.appBg.light ?? preset.appBg.dark,
        k: preset.appBg.dark,
      },
    ];
  })
);

// Runs in <head> before paint: applies the cached theme preset, radius,
// accent, density, motion and the mode class (forced dark for dark-only
// presets), plus the theme-color meta. Mirrors `applyAppearance`. A
// non-default font is applied after hydration once its faces load (lib/fonts.ts),
// so first paint uses Inter instead of invisible or fallback text.
export const appearanceInitScript = `(function(){try{var P=${JSON.stringify(initPresets)};var a={};try{a=JSON.parse(localStorage.getItem("${APPEARANCE_STORAGE_KEY}")||"{}")||{};}catch(e){}${IS_DESKTOP ? "a.theme=a.font=a.radius=a.accent=undefined;" : ""}var t=P[a.theme]?a.theme:"${DEFAULT_THEME}";var p=P[t];var m=null;try{m=localStorage.getItem("${THEME_STORAGE_KEY}");}catch(e){}var k=p.d===1||(m==="dark"||m==="light"?m==="dark":window.matchMedia("${SYSTEM_QUERY}").matches);var r=document.documentElement;r.classList.toggle("dark",k);var d=r.dataset;var f=a.font||p.f;d.theme=t;d.radius=a.radius||p.r;d.font=f==="system"||f==="geist"?f:"inter";d.accent=a.accent||"theme";d.density=a.density||"comfortable";d.sidebarDensity=a.sidebarDensity||"comfortable";d.motion=a.motion||"system";var c=document.querySelector('meta[name="theme-color"]');if(c){c.setAttribute("content",k?p.k:p.l);}}catch(e){}})();`;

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

type ServerAppearance = Partial<
  Record<(typeof VALUE_KEYS)[number] | (typeof OVERRIDE_KEYS)[number], string>
>;

/** Server values for the appearance keys, falling back to the defaults. */
const appearanceFromServer = (data: ServerAppearance): Appearance => {
  const next: Record<string, string | undefined> = {};
  for (const key of VALUE_KEYS) {
    const value = data[key];
    if (value !== undefined) {
      next[key] = value;
    }
  }
  // Explicit keys, so a replace clears the previous account's overrides.
  for (const key of OVERRIDE_KEYS) {
    next[key] = data[key];
  }
  return { ...defaultAppearance, ...(next as Partial<Appearance>) };
};

/** How long a local write shields its keys from older server values. */
const PENDING_WRITE_MS = 10_000;

/**
 * Local writes not yet echoed by the server, per key. While one is pending,
 * an older server value (e.g. the echo of the previous click) must not
 * overwrite it in the paint cache.
 */
const pendingWrites = new Map<string, { at: number; value: unknown }>();

/** Server fields for a patch: a cleared override is sent as `null`. */
const toServerPatch = (patch: Partial<Appearance>) => {
  const at = Date.now();
  for (const [key, value] of Object.entries(patch)) {
    pendingWrites.set(key, { at, value });
  }
  const { font, radius, ...rest } = patch;
  return {
    ...rest,
    ...("font" in patch ? { font: font ?? null } : {}),
    ...("radius" in patch ? { radius: radius ?? null } : {}),
  };
};

/**
 * Keeps the mode (lib/theme.ts, also changed from the user menu) and the
 * server in sync: server changes win on arrival; local changes are saved.
 */
const useModeSync = (
  serverMode: "system" | "light" | "dark" | undefined,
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
      serverMode === undefined ||
      serverMode === appliedServer.current
    ) {
      return;
    }
    appliedServer.current = serverMode;
    if (serverMode !== preference) {
      seenLocal.current = serverMode;
      justApplied.current = true;
      setPreference(serverMode);
    }
  }, [loaded, serverMode, preference, setPreference]);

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
      save({ mode: preference });
    }
  }, [loaded, preference, save]);
};

/** True while a local write to `key` is still waiting for its echo. */
const isPending = (key: string, serverValue: string | undefined) => {
  const pending = pendingWrites.get(key);
  if (!pending) {
    return false;
  }
  if (
    pending.value === serverValue ||
    Date.now() - pending.at > PENDING_WRITE_MS
  ) {
    pendingWrites.delete(key);
    return false;
  }
  return true;
};

/** Server values that differ from the paint cache. */
const serverChanges = (data: ServerAppearance): Partial<Appearance> => {
  const cached = appearanceStore.get();
  const patch: Record<string, string | undefined> = {};
  for (const key of VALUE_KEYS) {
    const value = data[key];
    if (
      value !== undefined &&
      !isPending(key, value) &&
      value !== cached[key]
    ) {
      patch[key] = value;
    }
  }
  for (const key of OVERRIDE_KEYS) {
    if (!isPending(key, data[key]) && data[key] !== cached[key]) {
      patch[key] = data[key];
    }
  }
  return patch as Partial<Appearance>;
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
  const { theme: mode } = useTheme();
  const loaded = data !== undefined && data !== null;
  const userId = user?._id;

  // The cache is per browser, not per account: when a different account signs
  // in, replace it (theme, overrides, accent, density, motion and mode) with
  // that account's server values so the previous user's choices don't leak.
  useEffect(() => {
    if (!(userId && data) || readOwner() === userId) {
      return;
    }
    writeOwner(userId);
    setLocal(appearanceFromServer(data));
    themePreference.setPreference(data.mode ?? "system");
  }, [userId, data, setLocal, themePreference.setPreference]);

  // Server -> cache (and therefore the page).
  useEffect(() => {
    if (!data) {
      return;
    }
    const patch = serverChanges(data);
    if (Object.keys(patch).length > 0) {
      setLocal(patch);
    }
  }, [data, setLocal]);

  useModeSync(data?.mode, loaded, save, themePreference);

  // Applying in an effect keeps SSR markup stable; the init script already
  // set the attributes for the first paint.
  useEffect(() => {
    applyAppearance(appearance);
  }, [appearance]);

  // The mode class changes from the user menu or the OS: keep theme-color in step.
  useEffect(() => {
    syncThemeColor(appearance, mode === "dark");
  }, [appearance, mode]);

  const setAppearance = useCallback(
    (patch: Partial<Appearance>) => {
      setLocal(patch);
      save(toServerPatch(patch));
    },
    [setLocal, save]
  );

  return { appearance: shownAppearance(appearance), setAppearance };
};

/**
 * Appearance for the settings page and command palette: current values + a
 * setter that updates the paint cache and saves to the server, and
 * `selectTheme`, which applies a preset (clearing overrides). Syncing and
 * applying is done by the shell's `useAppearance`.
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
      save(toServerPatch(patch));
    },
    [setLocal, save]
  );

  /**
   * Applies a preset and returns the previous values (for Undo). Overrides
   * and accent reset to the theme's; the preset's suggested density applies
   * only where the user hadn't moved away from the previous preset's.
   */
  const selectTheme = useCallback(
    (theme: ThemeId): Partial<Appearance> => {
      const current = appearanceStore.get();
      const previous = THEME_PRESETS[current.theme];
      const next = THEME_PRESETS[theme];
      const patch: Partial<Appearance> = {
        theme,
        font: undefined,
        radius: undefined,
        accent: "theme",
      };
      if (current.density === previous.density) {
        patch.density = next.density;
      }
      if (current.sidebarDensity === previous.density) {
        patch.sidebarDensity = next.density;
      }
      setAppearance(patch);
      return {
        theme: current.theme,
        font: current.font,
        radius: current.radius,
        accent: current.accent,
        density: current.density,
        sidebarDensity: current.sidebarDensity,
      };
    },
    [setAppearance]
  );

  return {
    appearance: shownAppearance(appearance),
    setAppearance,
    selectTheme,
  };
};
