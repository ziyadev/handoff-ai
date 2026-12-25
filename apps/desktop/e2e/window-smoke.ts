/**
 * Real-window smoke test of the desktop app (Linux): starts the built Tauri
 * app through tauri-driver (WebDriver over WebKitWebDriver) with a fresh
 * HOME / data dir, and checks what only a real window can show:
 *
 * - the launch opens the small splash first (src-tauri/src/startup.rs), and
 *   the splash can call its host commands (capabilities/default.json),
 * - a fresh computer then gets the onboarding window on `/onboarding`
 *   (capabilities/onboarding.json), smaller than the main window, and the
 *   splash is gone; going through its steps saves it, and
 *   `finish_onboarding` replaces it with the main window, on Home,
 * - the main window is on the web app on 127.0.0.1:14000,
 * - the web app can call the update commands (capabilities/app-updates.json),
 *   the webview zoom and the title-bar maximize (desktop-window.json), and is
 *   refused the loading page's host commands,
 * - `<html data-desktop>` is set and the default zoom is applied,
 * - the hidden quick prompt window is built on `/quick` and shows the prompt,
 * - closing the main window (its own close button) hides it to the tray
 *   instead of quitting,
 * - the shell logged no IPC permission or window-state errors.
 *
 * A wrong capability leaves every user on the splash, so this runs in
 * CI (.github/workflows/desktop-e2e.yml). Needs a display (xvfb-run),
 * `tauri-driver` and `WebKitWebDriver` (apt: webkit2gtk-driver), and the app
 * built with `bun run build:resources` and `bunx tauri build --debug
 * --no-bundle` in apps/desktop.
 *
 * Run: xvfb-run -a -s "-screen 0 1600x1000x24" bun apps/desktop/e2e/window-smoke.ts
 * Env: E2E_APP (the app binary), E2E_OUT (logs and a screenshot of each
 * window), TAURI_DRIVER (its path).
 *
 * The fresh data dir is a fresh install: the host's real `onboarding:status`
 * check (apps/desktop/host/src/onboarding.ts) decides the onboarding window.
 */
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const DESKTOP = resolve(import.meta.dirname, "..");
const APP =
  process.env.E2E_APP ??
  join(DESKTOP, "src-tauri", "target", "debug", "handoff-desktop");
const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-window-"));
const TAURI_DRIVER =
  process.env.TAURI_DRIVER ?? join(homedir(), ".cargo", "bin", "tauri-driver");
const DRIVER_PORT = 4444;
const DRIVER = `http://127.0.0.1:${DRIVER_PORT}`;
const APP_ORIGIN = "http://127.0.0.1:14000";
const ONBOARDING_PATH = "/onboarding";
/** The splash and onboarding windows (src-tauri/src/startup.rs), in px at scale 1. */
const SPLASH_MAX = { width: 340, height: 400 };
const ONBOARDING_SIZE = { width: 440, height: 600 };
const SIZE_TOLERANCE = 24;
/** First start: the Convex backend starts and the functions are pushed. */
const APP_TIMEOUT_MS = 240_000;
const DRIVER_TIMEOUT_MS = 30_000;
const POLL_MS = 500;
const ZOOM_STORAGE_KEY = "handoff:desktop-zoom";
const ZOOM_TOLERANCE = 0.03;
const TEST_ZOOM = 1.5;
const DEFAULT_ZOOM_PATTERN = /const DEFAULT_ZOOM = (?<zoom>[\d.]+);/u;
/** Shell output that means a capability or the window-state plugin broke. */
const BAD_LOG_PATTERN =
  /not allowed|denied|permission|window[-_]state|panicked/iu;

/** The default zoom the web app applies (apps/web/src/lib/desktop-shell.ts). */
const expectedDefaultZoom = (): number => {
  const source = readFileSync(
    join(DESKTOP, "..", "web", "src", "lib", "desktop-shell.ts"),
    "utf8"
  );
  const match = DEFAULT_ZOOM_PATTERN.exec(source);
  if (!match?.groups?.zoom) {
    throw new Error("DEFAULT_ZOOM not found in desktop-shell.ts");
  }
  return Number(match.groups.zoom);
};

