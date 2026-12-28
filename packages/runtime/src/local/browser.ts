/**
 * The Handoff browser on the user's computer (docs/browser.md).
 *
 * - A Chrome / Edge window with Handoff's own profile
 *   (`<dataDir>/browser/profile`), started with remote debugging on a fixed
 *   loopback port (`<dataDir>/browser/state.json`). The user logs into sites
 *   there once ("Open Handoff browser"); the profile keeps the logins. No
 *   Chrome or Edge: Playwright's Chromium, installed on request into
 *   `<dataDir>/tools/ms-playwright`.
 * - One Playwright MCP server (`@playwright/mcp`, shipped with the app, run
 *   with the app's bun), HTTP on a loopback port. Handoff picks the browser
 *   itself, nothing to set: the user's own Chrome or Edge, with their
 *   logins, when it already allows remote debugging (it wrote
 *   `DevToolsActivePort` and the port answers; Playwright attaches with
 *   `remote-debugging://chrome`); otherwise the Handoff window above, over
 *   CDP, with Chromium downloaded on the first need when the computer has
 *   no Chrome or Edge. Every agent shares its browser context, so they
 *   share the logins.
 * - `/browser/mcp`: the agents' endpoint. Needs the bearer `browserToken`;
 *   proxies to the MCP server and starts the window before the first tool
 *   call, so a run that never browses never opens one.
 * - `/browser/status|open|install` (service secret): Settings >
 *   Connections > Browser.
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createConnection, createServer } from "node:net";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { BrowserTurn } from "../browser-spec.ts";
import {
  BROWSER_MCP_PATH,
  BROWSER_TOKEN_LABEL,
  browserTurn,
} from "../browser-spec.ts";
import { errorResponse, isAuthorized, readJson } from "../http.ts";

export interface DetectedBrowser {
  /** "Google Chrome", "Microsoft Edge", "Chromium" ... */
  name: string;
  path: string;
}

/** The user's everyday Chrome / Edge: its profile folder and channel. */
export interface OwnBrowser {
  /** Playwright's channel (`remote-debugging://<channel>`). */
  channel: "chrome" | "msedge";
  /** Its user data folder, where it writes `DevToolsActivePort`. */
  dir: string;
  name: string;
}

export interface BrowserStatus {
  /** The browser the Handoff window uses (null: none found yet). */
  browser: DetectedBrowser | null;
  /** Playwright's Chromium is being downloaded. */
  installing: boolean;
  /** Why the last start failed, in plain words. */
  lastError?: string;
  /** Where the Handoff browser keeps its logins. */
  profileDir: string;
  /** The Handoff browser window is open (CDP answers). */
  running: boolean;
  /** Which browser agents use now: the user's own, or the Handoff window. */
  using: "handoff" | "yours";
  /** The user's own browser agents use now ("Google Chrome"), if any. */
  yours: string | null;
}

export interface BrowserServiceOptions {
  dataDir: string;
  /** Overrides the browser lookup (tests: a given Chrome, or none). */
  executablePath?: string | null;
  /**
   * Start the window headless. Default: only on Linux with no display
   * (a server, or a test run), where a window can't open.
   */
  headless?: boolean;
  log?: (message: string) => void;
  /** `@playwright/mcp`'s cli.js (the desktop host passes the bundled one). */
  mcpCli?: string;
  /** Where to look for the user's own browser (tests); this computer's otherwise. */
  ownBrowsers?: readonly OwnBrowser[];
  serviceSecret: string;
}

/**
 * How long a starting window may take to open its debugging port. A first
 * start on a fresh profile (Windows: Defender scans, profile setup) can take
 * well over 20 s.
 */
const CDP_WAIT_MS = 60_000;
const MCP_WAIT_MS = 30_000;
const POLL_MS = 200;
const PROBE_TIMEOUT_MS = 1500;
const CLOSE_WAIT_MS = 5000;
/** How much of chrome.log a failed start logs. */
const LOG_TAIL = 4000;

