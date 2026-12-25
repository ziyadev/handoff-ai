/**
 * Real-window smoke test of the desktop app (Linux): starts the built Tauri
 * app through tauri-driver (WebDriver over WebKitWebDriver) with a fresh
 * HOME / data dir, and checks what only a real window can show:
 *
 * - the loading page can call its host commands (capabilities/default.json),
 * - the window leaves the loading page for the web app on 127.0.0.1:14000,
 * - the web app can call the update commands (capabilities/app-updates.json),
 *   the webview zoom and the title-bar maximize (desktop-window.json), and is
 *   refused the loading page's host commands,
 * - `<html data-desktop>` is set and the default zoom is applied,
 * - the quick prompt (Alt+Space, the same path as a tray double click) opens
 *   from a cold start on `/quick`, signed in, with the palette's input and no
 *   sign-in page, and Esc hides it again,
 * - closing the main window (its own close button) hides it to the tray
 *   instead of quitting,
 * - the shell logged no IPC permission or window-state errors.
 *
 * A wrong capability leaves every user on the loading page, so this runs in
 * CI (.github/workflows/desktop-e2e.yml). Needs a display (xvfb-run),
 * `tauri-driver`, `WebKitWebDriver` (apt: webkit2gtk-driver), `xdotool` (the
 * global shortcut is a real key press) and `import` (ImageMagick, optional:
 * a screenshot of the quick prompt), and the app
 * built with `bun run build:resources` and `bunx tauri build --debug
 * --no-bundle` in apps/desktop.
 *
 * Run: xvfb-run -a bun apps/desktop/e2e/window-smoke.ts
 * Env: E2E_APP (the app binary), E2E_OUT (logs), TAURI_DRIVER (its path).
 */
import { spawn, spawnSync } from "node:child_process";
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
/** First start: the Convex backend starts and the functions are pushed. */
const APP_TIMEOUT_MS = 240_000;
const DRIVER_TIMEOUT_MS = 30_000;
const POLL_MS = 500;
const ZOOM_STORAGE_KEY = "handoff:desktop-zoom";
const ZOOM_TOLERANCE = 0.03;
const TEST_ZOOM = 1.5;
const DEFAULT_ZOOM_PATTERN = /const DEFAULT_ZOOM = (?<zoom>[\d.]+);/u;
/** The quick prompt window's title (src-tauri/src/quick.rs). */
const QUICK_TITLE = "Handoff quick prompt";
const QUICK_TIMEOUT_MS = 30_000;
/** Text of a sign-in page: never in the quick prompt. */
const SIGN_IN_TEXT = /sign in/iu;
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

/** Runs an X11 tool (xdotool, import) on the test's display. */
const x11 = (command: string, args: string[]): string => {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.error) {
    fail(`${command}: ${result.error.message}`);
  }
  return result.stdout ?? "";
};

/** Whether the quick prompt window is mapped (shown) on the display. */
const quickVisible = (): boolean =>
  x11("xdotool", ["search", "--onlyvisible", "--name", QUICK_TITLE]).trim()
    .length > 0;

/** Alt+Space: the global shortcut, which opens it like a tray double click. */
const pressShortcut = () => {
  x11("xdotool", ["key", "alt+space"]);
};

/** The loading page shows a host error: stop waiting and say why. */
const failOnHostError = async () => {
  const state = await run(
    "return await window.__TAURI__?.core.invoke('host_state');"
  );
  const error = (state.value as { error?: string | null } | undefined)?.error;
  if (error) {
    throw new FatalError(`the host failed: ${error}`);
  }
};

/**
 * The quick prompt (src-tauri/src/quick.rs), opened by its shortcut as early
 * as possible: it shows only once its page is ready and signed in. Leaves the
 * session on the quick window.
 */
const checkQuickPrompt = async (mainHandle: string) => {
  pressShortcut();
  await waitFor("the quick prompt to show", QUICK_TIMEOUT_MS, () => {
    if (quickVisible()) {
      return Promise.resolve(true);
    }
    // Asked before the page was ready: it may have brought the main window
    // up instead. Ask again until it shows.
    pressShortcut();
    return Promise.resolve(undefined);
  });
  const quickHandle = await waitFor(
    "the quick prompt window",
    QUICK_TIMEOUT_MS,
    async () => {
      const handles = (await webdriver(
        "GET",
        `/session/${session}/window/handles`
      )) as string[];
      return handles.find((handle) => handle !== mainHandle);
    }
  );
  await webdriver("POST", `/session/${session}/window`, {
    handle: quickHandle,
  });
  const quickUrl = await currentUrl();
  if (!quickUrl.startsWith(`${APP_ORIGIN}/quick`)) {
    fail(`the quick window is on ${quickUrl}, not /quick`);
  }
  const quickPage = (
    await run(`return {
      prompt: document.querySelector('[data-quick-prompt]') !== null,
      input: document.querySelector('[data-quick-prompt] input') !== null,
      text: document.body.innerText,
    };`)
  ).value as { prompt: boolean; input: boolean; text: string } | undefined;
  if (!(quickPage?.prompt && quickPage.input)) {
    fail(
      `the quick prompt shows no palette input: ${JSON.stringify(quickPage)}`
    );
  }
  if (SIGN_IN_TEXT.test(quickPage?.text ?? "")) {
    fail(`the quick prompt shows a sign-in page: ${quickPage?.text}`);
  }
  step(`quick prompt shown on ${quickUrl}, palette input, signed in`);
  // Still shown a moment later: no blur closed it.
  await sleep(1500);
  if (!quickVisible()) {
    fail("the quick prompt hid itself right after showing");
  }
  if (spawnSync("import", ["-version"]).status === 0) {
    x11("import", ["-window", "root", join(OUT, "quick-prompt.png")]);
    step(`screenshot: ${join(OUT, "quick-prompt.png")}`);
  }
  x11("xdotool", ["key", "Escape"]);
  await waitFor("Esc to hide the quick prompt", 10_000, () =>
    Promise.resolve(quickVisible() ? undefined : true)
  );
  step("Esc hides the quick prompt");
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

  // The loading page (tauri://localhost) and its host commands.
  const first = await currentUrl();
  if (first.startsWith(APP_ORIGIN)) {
    step("already on the web app, loading page not seen");
  } else {
    const state = await run(
      "return await window.__TAURI__.core.invoke('host_state');"
    );
    if (!state.ok) {
      fail(`loading page: host_state refused: ${state.error}`);
    }
    step(`loading page ${first}: host_state ${JSON.stringify(state.value)}`);
  }

  const appUrl = await waitFor("the web app", APP_TIMEOUT_MS, async () => {
    const url = await currentUrl();
    if (url.startsWith(APP_ORIGIN)) {
      return url;
    }
    await failOnHostError();
  });
  step(`web app: ${appUrl}`);

  // The quick prompt from a cold start: asked for as soon as the web app is
  // up, before or while the main window signs in.
  const mainHandle = String(
    await webdriver("GET", `/session/${session}/window`)
  );
  await checkQuickPrompt(mainHandle);
  await webdriver("POST", `/session/${session}/window`, { handle: mainHandle });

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

  // The loading page's commands stay off limits to the web app.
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

  // The caption close button (plugin:window|close) hides to the tray.
  const closed = await invoke("plugin:window|close");
  if (!closed.ok) {
    fail(`plugin:window|close refused: ${closed.error}`);
  }
  await sleep(1000);
  const left = (await webdriver(
    "GET",
    `/session/${session}/window/handles`
  )) as string[];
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