const step = (text: string) => {
  process.stdout.write(`▶ ${text}\n`);
};

const sleep = (ms: number) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

const fail = (message: string): never => {
  throw new Error(message);
};

/** Stops a `waitFor` at once instead of being retried. */
class FatalError extends Error {}

// ---- isolated computer ----------------------------------------------------
const home = join(OUT, "home");
for (const dir of ["", ".config", ".local/share", ".cache"]) {
  mkdirSync(join(home, dir), { recursive: true });
}
const dataDir = join(home, ".local", "share", "ai.handoff.desktop");
const driverLog: string[] = [];

if (!existsSync(APP)) {
  fail(
    `${APP} is missing: build it with \`bunx tauri build --debug --no-bundle\` in apps/desktop.`
  );
}

const driver = spawn(TAURI_DRIVER, ["--port", String(DRIVER_PORT)], {
  env: {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_CACHE_HOME: join(home, ".cache"),
  },
  stdio: ["ignore", "pipe", "pipe"],
  // Its own process group: the end of the test stops WebKitWebDriver and the
  // app with it.
  detached: true,
});
const remember = (chunk: Buffer) => {
  const text = chunk.toString();
  driverLog.push(text);
  process.stdout.write(text.replace(/^/gmu, "  │ "));
};
driver.stdout.on("data", remember);
driver.stderr.on("data", remember);

// ---- WebDriver --------------------------------------------------------------
interface WebDriverReply {
  value: unknown;
}

