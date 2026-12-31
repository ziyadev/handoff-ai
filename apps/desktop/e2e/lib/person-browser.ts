/**
 * The Browser in the desktop e2e (docs/browser.md): the person's own
 * Chromium with Handoff's extension as the app bundles it
 * (resources/browser-extension), headed under Xvfb, with a profile of its
 * own in the fake home. `google-chrome` on the fake computer's PATH is that
 * browser: Handoff opens its pages (the pairing page, the extensions page)
 * that way, and a running browser takes them into its window.
 *
 * The test looks at the person's tabs over a DevTools port of the test's
 * own (`--remote-debugging-port`); Handoff never uses it: agents reach the
 * browser through the extension only.
 */
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { WEB } from "./host.ts";

export const EXTENSION = join(
  import.meta.dir,
  "..",
  "..",
  "src-tauri",
  "resources",
  "browser-extension"
);
const MINUTE_MS = 60_000;
const START_TRIES = 60;
const START_POLL_MS = 250;
/** The test's own look at the person's tabs (never Handoff's way in). */
const LOOK_PORT = 19_555;

export interface PersonBrowser {
  /** Closes the browser (as the person quitting it). */
  close: () => Promise<void>;
  /** Settings > Connections > Browser: Connect, until "Connected · working". */
  connect: (tab: Page) => Promise<boolean>;
  /** The person's tabs now, for a look (disconnect with `done`). */
  look: () => Promise<{ done: () => Promise<void>; pages: Page[] }>;
  /** Starts the browser on `url` (its window on the screen). */
  open: (url?: string) => Promise<void>;
  /** A screenshot of the person's screen (their browser, its tab strip). */
  shootScreen: (path: string) => boolean;
}

/** Fails at once, saying why, when the e2e can't show the Browser. */
export const requireBrowserScreen = (): string => {
  const display = process.env.DISPLAY ?? "";
  if (!display) {
    throw new Error(
      "Run under a display (xvfb-run): the person's browser is headed."
    );
  }
  if (!existsSync(join(EXTENSION, "manifest.json"))) {
    throw new Error(
      `No bundled extension at ${EXTENSION}: run build:resources.`
    );
  }
  return display;
};

/**
 * The person's browser on the fake computer: writes `google-chrome` into
 * `bin` (Playwright's Chromium, as Playwright starts it: `--no-sandbox`, since
 * CI runners leave Chrome for Testing no sandbox) with its profile in `home`.
 */
export const personBrowser = (input: {
  bin: string;
  home: string;
  scale?: number;
}): PersonBrowser => {
  const display = requireBrowserScreen();
  const profile = join(input.home, ".config", "person-chrome");
  mkdirSync(profile, { recursive: true });
  const command = join(input.bin, "google-chrome");
  writeFileSync(
    command,
    `#!/bin/sh\nexport DISPLAY=${display}\nexport HOME=${input.home}\nexec "${chromium.executablePath()}" --user-data-dir="${profile}" --force-device-scale-factor=${input.scale ?? 2} --no-first-run --no-default-browser-check --no-sandbox "$@"\n`
  );
  chmodSync(command, 0o755);
  let running: ChildProcess | undefined;

  const reachable = async (): Promise<boolean> =>
    await fetch(`http://127.0.0.1:${LOOK_PORT}/json/version`)
      .then((answer) => answer.ok)
      .catch(() => false);

  const open = async (url = "about:blank") => {
    running = spawn(
      command,
      [
        `--load-extension=${EXTENSION}`,
        `--remote-debugging-port=${LOOK_PORT}`,
        "--window-size=1280,800",
        "--window-position=0,0",
        url,
      ],
      { stdio: "ignore" }
    );
    for (let tries = 0; tries < START_TRIES; tries += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: waiting for Chrome.
      if (await reachable()) {
        break;
      }
      await sleep(START_POLL_MS);
    }
    // The extension's service worker starts and finds Handoff.
    await sleep(2000);
  };

  const close = async () => {
    running?.kill("SIGTERM");
    running = undefined;
    for (let tries = 0; tries < START_TRIES; tries += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: waiting for Chrome to go.
      if (!(await reachable())) {
        break;
      }
      await sleep(START_POLL_MS);
    }
    await sleep(1000);
  };

  const look = async () => {
    const browser: Browser = await chromium.connectOverCDP(
      `http://127.0.0.1:${LOOK_PORT}`
    );
    return {
      // Disconnects only; the person's browser stays open.
      done: async () => await browser.close(),
      pages: browser.contexts().flatMap((context) => context.pages()),
    };
  };

  const connect = async (tab: Page): Promise<boolean> => {
    await tab.goto(`${WEB}/settings/connections#browser`);
    const section = tab.locator("#browser");
    await section.waitFor({ timeout: MINUTE_MS });
    await section.scrollIntoViewIfNeeded();
    await section
      .getByRole("button", { name: "Connect", exact: true })
      .click({ timeout: MINUTE_MS });
    return await section
      .getByText("Connected · working")
      .first()
      .waitFor({ timeout: MINUTE_MS })
      .then(() => true)
      .catch(() => false);
  };

  const shootScreen = (path: string): boolean =>
    spawnSync(
      "import",
      ["-display", display, "-window", "root", "-crop", "2560x1600+0+0", path],
      { stdio: "ignore" }
    ).status === 0;

  return { close, connect, look, open, shootScreen };
};

/** A 2x screenshot of one of the person's tabs. */
export const shootPersonTab = async (
  page: Page,
  path: string
): Promise<void> => {
  const session = await page.context().newCDPSession(page);
  const size = (await page.evaluate(() => ({
    height: window.innerHeight,
    width: window.innerWidth,
  }))) as { height: number; width: number };
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: size.width,
    height: size.height,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await page.screenshot({ path });
  await session.send("Emulation.clearDeviceMetricsOverride");
  await session.detach();
};