/** Linux without X11 or Wayland: no screen to show a window on. */
const noDisplay = (): boolean =>
  process.platform === "linux" &&
  !(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
const FIRST_CDP_PORT = 19_222;
const PORT_TRIES = 50;
/** Old screenshots go past this (Playwright MCP's own eviction). */
const OUTPUT_MAX_BYTES = 1024 * 1024 * 1024;
const MAX_URL_LENGTH = 2048;
/** How long a look for the user's own browser stays good. */
const OWN_BROWSER_TTL_MS = 10_000;
const PORT_PROBE_MS = 300;

/** Bearer token agents send to `/browser/mcp`. */
export const browserToken = (serviceSecret: string): string =>
  createHmac("sha256", serviceSecret)
    .update(BROWSER_TOKEN_LABEL)
    .digest("base64url");

const BEARER = /^Bearer\s+/iu;

const cdpUrl = (port: number): string => `http://127.0.0.1:${port}`;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** A text file's content, or "" when it can't be read. */
const readText = (path: string): string => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
};

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * An environment variable, whatever its case: Windows names them
 * `ProgramFiles`, `ProgramFiles(x86)`, `LocalAppData`, and an environment
 * passed as a plain object (not `process.env`) is case-sensitive.
 */
export const envValue = (
  env: NodeJS.ProcessEnv,
  name: string
): string | undefined => {
  const direct = env[name];
  if (direct) {
    return direct;
  }
  const upper = name.toUpperCase();
  const key = Object.keys(env).find((item) => item.toUpperCase() === upper);
  return key ? env[key] || undefined : undefined;
};

const onPath = (names: readonly string[], env: NodeJS.ProcessEnv): string[] =>
  (envValue(env, "PATH") ?? "")
    .split(delimiter)
    .filter(Boolean)
    .flatMap((dir) => names.map((name) => join(dir, name)));

const TRAILING_SLASHES = /[\\/]+$/u;

/**
 * Chrome / Edge / Chromium installs to try, best first: Chrome (most
 * people's), Edge (every Windows has it), then Chromium and Brave.
 */
export const browserCandidates = (
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): DetectedBrowser[] => {
  if (platform === "darwin") {
    const apps = ["/Applications", join(env.HOME ?? "", "Applications")];
    const bundles: [string, string][] = [
      ["Google Chrome", "Google Chrome.app/Contents/MacOS/Google Chrome"],
      ["Microsoft Edge", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
      ["Chromium", "Chromium.app/Contents/MacOS/Chromium"],
      ["Brave", "Brave Browser.app/Contents/MacOS/Brave Browser"],
    ];
    return bundles.flatMap(([name, rel]) =>
      apps.map((dir) => ({ name, path: join(dir, rel) }))
    );
  }
  if (platform === "win32") {
    const roots = [
      envValue(env, "PROGRAMFILES"),
      envValue(env, "PROGRAMFILES(X86)"),
      envValue(env, "LOCALAPPDATA"),
    ]
      .filter((root): root is string => Boolean(root))
      .map((root) => root.replace(TRAILING_SLASHES, ""));
    const installs: [string, string][] = [
      ["Google Chrome", "Google\\Chrome\\Application\\chrome.exe"],
      ["Microsoft Edge", "Microsoft\\Edge\\Application\\msedge.exe"],
      ["Brave", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"],
    ];
    return installs.flatMap(([name, rel]) =>
      roots.map((root) => ({ name, path: `${root}\\${rel}` }))
    );
  }
  const linux: [string, string[]][] = [
    ["Google Chrome", ["google-chrome", "google-chrome-stable"]],
    ["Microsoft Edge", ["microsoft-edge", "microsoft-edge-stable"]],
    ["Chromium", ["chromium", "chromium-browser"]],
    ["Brave", ["brave-browser"]],
  ];
  return linux.flatMap(([name, bins]) =>
    onPath(bins, env).map((path) => ({ name, path }))
  );
};

/**
 * The user's everyday Chrome and Edge profile folders, best first (the same
 * places Playwright's `remote-debugging://` looks).
 */
export const ownBrowserDirs = (
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string
): OwnBrowser[] => {
  if (platform === "darwin") {
    const support = join(home, "Library", "Application Support");
    return [
      {
        name: "Google Chrome",
        channel: "chrome",
        dir: join(support, "Google", "Chrome"),
      },
      {
        name: "Microsoft Edge",
        channel: "msedge",
        dir: join(support, "Microsoft Edge"),
      },
    ];
  }
  if (platform === "win32") {
    const local =
      envValue(env, "LOCALAPPDATA") ?? join(home, "AppData", "Local");
    return [
      {
        name: "Google Chrome",
        channel: "chrome",
        dir: join(local, "Google", "Chrome", "User Data"),
      },
      {
        name: "Microsoft Edge",
        channel: "msedge",
        dir: join(local, "Microsoft", "Edge", "User Data"),
      },
    ];
  }
  const config =
    env.CHROME_CONFIG_HOME || env.XDG_CONFIG_HOME || join(home, ".config");
  return [
    {
      name: "Google Chrome",
      channel: "chrome",
      dir: join(config, "google-chrome"),
    },
    {
      name: "Microsoft Edge",
      channel: "msedge",
      dir: join(config, "microsoft-edge"),
    },
  ];
};

/** Something listens on the loopback port. */
const portOpen = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createConnection(port, "127.0.0.1");
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(PORT_PROBE_MS, () => done(false));
  });

