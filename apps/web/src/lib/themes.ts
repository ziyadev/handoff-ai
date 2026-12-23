import type {
  DENSITIES,
  FONTS,
  RADII,
  THEMES,
} from "@handoff/backend/convex/preferenceFields";

// Theme preset manifest (DESIGN.md "Themes"). The colours live in styles.css
// (`[data-theme]` blocks); this file only holds what JS needs: each preset's
// default font / radius / density, supported modes, and the app-bg hex used
// for <meta name="theme-color">.

export {
  FONTS,
  RADII,
  THEMES,
} from "@handoff/backend/convex/preferenceFields";

export type ThemeId = (typeof THEMES)[number];
export type RadiusId = (typeof RADII)[number];
export type FontId = (typeof FONTS)[number];
type Density = (typeof DENSITIES)[number];
export type Mode = "light" | "dark";

export interface ThemePreset {
  /** Browser UI colour (`--app-bg`) per supported mode. */
  appBg: Partial<Record<Mode, string>>;
  density: Density;
  font: FontId;
  id: ThemeId;
  /** Dark-only presets list only "dark": the mode toggle is disabled. */
  modes: readonly Mode[];
  name: string;
  /** `--primary` hex per supported mode (accent "Theme" swatch). */
  primary: Partial<Record<Mode, string>>;
  radius: RadiusId;
  tagline: string;
}

const BOTH: readonly Mode[] = ["light", "dark"];
const DARK_ONLY: readonly Mode[] = ["dark"];

export const THEME_PRESETS: Record<ThemeId, ThemePreset> = {
  handoff: {
    id: "handoff",
    name: "Handoff",
    tagline: "Warm stone neutrals, black and one orange.",
    modes: BOTH,
    font: "geist",
    radius: "default",
    density: "comfortable",
    appBg: { light: "#fbfaf8", dark: "#1a1a19" },
    primary: { light: "#1d1c1a", dark: "#eceae5" },
  },
  graphite: {
    id: "graphite",
    name: "Graphite",
    tagline: "Zero-chroma black on white, sharp corners.",
    modes: BOTH,
    font: "inter",
    radius: "sharp",
    density: "comfortable",
    appBg: { light: "#fafafa", dark: "#030303" },
    primary: { light: "#0f0f0f", dark: "#f2f2f2" },
  },
  paper: {
    id: "paper",
    name: "Paper",
    tagline: "Warm stock and ink, humanist type.",
    modes: BOTH,
    font: "plex",
    radius: "soft",
    density: "comfortable",
    appBg: { light: "#f4f0e7", dark: "#16120d" },
    primary: { light: "#8e402d", dark: "#e7a875" },
  },
  contrast: {
    id: "contrast",
    name: "High contrast",
    tagline: "AAA text, strong borders, saturated states.",
    modes: BOTH,
    font: "public-sans",
    radius: "sharp",
    density: "comfortable",
    appBg: { light: "#ffffff", dark: "#000000" },
    primary: { light: "#033ba6", dark: "#86caff" },
  },
  cloud: {
    id: "cloud",
    name: "Cloud",
    tagline: "Soft, rounded and airy.",
    modes: BOTH,
    font: "manrope",
    radius: "soft",
    density: "comfortable",
    appBg: { light: "#eff4f9", dark: "#12161d" },
    primary: { light: "#3a6cce", dark: "#81aaf7" },
  },
  midnight: {
    id: "midnight",
    name: "Midnight",
    tagline: "Blue-black, focused.",
    modes: DARK_ONLY,
    font: "geist",
    radius: "default",
    density: "comfortable",
    appBg: { dark: "#060911" },
    primary: { dark: "#8a93fa" },
  },
  terminal: {
    id: "terminal",
    name: "Terminal",
    tagline: "Monospace everywhere, phosphor green.",
    modes: DARK_ONLY,
    font: "jetbrains",
    radius: "none",
    density: "compact",
    appBg: { dark: "#050605" },
    primary: { dark: "#61dc6b" },
  },
};

export const DEFAULT_THEME: ThemeId = "handoff";

export const isDarkOnly = (theme: ThemeId) =>
  !THEME_PRESETS[theme].modes.includes("light");

export const fontLabel: Record<FontId, string> = {
  geist: "Geist",
  inter: "Inter",
  plex: "IBM Plex Sans",
  "public-sans": "Public Sans",
  manrope: "Manrope",
  jetbrains: "JetBrains Mono",
  system: "System",
};

export const radiusLabel: Record<RadiusId, string> = {
  none: "None",
  sharp: "Sharp",
  default: "Default",
  soft: "Soft",
};
