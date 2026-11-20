import type { ITheme } from "@xterm/xterm";

// xterm.js paints on a canvas / DOM with its own colour parser, so it can't
// read `var(--token)` or OKLCH. Resolve each app token on a probe element
// inside the terminal (so `[data-theme]` subtrees and accent overrides apply),
// then normalise the computed colour to rgba() through a 1×1 canvas.

/** xterm theme slot → CSS colour expression in app tokens (DESIGN.md §2). */
type ColorSlot = Exclude<keyof ITheme, "extendedAnsi">;

const THEME_TOKENS: Partial<Record<ColorSlot, string>> = {
  background: "var(--sunken)",
  foreground: "var(--foreground)",
  cursor: "var(--brand)",
  cursorAccent: "var(--sunken)",
  selectionBackground: "color-mix(in oklch, var(--brand) 24%, transparent)",
  selectionInactiveBackground:
    "color-mix(in oklch, var(--fg-3) 18%, transparent)",
  scrollbarSliderBackground:
    "color-mix(in oklch, var(--border-strong) 70%, transparent)",
  scrollbarSliderHoverBackground: "var(--border-strong)",
  scrollbarSliderActiveBackground: "var(--fg-4)",
  black: "var(--fg-4)",
  red: "var(--red)",
  green: "var(--green)",
  yellow: "var(--amber)",
  blue: "var(--blue)",
  magenta: "var(--violet)",
  cyan: "var(--teal)",
  white: "var(--fg-2)",
  brightBlack: "var(--fg-3)",
  brightRed: "var(--red)",
  brightGreen: "var(--green)",
  brightYellow: "var(--amber)",
  brightBlue: "var(--blue)",
  brightMagenta: "var(--violet)",
  brightCyan: "var(--teal)",
  brightWhite: "var(--foreground)",
};

const toRgba = (
  context: CanvasRenderingContext2D,
  cssColor: string
): string | undefined => {
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = "#00000000";
  context.fillStyle = cssColor;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  if (
    r === undefined ||
    g === undefined ||
    b === undefined ||
    a === undefined
  ) {
    return;
  }
  return a === 255
    ? `rgb(${r}, ${g}, ${b})`
    : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
};

/** Reads the app's current tokens into an xterm theme. */
export const resolveTerminalTheme = (host: HTMLElement): ITheme => {
  const probe = document.createElement("span");
  probe.style.display = "none";
  host.append(probe);
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const theme: ITheme = {};
  try {
    for (const [slot, expression] of Object.entries(THEME_TOKENS)) {
      probe.style.color = expression;
      const computed = getComputedStyle(probe).color;
      const value = context ? toRgba(context, computed) : computed;
      if (value) {
        theme[slot as ColorSlot] = value;
      }
    }
  } finally {
    probe.remove();
  }
  return theme;
};

/** Attributes on <html> that change colours or fonts (lib/theme.ts, lib/appearance.ts). */
export const APPEARANCE_ATTRIBUTES = [
  "class",
  "style",
  "data-theme",
  "data-accent",
  "data-font",
];