/**
 * The first of the user's browsers that allows remote debugging right now:
 * it wrote `DevToolsActivePort` (Chrome 144+ does once "Allow remote
 * debugging" is on at chrome://inspect) and the port answers.
 */
export const findOwnBrowser = async (
  candidates: readonly OwnBrowser[]
): Promise<OwnBrowser | undefined> => {
  for (const candidate of candidates) {
    const port = devToolsActivePort(
      readText(join(candidate.dir, "DevToolsActivePort"))
    );
    // biome-ignore lint/performance/noAwaitInLoops: the first that answers, in order
    if (port && (await portOpen(port))) {
      return candidate;
    }
  }
  return undefined;
};

/**
 * The command line of the Handoff window. Each flag is one argv element and
 * never quoted here: `spawn` quotes for Windows' command line itself, so a
 * profile under `C:\\Users\\Dana Smith` stays one argument (quotes added here
 * would end up inside the path).
 */
export const chromeArgs = (input: {
  /** Start without a window (Linux with no display, tests). */
  headless: boolean;
  port: number;
  profileDir: string;
  /** Running as root (Linux containers): Chrome refuses its sandbox. */
  root: boolean;
  url?: string;
}): string[] => [
  `--user-data-dir=${input.profileDir}`,
  `--remote-debugging-port=${input.port}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-features=ChromeWhatsNewUI",
  // Warnings and errors (why the debugging port didn't open, say) go to
  // stderr, which the runtime keeps in <dataDir>/logs/chrome.log.
  "--enable-logging=stderr",
  "--log-level=1",
  ...(input.headless ? ["--headless=new"] : []),
  ...(input.root ? ["--no-sandbox"] : []),
  input.url ?? "about:blank",
];

/**
 * The port in a `DevToolsActivePort` file (Chrome writes it into the profile
 * once the debugging port listens: the port, then the browser's ws path),
 * or undefined. Tolerates Windows line endings.
 */
export const devToolsActivePort = (content: string): number | undefined => {
  const [first] = content.split(LINE_BREAK);
  const port = Number(first?.trim());
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : undefined;
};

const LINE_BREAK = /\r?\n/u;

const LOCAL_APP_DATA = /^(?<profile>.+?)[\\/]AppData[\\/]Local[\\/]*$/iu;

/**
 * The environment Chrome starts with. On Windows Chrome finds its default
 * profile (%LOCALAPPDATA%\\Google\\Chrome\\User Data) through the shell's
 * known folders, which expand `%USERPROFILE%`. When Handoff's own
 * environment points USERPROFILE somewhere without `AppData\\Local` (a
 * sandboxed or redirected home), that lookup fails, Chrome counts the
 * profile as its default one and refuses remote debugging ("DevTools remote
 * debugging requires a non-default data directory"), whatever
 * `--user-data-dir` says. So Chrome gets the user profile LOCALAPPDATA
 * belongs to. Other platforms: unchanged.
 */
export const chromeEnv = (
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): NodeJS.ProcessEnv => {
  if (platform !== "win32") {
    return env;
  }
  const profile = LOCAL_APP_DATA.exec(envValue(env, "LOCALAPPDATA") ?? "")
    ?.groups?.profile;
  if (!profile) {
    return env;
  }
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() !== "USERPROFILE") {
      out[key] = value;
    }
  }
  out.USERPROFILE = profile;
  return out;
};

/** Playwright's Chromium executable under its browsers folder, if installed. */
export const findPlaywrightChromium = (dir: string): string | undefined => {
  const names = new Set([
    "chrome",
    "chrome.exe",
    "Chromium",
    "Google Chrome for Testing",
  ]);
  const walk = (current: string, depth: number): string | undefined => {
    let entries: string[] = [];
    try {
      entries = readdirSync(current);
    } catch {
      return undefined;
    }
    for (const entry of entries) {
      const path = join(current, entry);
      if (names.has(entry) && isFile(path)) {
        return path;
      }
    }
    if (depth === 0) {
      return undefined;
    }
    for (const entry of entries) {
      if (current === dir && !entry.startsWith("chromium")) {
        continue; // chromium_headless_shell, ffmpeg: not a window.
      }
      const found = walk(join(current, entry), depth - 1);
      if (found) {
        return found;
      }
    }
    return undefined;
  };
  return walk(dir, 5);
};

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

const portFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });

const probe = async (url: string): Promise<boolean> => {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.status < 500;
  } catch {
    return false;
  }
};

/** An http(s) URL the window may open; anything else becomes about:blank. */
export const safeOpenUrl = (raw: unknown): string | undefined => {
  if (typeof raw !== "string" || raw.length === 0) {
    return undefined;
  }
  if (raw.length > MAX_URL_LENGTH) {
    return undefined;
  }
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
};

/** Request headers the MCP server should see (no auth, no hop-by-hop). */
const FORWARD_SKIP = new Set([
  "authorization",
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "keep-alive",
]);

export class BrowserService {
  readonly profileDir: string;
  private readonly dir: string;
  private readonly outputDir: string;
  private readonly toolsDir: string;
  private readonly token: string;
  private readonly log: (message: string) => void;
  private own: { at: number; found: OwnBrowser | undefined } | null = null;
  private cdpPort: number | undefined;
  private mcp: { child: ChildProcess; endpoint: string; port: number } | null =
    null;
  private mcpStarting: Promise<number> | null = null;
  private launching: Promise<void> | null = null;
  private installing: Promise<void> | null = null;
  private lastError: string | undefined;
  private runtimeUrl = "";
  private readonly options: BrowserServiceOptions;

  constructor(options: BrowserServiceOptions) {
    this.options = options;
    this.dir = join(options.dataDir, "browser");
    this.profileDir = join(this.dir, "profile");
    // Under `presented/`: screenshots an agent links show in the thread
    // (files.ts serves that folder).
    this.outputDir = join(options.dataDir, "presented", "browser");
    this.toolsDir = join(options.dataDir, "tools", "ms-playwright");
    this.token = browserToken(options.serviceSecret);
    this.log = options.log ?? (() => undefined);
    mkdirSync(this.profileDir, { recursive: true });
    // Retired: "Agents use" (handoff / my-chrome / claude-chrome). Handoff
    // picks the browser itself now.
    rmSync(join(this.dir, "settings.json"), { force: true });
    const state = this.readJsonFile("state.json");
    this.cdpPort =
      typeof state.cdpPort === "number" && state.cdpPort > 0
        ? state.cdpPort
        : undefined;
  }

  /** The runtime's own URL (`http://127.0.0.1:14337`), once it listens. */
  setRuntimeUrl(url: string): void {
    this.runtimeUrl = url;
  }

  /** What one turn gets (every agent's runs on this computer). */
  turn(plan: boolean): BrowserTurn {
    return browserTurn({
      plan,
      token: this.token,
      url: `${this.runtimeUrl}${BROWSER_MCP_PATH}`,
    });
  }

  /** The bearer secret (redacted from transcripts like any MCP header). */
  get secret(): string {
    return this.token;
  }

  private readJsonFile(name: string): Record<string, unknown> {
    try {
      const value: unknown = JSON.parse(
        readFileSync(join(this.dir, name), "utf8")
      );
      return typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  private writeJsonFile(name: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, name), `${JSON.stringify(value, null, 2)}\n`, {
      mode: 0o600,
    });
  }

  /** The browser the Handoff window starts (found, or Playwright's Chromium). */
  detect(): DetectedBrowser | null {
    if (this.options.executablePath === null) {
      return null;
    }
    if (this.options.executablePath) {
      return { name: "Chrome", path: this.options.executablePath };
    }
    const found = browserCandidates(process.platform, process.env).find(
      (candidate) => isFile(candidate.path)
    );
    if (found) {
      return found;
    }
    const chromium = findPlaywrightChromium(this.toolsDir);
    return chromium ? { name: "Chromium", path: chromium } : null;
  }

  private async port(): Promise<number> {
    if (this.cdpPort) {
      return this.cdpPort;
    }
    let port = 0;
    for (let offset = 0; offset < PORT_TRIES && port === 0; offset += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: the first free port, in order
      if (await portFree(FIRST_CDP_PORT + offset)) {
        port = FIRST_CDP_PORT + offset;
      }
    }
    this.cdpPort = port || (await freePort());
    this.writeJsonFile("state.json", { cdpPort: this.cdpPort });
    return this.cdpPort;
  }

  /** The Handoff window is open (its CDP endpoint answers). */
  async running(): Promise<boolean> {
    if (!this.cdpPort) {
      return false;
    }
    return await probe(`${cdpUrl(this.cdpPort)}/json/version`);
  }

  /** The user's own browser when it allows remote debugging (cached briefly). */
  async ownBrowser(): Promise<OwnBrowser | undefined> {
    if (this.own && Date.now() - this.own.at < OWN_BROWSER_TTL_MS) {
      return this.own.found;
    }
    const found = await findOwnBrowser(
      this.options.ownBrowsers ??
        ownBrowserDirs(process.platform, process.env, homedir())
    );
    this.own = { at: Date.now(), found };
    return found;
  }

  async status(): Promise<BrowserStatus> {
    const yours = await this.ownBrowser();
    return {
      using: yours ? "yours" : "handoff",
      yours: yours?.name ?? null,
      browser: this.detect(),
      running: await this.running(),
      installing: this.installing !== null,
      profileDir: this.profileDir,
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  /** Starts the Handoff window (no-op when it is open). */
  private ensureWindow(url?: string): Promise<void> {
    if (!this.launching) {
      this.launching = this.launchWindow(url).finally(() => {
        this.launching = null;
      });
    }
    return this.launching;
  }

  private async launchWindow(url?: string): Promise<void> {
    if (await this.running()) {
      return;
    }
    if (!this.detect()) {
      // No Chrome or Edge here: download Chromium now, once.
      this.log("browser: no Chrome or Edge, downloading Chromium");
      await this.install();
    }
    const browser = this.detect();
    if (!browser) {
      this.lastError =
        "No Chrome or Edge on this computer, and Chromium couldn't be downloaded. Check the connection and try again.";
      throw new Error(this.lastError);
    }
    const port = await this.port();
    if (!(await portFree(port))) {
      // Something else took the port since: pick another one.
      this.cdpPort = undefined;
      this.writeJsonFile("state.json", {});
    }
    const cdpPort = await this.port();
    const args = chromeArgs({
      headless: this.options.headless ?? noDisplay(),
      port: cdpPort,
      profileDir: this.profileDir,
      root: process.getuid?.() === 0,
      url,
    });
    this.log(`browser: starting ${browser.name} (CDP ${cdpPort})`);
    const activePortFile = join(this.profileDir, "DevToolsActivePort");
    rmSync(activePortFile, { force: true });
    const chromeLog = join(this.options.dataDir, "logs", "chrome.log");
    let logFd: number | undefined;
    try {
      mkdirSync(dirname(chromeLog), { recursive: true });
      logFd = openSync(chromeLog, "w");
    } catch {
      logFd = undefined;
    }
    let exit: string | undefined;
    try {
      const child = spawn(browser.path, args, {
        detached: true,
        env: chromeEnv(process.platform, process.env),
        stdio: ["ignore", logFd ?? "ignore", logFd ?? "ignore"],
        windowsHide: false,
      });
      child.once("error", (error) => {
        this.lastError = `Couldn't start ${browser.name}: ${error.message}`;
      });
      child.once("exit", (code, signal) => {
        exit = `exited ${code ?? signal}`;
      });
      child.unref();
    } finally {
      if (logFd !== undefined) {
        closeSync(logFd);
      }
    }
    const deadline = Date.now() + CDP_WAIT_MS;
    while (Date.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: polling
      if (await this.running()) {
        this.lastError = undefined;
        return;
      }
      await sleep(POLL_MS);
    }
    // Chrome's own reason, when it gave one ("DevTools remote debugging
    // requires a non-default data directory", a port in use ...).
    const reason = readText(chromeLog)
      .split(LINE_BREAK)
      .find((line) => line.includes("DevTools") || line.includes("devtools"));
    this.lastError =
      this.lastError ??
      `${browser.name} didn't open its debugging port.${reason ? ` ${browser.name} says: ${reason.trim()}` : ""}`;
    this.log(
      `browser: ${browser.name} at ${browser.path} ${exit ?? "still running"}; DevToolsActivePort: ${readText(activePortFile) || "none"}; ${chromeLog}: ${readText(chromeLog).slice(-LOG_TAIL)}`
    );
    throw new Error(this.lastError);
  }

  /** "Open Handoff browser": the window, on `url` when given. */
  async open(url?: string): Promise<void> {
    if (this.cdpPort && (await this.running())) {
      const target = url ?? "about:blank";
      const response = await fetch(
        `${cdpUrl(this.cdpPort)}/json/new?${encodeURI(target)}`,
        { method: "PUT", signal: AbortSignal.timeout(CDP_WAIT_MS) }
      );
      const tab = (await response.json().catch(() => ({}))) as {
        id?: unknown;
      };
      if (typeof tab.id === "string") {
        // Brings the window to the front.
        await fetch(`${cdpUrl(this.cdpPort)}/json/activate/${tab.id}`, {
          signal: AbortSignal.timeout(CDP_WAIT_MS),
        }).catch(() => undefined);
      }
      return;
    }
    await this.ensureWindow(url);
  }

  /** Downloads Playwright's Chromium (no Chrome or Edge here). */
  install(): Promise<void> {
    if (!this.installing) {
      this.installing = this.runInstall().finally(() => {
        this.installing = null;
      });
    }
    return this.installing;
  }

  private playwrightCoreCli(): string {
    const require = createRequire(realpathSync(this.mcpCli()));
    return join(
      dirname(require.resolve("playwright-core/package.json")),
      "cli.js"
    );
  }

  private async runInstall(): Promise<void> {
    mkdirSync(this.toolsDir, { recursive: true });
    const code = await new Promise<number>((resolve) => {
      const child = spawn(
        process.execPath,
        [this.playwrightCoreCli(), "install", "chromium"],
        {
          env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: this.toolsDir },
          stdio: "ignore",
          windowsHide: true,
        }
      );
      child.once("error", () => resolve(-1));
      child.once("exit", (exitCode) => resolve(exitCode ?? -1));
    });
    if (code !== 0 || !findPlaywrightChromium(this.toolsDir)) {
      this.lastError =
        "Downloading Chromium failed. Check the connection and try again.";
      throw new Error(this.lastError);
    }
    this.lastError = undefined;
  }

  private mcpCli(): string {
    if (this.options.mcpCli) {
      return this.options.mcpCli;
    }
    const require = createRequire(import.meta.url);
    return join(
      dirname(require.resolve("@playwright/mcp/package.json")),
      "cli.js"
    );
  }

  /** Where the MCP server attaches: the user's own browser, else the window. */
  private async endpoint(): Promise<string> {
    const own = await this.ownBrowser();
    return own
      ? `remote-debugging://${own.channel}`
      : cdpUrl(await this.port());
  }

  /** The Playwright MCP server's port, starting it if needed. */
  private async ensureMcp(): Promise<number> {
    const endpoint = await this.endpoint();
    if (
      this.mcp &&
      this.mcp.endpoint === endpoint &&
      this.mcp.child.exitCode === null
    ) {
      return this.mcp.port;
    }
    if (!this.mcpStarting) {
      this.mcpStarting = this.startMcp(endpoint).finally(() => {
        this.mcpStarting = null;
      });
    }
    return await this.mcpStarting;
  }

  private async startMcp(endpoint: string): Promise<number> {
    await this.stopMcp();
    mkdirSync(this.outputDir, { recursive: true });
    const port = await freePort();
    const cli = this.mcpCli();
    if (!existsSync(cli)) {
      throw new Error(`The browser tools are missing (${cli}).`);
    }
    const child = spawn(
      process.execPath,
      [
        cli,
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--cdp-endpoint",
        endpoint,
        "--shared-browser-context",
        "--output-dir",
        this.outputDir,
        "--output-max-size",
        String(OUTPUT_MAX_BYTES),
        "--file-paths",
        "absolute",
        "--ignore-roots",
      ],
      {
        // Explicit screenshot names resolve here (servable, see outputDir).
        cwd: this.outputDir,
        env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: this.toolsDir },
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
      }
    );
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    child.once("exit", (code) => {
      if (this.mcp?.child === child) {
        this.mcp = null;
      }
      if (code !== 0 && code !== null) {
        this.log(`browser: MCP server exited ${code}: ${stderr.trim()}`);
      }
    });
    this.mcp = { child, endpoint, port };
    const deadline = Date.now() + MCP_WAIT_MS;
    while (Date.now() < deadline && child.exitCode === null) {
      // biome-ignore lint/performance/noAwaitInLoops: polling
      if (await probe(`http://127.0.0.1:${port}/mcp`)) {
        this.log(`browser: MCP server on ${port} (${endpoint})`);
        return port;
      }
      await sleep(POLL_MS);
    }
    child.kill();
    throw new Error(
      `The browser tools didn't start${stderr ? `: ${stderr.trim()}` : "."}`
    );
  }

  private async stopMcp(): Promise<void> {
    const current = this.mcp;
    this.mcp = null;
    if (current && current.child.exitCode === null) {
      const exited = new Promise<void>((resolve) => {
        current.child.once("exit", () => resolve());
      });
      current.child.kill();
      await Promise.race([exited, sleep(2000)]);
    }
  }

  async stop(): Promise<void> {
    await this.stopMcp();
  }

  /** Closes the Handoff window (CDP `Browser.close`); no-op when closed. */
  async closeWindow(): Promise<void> {
    if (!(this.cdpPort && (await this.running()))) {
      return;
    }
    const version = (await fetch(`${cdpUrl(this.cdpPort)}/json/version`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
      .then((response) => response.json())
      .catch(() => ({}))) as { webSocketDebuggerUrl?: unknown };
    const url = version.webSocketDebuggerUrl;
    if (typeof url !== "string") {
      return;
    }
    await new Promise<void>((resolve) => {
      const socket = new WebSocket(url);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, CLOSE_WAIT_MS);
      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
      });
      socket.addEventListener("close", done);
      socket.addEventListener("error", done);
    });
  }

  private authorizedAgent(request: Request): boolean {
    const header = request.headers.get("authorization") ?? "";
    const given = Buffer.from(header.replace(BEARER, ""));
    const expected = Buffer.from(this.token);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /** `/browser/mcp`: forwards an agent's MCP request to the server. */
  private async proxy(request: Request): Promise<Response> {
    if (!this.authorizedAgent(request)) {
      return errorResponse(401, "unauthorized", "Missing or invalid token.");
    }
    const body =
      request.method === "GET" || request.method === "HEAD"
        ? undefined
        : await request.arrayBuffer();
    try {
      if (
        body &&
        new TextDecoder().decode(body).includes('"tools/call"') &&
        !(await this.ownBrowser())
      ) {
        // The first tool call opens the window (visible: the user sees it).
        await this.ensureWindow();
      }
      const port = await this.ensureMcp();
      const headers = new Headers();
      for (const [name, value] of request.headers) {
        if (!FORWARD_SKIP.has(name.toLowerCase())) {
          headers.set(name, value);
        }
      }
      const upstream = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: request.method,
        headers,
        ...(body ? { body } : {}),
        signal: request.signal,
      });
      const out = new Headers(upstream.headers);
      out.delete("content-length");
      out.delete("content-encoding");
      return new Response(upstream.body, {
        status: upstream.status,
        headers: out,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`browser: ${message}`);
      return errorResponse(503, "busy", message);
    }
  }

  /** The browser routes, or undefined for any other path. */
  async handle(request: Request): Promise<Response | undefined> {
    const { pathname } = new URL(request.url);
    if (pathname === BROWSER_MCP_PATH) {
      return await this.proxy(request);
    }
    if (!pathname.startsWith("/browser/")) {
      return undefined;
    }
    if (request.method !== "POST") {
      return errorResponse(405, "bad_request", "Use POST.");
    }
    if (!isAuthorized(request, this.options.serviceSecret)) {
      return errorResponse(401, "unauthorized", "Missing or invalid token.");
    }
    const body = await readJson(request);
    const record =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : {};
    try {
      if (pathname === "/browser/status") {
        return Response.json({ ok: true, ...(await this.status()) });
      }
      if (pathname === "/browser/open") {
        await this.open(safeOpenUrl(record.url));
        return Response.json({ ok: true, ...(await this.status()) });
      }
      if (pathname === "/browser/install") {
        await this.install();
        return Response.json({ ok: true, ...(await this.status()) });
      }
    } catch (error) {
      return Response.json({
        ok: false,
        code: "unavailable",
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return errorResponse(404, "not_found", "No such route.");
  }
}