const webdriver = async (
  method: string,
  path: string,
  body?: unknown
): Promise<unknown> => {
  const response = await fetch(`${DRIVER}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const reply = (await response.json()) as WebDriverReply;
  if (!response.ok) {
    fail(`${method} ${path}: ${JSON.stringify(reply.value)}`);
  }
  return reply.value;
};

const waitFor = async <T>(
  what: string,
  timeoutMs: number,
  probe: () => Promise<T | undefined>,
  deadline = Date.now() + timeoutMs,
  lastError?: unknown
): Promise<T> => {
  if (Date.now() > deadline) {
    return fail(
      `Timed out waiting for ${what}. Last error: ${String(lastError)}`
    );
  }
  let error = lastError;
  try {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
  } catch (caught) {
    if (caught instanceof FatalError) {
      throw caught;
    }
    error = caught;
  }
  await sleep(POLL_MS);
  return waitFor(what, timeoutMs, probe, deadline, error);
};

let session = "";

/**
 * Runs `script` (a function body that returns a promise) in the window and
 * returns `{ ok, value }` or `{ ok: false, error }` (an IPC rejection).
 */
const run = async (
  script: string,
  args: unknown[] = []
): Promise<{ ok: boolean; value?: unknown; error?: string }> =>
  (await webdriver("POST", `/session/${session}/execute/async`, {
    script: `const done = arguments[arguments.length - 1];
      Promise.resolve().then(() => (async (...args) => { ${script} })(...Array.from(arguments).slice(0, -1)))
        .then((value) => done({ ok: true, value }), (error) => done({ ok: false, error: String(error) }));`,
    args,
  })) as { ok: boolean; value?: unknown; error?: string };

const invoke = (command: string, args: Record<string, unknown> = {}) =>
  run("return await window.__TAURI_INTERNALS__.invoke(args[0], args[1]);", [
    command,
    args,
  ]);

const currentUrl = async () =>
  String(await webdriver("GET", `/session/${session}/url`));

/** CSS pixels per window pixel: the webview's zoom level (scale 1 on xvfb). */
const measuredZoom = async (): Promise<number> => {
  const rect = (await webdriver("GET", `/session/${session}/window/rect`)) as {
    width: number;
  };
  const inner = await run("return window.innerWidth;");
  return rect.width / Number(inner.value);
};

const expectZoom = async (expected: number, what: string) => {
  const zoom = await waitFor(`zoom ${expected} (${what})`, 10_000, async () => {
    const value = await measuredZoom();
    return Math.abs(value - expected) < ZOOM_TOLERANCE ? value : undefined;
  });
  step(`${what}: zoom ${zoom.toFixed(2)}`);
};

/** The splash shows a host error: stop waiting and say why. */
const failOnHostError = async () => {
  const state = await run(
    "return await window.__TAURI__?.core.invoke('host_state');"
  );
  const error = (state.value as { error?: string | null } | undefined)?.error;
  if (error) {
    throw new FatalError(`the host failed: ${error}`);
  }
};

interface Rect {
  height: number;
  width: number;
  x: number;
  y: number;
}

const windowRect = async () =>
  (await webdriver("GET", `/session/${session}/window/rect`)) as Rect;

const handles = async () =>
  (await webdriver("GET", `/session/${session}/window/handles`)) as string[];

const switchTo = (handle: string) =>
  webdriver("POST", `/session/${session}/window`, { handle });

/** A screenshot of the current window's page, for people to look at. */
const screenshot = async (name: string) => {
  const shot = (await webdriver(
    "GET",
    `/session/${session}/screenshot`
  )) as string;
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(shot, "base64"));
};

/** The first window (other than `except`) whose URL passes `test`. */
const findWindow = async (
  test: (url: string) => boolean,
  except: string[] = []
): Promise<string | undefined> => {
  for (const handle of await handles()) {
    if (except.includes(handle)) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: one window at a time, the driver has one current window
    await switchTo(handle);
    if (test(await currentUrl())) {
      return handle;
    }
  }
};

const near = (value: number, expected: number) =>
  Math.abs(value - expected) <= SIZE_TOLERANCE;

/** The splash: small, on the local page, with its host commands. */
const checkSplash = async (): Promise<string> => {
  const splash = String(await webdriver("GET", `/session/${session}/window`));
  const url = await currentUrl();
  if (url.startsWith(APP_ORIGIN)) {
    fail(`the first window is the web app (${url}), not the splash`);
  }
  const rect = await windowRect();
  if (rect.width > SPLASH_MAX.width || rect.height > SPLASH_MAX.height) {
    fail(`the splash is ${rect.width}x${rect.height}, not a small window`);
  }
  const state = await run(
    "return await window.__TAURI__.core.invoke('host_state');"
  );
  if (!state.ok) {
    fail(`splash: host_state refused: ${state.error}`);
  }
  await screenshot("1-splash");
  const { status } = state.value as { status?: string | null };
  step(`splash ${url}, ${rect.width}x${rect.height}: ${status ?? "starting"}`);
  return splash;
};

/**
 * Goes through the onboarding page like a person: Welcome, a name, Skip the
 * agent (saves it: `onboarding.complete`), then waits for the last step.
 */
const completeOnboarding = async () => {
  const result = await run(`
    const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
    const until = async (what, probe) => {
      for (let tries = 0; tries < 150; tries += 1) {
        const value = probe();
        if (value) return value;
        await sleep(200);
      }
      throw new Error("timed out waiting for " + what);
    };
    const form = () => document.querySelector("[data-onboarding] form");
    const byText = (text) =>
      [...document.querySelectorAll("[data-onboarding] button, [data-onboarding] h1")]
        .find((node) => node.textContent.trim().startsWith(text));
    (await until("the welcome step", form)).requestSubmit();
    const name = await until("the name field", () =>
      document.querySelector('[data-onboarding] input[autocomplete="name"]'));
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setValue.call(name, "Smoke Test");
    name.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(300);
    form().requestSubmit();
    (await until("the agent step", () => byText("Skip"))).click();
    await until("the last step", () => byText("You're all set"));
    return true;
  `);
  if (!result.ok) {
    fail(`onboarding didn't complete: ${result.error}`);
  }
};

