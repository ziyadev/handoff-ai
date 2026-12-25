import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { DESKTOP_ZOOM, desktopInitScript } from "../src/lib/desktop-shell.ts";

const SAVED_ZOOM_KEY = "handoff:desktop-zoom";

/** Runs the init script in a page with `saved` as an earlier version's zoom. */
const launch = (saved: string | null) => {
  const storage = new Map<string, string>();
  if (saved !== null) {
    storage.set(SAVED_ZOOM_KEY, saved);
  }
  const calls: { args: unknown; command: string }[] = [];
  const documentElement = { dataset: {} as Record<string, string> };
  const window = {
    __TAURI_INTERNALS__: {
      invoke: (command: string, args: unknown) => {
        calls.push({ args, command });
        return Promise.resolve();
      },
    },
  };
  runInNewContext(desktopInitScript, {
    document: { documentElement },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => storage.delete(key),
    },
    navigator: { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" },
    window,
  });
  return { calls, documentElement, storage };
};

test("the desktop app opens at its one fixed zoom level, 110%", () => {
  expect(DESKTOP_ZOOM).toBe(1.1);
  const { calls, documentElement } = launch(null);
  expect(documentElement.dataset.desktop).toBe("linux");
  expect(calls).toEqual([
    { args: { value: 1.1 }, command: "plugin:webview|set_webview_zoom" },
  ]);
});

test("a zoom level an earlier version saved is reset and forgotten", () => {
  const { calls, storage } = launch("1.5");
  expect(calls.map((call) => call.args)).toEqual([{ value: 1.1 }]);
  expect(storage.has(SAVED_ZOOM_KEY)).toBe(false);
});
