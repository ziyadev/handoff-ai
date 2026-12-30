/**
 * What the browser e2e tests (browser-real.ts, browser-jobs.ts) share: the
 * person's way through onboarding and New task, and a look at the Handoff
 * window the agents drive (its DevTools port is in the runtime's
 * state.json), with 2x screenshots of its tabs.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { WEB } from "./host.ts";

export const STEP_TIMEOUT_MS = 240_000;
export const WINDOW = { width: 1280, height: 820 };
const POLL_MS = 250;

/** Polls until `ready` holds; throws after `timeout`. */
export const waitFor = async (
  what: string,
  ready: () => boolean | Promise<boolean>,
  timeout = STEP_TIMEOUT_MS
): Promise<void> => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling until it holds.
    if (await ready()) {
      return;
    }
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** The Handoff window's DevTools port (the runtime's state.json). */
export const windowPort = (dataDir: string): number => {
  const state = JSON.parse(
    readFileSync(join(dataDir, "browser", "state.json"), "utf8")
  ) as { cdpPort?: number };
  if (!state.cdpPort) {
    throw new Error("the Handoff browser has no port yet");
  }
  return state.cdpPort;
};

/** Attaches to the Handoff window (the one the person sees) for a look. */
export const handoffWindow = async (dataDir: string): Promise<Browser> =>
  await chromium.connectOverCDP(`http://127.0.0.1:${windowPort(dataDir)}`);

export const windowPages = (window: Browser): Page[] =>
  window.contexts().flatMap((context) => context.pages());

/** A 2x screenshot of a tab in the Handoff window. */
export const shootTab = async (page: Page, path: string): Promise<void> => {
  const session = await page.context().newCDPSession(page);
  const size = page.viewportSize() ?? WINDOW;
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

/** Through onboarding as a newcomer: name, skip, Claude, open Handoff. */
export const finishOnboarding = async (page: Page): Promise<void> => {
  await page.waitForURL(
    (url) => url.pathname === "/onboarding" || url.pathname === "/dashboard",
    { timeout: STEP_TIMEOUT_MS }
  );
  if (new URL(page.url()).pathname !== "/onboarding") {
    return;
  }
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: 30_000 });
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Your name");
  await name.fill("Dana");
  await page.getByLabel("Email").fill("dana@example.com");
  await name.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Skip" }).click();
  await page
    .getByRole("button", { name: "Use Claude" })
    .click({ timeout: 60_000 });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: 30_000 });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: 30_000,
  });
};

/** Hands off `text` from New task (no folder); resolves on the thread page. */
export const handOff = async (page: Page, text: string): Promise<void> => {
  const field = page.getByLabel("What should get done?");
  await page.goto(`${WEB}/threads/new`, { timeout: STEP_TIMEOUT_MS });
  await field.waitFor({ timeout: 60_000 });
  // A fill before the page hydrates is lost: fill until Hand off turns on.
  for (let left = 10; left > 0; left -= 1) {
    // biome-ignore lint/performance/noAwaitInLoops: retried in order.
    await field.fill(text);
    if (await page.getByRole("button", { name: "Hand off" }).isEnabled()) {
      break;
    }
    await page.waitForTimeout(1000);
  }
  await page.getByRole("button", { name: "Hand off" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/hnd-"), {
    timeout: STEP_TIMEOUT_MS,
  });
};