/** The onboarding window on a fresh computer; finishing it opens the main window. */
const runOnboarding = async (splash: string): Promise<void> => {
  const onboarding = await waitFor(
    "the onboarding window",
    APP_TIMEOUT_MS,
    async () => {
      const found = await findWindow((url) =>
        url.startsWith(`${APP_ORIGIN}${ONBOARDING_PATH}`)
      );
      if (found) {
        return found;
      }
      const all = await handles();
      if (all.includes(splash)) {
        await switchTo(splash);
        await failOnHostError();
      }
    }
  );
  const rect = await windowRect();
  if (
    !(
      near(rect.width, ONBOARDING_SIZE.width) &&
      near(rect.height, ONBOARDING_SIZE.height)
    )
  ) {
    fail(`the onboarding window is ${rect.width}x${rect.height}`);
  }
  step(
    `onboarding window on ${await currentUrl()}, ${rect.width}x${rect.height}`
  );

  const ready = await invoke("onboarding_window_ready");
  if (!ready.ok) {
    fail(`onboarding_window_ready refused: ${ready.error}`);
  }
  const hostState = await invoke("host_state");
  if (hostState.ok) {
    fail("the onboarding window may call host_state: capabilities leak");
  }
  const updates = await invoke("update_status");
  if (updates.ok) {
    fail("the onboarding window may call update_status: capabilities leak");
  }
  step("onboarding window: its commands allowed, the others refused");
  await waitFor("the splash to close", 15_000, async () =>
    (await handles()).includes(splash) ? undefined : true
  );
  step("the splash closed");
  await sleep(1500);
  await screenshot("2-onboarding");
  await completeOnboarding();
  step("onboarding completed through its steps (name, agent)");
  await screenshot("3-onboarding-done");

  // The command closes the window it was called from, so its answer can be
  // lost with it; a refusal comes back right away, before anything closes.
  const finished = await invoke("finish_onboarding").catch(() => ({
    ok: true,
    error: undefined,
  }));
  if (!finished.ok) {
    fail(`finish_onboarding refused: ${finished.error}`);
  }
  await waitFor("the onboarding window to close", 15_000, async () =>
    (await handles()).includes(onboarding) ? undefined : true
  );
  step("finish_onboarding: the onboarding window closed");
};

