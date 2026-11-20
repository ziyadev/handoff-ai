import type { FontId } from "#/lib/themes.ts";

// Self-hosted font pairings (DESIGN.md "Themes" > Fonts). Inter and Geist are imported
// statically in __root.tsx (Inter is the default, no swap). Every other pairing is a
// dynamic import, so Vite splits it into its own CSS chunk that only loads
// when a theme or override uses it.

const loaders: Record<FontId, () => Promise<unknown>> = {
  // Statically imported in __root.tsx.
  geist: () => Promise.resolve(),
  inter: () => Promise.resolve(),
  plex: () =>
    Promise.all([
      import("@fontsource-variable/ibm-plex-sans"),
      import("@fontsource/ibm-plex-mono/400.css"),
      import("@fontsource/ibm-plex-mono/500.css"),
    ]),
  "public-sans": () =>
    Promise.all([
      import("@fontsource-variable/public-sans"),
      import("@fontsource-variable/jetbrains-mono"),
    ]),
  manrope: () =>
    Promise.all([
      import("@fontsource-variable/manrope"),
      import("@fontsource/dm-mono/400.css"),
      import("@fontsource/dm-mono/500.css"),
    ]),
  jetbrains: () => import("@fontsource-variable/jetbrains-mono"),
  system: () => Promise.resolve(),
};

/** The sans face each pairing renders body text with (for `document.fonts`). */
const sansFace: Record<FontId, string | null> = {
  geist: "Geist Variable",
  inter: "Inter Variable",
  plex: "IBM Plex Sans Variable",
  "public-sans": "Public Sans Variable",
  manrope: "Manrope Variable",
  jetbrains: "JetBrains Mono Variable",
  system: null,
};

const pending = new Map<FontId, Promise<void>>();

/**
 * Loads a pairing's CSS and waits for its sans face, so `data-font` can switch
 * in one swap instead of flashing fallback text. Cached per pairing.
 */
export const loadFont = (id: FontId): Promise<void> => {
  const existing = pending.get(id);
  if (existing) {
    return existing;
  }
  const face = sansFace[id];
  const promise = (async () => {
    await loaders[id]();
    if (face && typeof document !== "undefined" && "fonts" in document) {
      await Promise.all([
        document.fonts.load(`400 13px "${face}"`),
        document.fonts.load(`600 13px "${face}"`),
      ]);
    }
  })().catch(() => {
    // Offline or blocked chunk: keep the fallback stack, allow a retry.
    pending.delete(id);
  });
  pending.set(id, promise);
  return promise;
};