const main = async () => {
  step(`app ${APP}, logs and data in ${OUT}`);
  await waitFor("tauri-driver", DRIVER_TIMEOUT_MS, async () => {
    const response = await fetch(`${DRIVER}/status`);
    return response.ok ? true : undefined;
  });

  const created = (await webdriver("POST", "/session", {
    capabilities: {
      alwaysMatch: { "tauri:options": { application: APP } },
    },
  })) as { sessionId: string };
  session = created.sessionId;
  step("window open");

  const splash = await checkSplash();
  await runOnboarding(splash);

  const mainHandle = await waitFor("the main window", 60_000, async () =>
    findWindow(
      (url) =>
        url.startsWith(APP_ORIGIN) &&
        !url.startsWith(`${APP_ORIGIN}/quick`) &&
        !url.startsWith(`${APP_ORIGIN}/api/`)
    )
  );
  // Onboarding is done: the main window lands Home, not back on /onboarding.
  const appUrl = await waitFor("the main window on Home", 60_000, async () => {
    const url = await currentUrl();
    return url.startsWith(`${APP_ORIGIN}/dashboard`) ? url : undefined;
  });
  const mainRect = await windowRect();
  step(`main window: ${appUrl}, ${mainRect.width}x${mainRect.height}`);

  const desktop = await waitFor("<html data-desktop>", 60_000, async () => {
    const reply = await run(
      "return document.readyState === 'complete' ? document.documentElement.dataset.desktop ?? null : null;"
    );
    return reply.value ? String(reply.value) : undefined;
  });
  if (desktop !== "linux") {
    fail(`data-desktop is "${desktop}", expected "linux"`);
  }
  step(`data-desktop="${desktop}"`);

  // Update commands (capabilities/app-updates.json).
  const status = await invoke("update_status");
  const reply = status.value as {
    currentVersion?: string;
    status?: { state?: string };
  } | null;
  if (!(status.ok && reply?.currentVersion && reply.status?.state)) {
    fail(`update_status: ${JSON.stringify(status)}`);
  }
  step(
    `update_status: ${reply?.currentVersion}, ${reply?.status?.state ?? "?"}`
  );

  await sleep(1500);
  await screenshot("3-main");

  // The splash's commands stay off limits to the web app.
  const refused = await invoke("host_state");
  if (refused.ok) {
    fail("the web app may call host_state: capabilities/default.json leaks");
  }
  step(`host_state from the web app refused: ${refused.error}`);

  // Zoom (desktop-window.json): the default level, then a change.
  const saved = await run("return localStorage.getItem(args[0]);", [
    ZOOM_STORAGE_KEY,
  ]);
  if (saved.value !== null) {
    fail(`fresh profile has a saved zoom: ${String(saved.value)}`);
  }
  await expectZoom(expectedDefaultZoom(), "default (nothing saved)");
  const zoomed = await invoke("plugin:webview|set_webview_zoom", {
    value: TEST_ZOOM,
  });
  if (!zoomed.ok) {
    fail(`set_webview_zoom refused: ${zoomed.error}`);
  }
  await expectZoom(TEST_ZOOM, "set_webview_zoom");
  await invoke("plugin:webview|set_webview_zoom", {
    value: expectedDefaultZoom(),
  });

  // Title-bar double click (desktop-window.json): maximize and back.
  const maximized = await invoke("plugin:window|internal_toggle_maximize");
  const restored = await invoke("plugin:window|internal_toggle_maximize");
  if (!(maximized.ok && restored.ok)) {
    fail(
      `internal_toggle_maximize refused: ${maximized.error ?? restored.error}`
    );
  }
  step("internal_toggle_maximize allowed");

  // The quick prompt window (src-tauri/src/quick.rs), preloaded hidden.
  const quickHandle = await waitFor(
    "the quick prompt window",
    60_000,
    async () => (await handles()).find((handle) => handle !== mainHandle)
  );
  await webdriver("POST", `/session/${session}/window`, {
    handle: quickHandle,
  });
  const quickUrl = await currentUrl();
  if (!quickUrl.startsWith(`${APP_ORIGIN}/quick`)) {
    fail(`the quick window is on ${quickUrl}, not /quick`);
  }
  await waitFor("the quick prompt", 60_000, async () => {
    const shown = await run(
      "return document.querySelector('[data-quick-prompt]') !== null || null;"
    );
    return shown.value ? true : undefined;
  });
  step(`quick prompt window on ${quickUrl}`);
  await webdriver("POST", `/session/${session}/window`, { handle: mainHandle });

  // The caption close button (plugin:window|close) hides to the tray.
  const closed = await invoke("plugin:window|close");
  if (!closed.ok) {
    fail(`plugin:window|close refused: ${closed.error}`);
  }
  await sleep(1000);
  const left = await handles();
  if (!left.includes(mainHandle)) {
    fail("closing the window quit the app instead of hiding it to the tray");
  }
  step("close hides the window, the app keeps running");

  await webdriver("DELETE", `/session/${session}`);
  session = "";
  const log = driverLog.join("");
  const bad = log.split("\n").filter((line) => BAD_LOG_PATTERN.test(line));
  if (bad.length > 0) {
    fail(`shell logged errors:\n${bad.join("\n")}`);
  }
  step(`passed (app data: ${dataDir})`);
};

try {
  await main();
} catch (error) {
  process.stdout.write(`\n✗ ${(error as Error).message}\n`);
  if (session) {
    try {
      const shot = (await webdriver(
        "GET",
        `/session/${session}/screenshot`
      )) as string;
      writeFileSync(join(OUT, "window.png"), Buffer.from(shot, "base64"));
    } catch {
      // No screenshot: the window is already gone.
    }
    await webdriver("DELETE", `/session/${session}`).catch(() => undefined);
  }
  process.exitCode = 1;
} finally {
  writeFileSync(join(OUT, "tauri-driver.log"), driverLog.join(""));
  if (driver.pid) {
    try {
      process.kill(-driver.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
  // The app's host may still hold the log pipes open while it shuts down.
  process.exit();
}
