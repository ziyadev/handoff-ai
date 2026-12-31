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
import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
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
import {
  delimiter,
  dirname,
  join,
  resolve as resolvePath,
  sep,
} from "node:path";
import type { BrowserToolCall, ListedTab } from "../browser-guard.ts";
import {
  asksToolList,
  declarationOf,
  gateToolCall,
  heldWords,
  pageUrlOf,
  refNames,
  responseText,
  snapshotFilesOf,
  tabsOf,
  toolCallsOf,
  toolError,
  withDeclaredFields,
  withInlinedFiles,
  withNote,
  withoutDeclaredFields,
  withResult,
} from "../browser-guard.ts";
import type { PdfReport } from "../browser-notes.ts";
import {
  callDeadlineMs,
  downloadedWords,
  downloadsWords,
  frozenSentence,
  NAVIGATION_TIMEOUT_MS,
  newTabs,
  newTabsWords,
  pdfPageWords,
  proxyDeadlineMs,
  replacedTabSentence,
  startedDownload,
  stuckOf,
  stuckWords,
  unansweredSentence,
  withinDeadline,
} from "../browser-notes.ts";
import type { PageProbe, SigninEvent, SigninState } from "../browser-signin.ts";
import {
  PAGE_FIELDS_SCRIPT,
  SECRET_PAGE_REFUSAL,
  SIGNIN_FINAL_STATES,
  SIGNIN_NOTE,
  signinAnswerText,
  signinFinished,
  signinRepeatRefusal,
  signinRequestOf,
  signinResult,
} from "../browser-signin.ts";
import type { BrowserAccess, BrowserTurn } from "../browser-spec.ts";
import {
  BROWSER_ACCESS,
  BROWSER_ACTING_TOOLS,
  BROWSER_GROUP_KEY_HEADER,
  BROWSER_GROUP_TITLE_HEADER,
  BROWSER_INLINE_HEADER,
  BROWSER_MCP_PATH,
  BROWSER_SESSION_HEADER,
  BROWSER_SIGNIN_TOOL,
  BROWSER_SIGNIN_WAIT_MS,
  BROWSER_TOKEN_LABEL,
  browserTurn,
  siteOf,
} from "../browser-spec.ts";
import { errorResponse, isAuthorized, readJson } from "../http.ts";
import {
  BrowserDownloads,
  readPdf,
  safeFileName,
} from "./browser-downloads.ts";
import type { ExtensionCheck } from "./browser-extension.ts";
import {
  CHECK_COOKIE,
  ExtensionBridge,
  groupTitleOf,
} from "./browser-extension.ts";
import type { NetworkWatch } from "./browser-network.ts";
import { NetworkGate, TAB_MARK } from "./browser-network.ts";
import {
  activityWords,
  agentBannerScript,
  HIDE_BANNER_SCRIPT,
  START_PATH,
  signinBannerScript,
  startPageHtml,
  TRY_BUTTON,
  TRY_FIELD,
  TRY_PATH,
  TRY_TEXT,
  tryPageHtml,
} from "./browser-start-page.ts";
import { openFolder } from "./open-folder.ts";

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
  /** The person's own browser through Handoff's extension (Settings). */
  extension: {
    browser?: string;
    connected: boolean;
    /** The unpacked extension to load (Settings' install step). */
    folder?: string;
    paired: boolean;
    version?: string;
  };
  /** Playwright's Chromium is being downloaded. */
  installing: boolean;
  /** Why the last start failed, in plain words. */
  lastError?: string;
  /** Where the Handoff browser keeps its logins. */
  profileDir: string;
  /** The Handoff browser window is open (CDP answers). */
  running: boolean;
  /** Which browser agents use now: the user's own, or the Handoff window. */
  using: "extension" | "handoff" | "yours";
  /** The user's own browser agents use now ("Google Chrome"), if any. */
  yours: string | null;
}

export interface BrowserServiceOptions {
  /** The proxy's wait for a tool call before the page counts as frozen (tests). */
  callDeadlineMs?: number;
  dataDir: string;
  /** Overrides the browser lookup (tests: a given Chrome, or none). */
  executablePath?: string | null;
  /** Handoff's extension, unpacked (desktop resources): "Load unpacked" points here. */
  extensionDir?: string;
  /** Handoff's extension ids (tests: the unpacked copy's). */
  extensionIds?: readonly string[];
  /**
   * Start the window headless. Default: only on Linux with no display
   * (a server, or a test run), where a window can't open.
   */
  headless?: boolean;
  log?: (message: string) => void;
  /** `@playwright/mcp`'s cli.js (the desktop host passes the bundled one). */
  mcpCli?: string;
  /** Playwright's wait for a page to load (`NAVIGATION_TIMEOUT_MS`; tests). */
  navigationTimeoutMs?: number;
  /** Opens the pairing page in the person's browser (tests: their own way). */
  openInBrowser?: (url: string) => Promise<boolean>;
  /** Where to look for the user's own browser (tests); this computer's otherwise. */
  ownBrowsers?: readonly OwnBrowser[];
  /** Where the person's own downloads go (their Downloads folder; tests). */
  personDownloadsDir?: string;
  serviceSecret: string;
  /** How often a waiting sign-in checks the agent's tab (tests: faster). */
  signinPollMs?: number;
  /** How long a sign-in request waits (`BROWSER_SIGNIN_WAIT_MS`; tests). */
  signinWaitMs?: number;
}

/** An agent's sign-in request while the person signs in. */
interface PendingSignin {
  /** The Handoff session it is from (its card), when the CLI said. */
  handoffSession?: string;
  id: string;
  /** The agent's MCP session (its tab). */
  mcpSession?: string;
  reason: string;
  settle: (state: SigninState, detected?: boolean) => void;
  site: string;
}

/** What a person can say on the card. */
export type SigninAnswer = "decline" | "done" | "show";

/**
 * How long a starting window may take to open its debugging port. A first
 * start on a fresh profile (Windows: Defender scans, profile setup) can take
 * well over 20 s.
 */
const CDP_WAIT_MS = 60_000;
const MCP_WAIT_MS = 30_000;
const POLL_MS = 200;
const PROBE_TIMEOUT_MS = 1500;
/** How long a window that holds its port but missed the quick look has to answer. */
const BUSY_PROBE_MS = 10_000;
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
/** The Settings check's page (in the person's browser). */
const CHECK_PAGE_PATH = "/browser/extension/check-page";
/** The tab group of calls that name no task (Settings' "Try it"). */
const DEFAULT_GROUP_KEY = "handoff";
const GROUP_KEY_MAX = 200;
/** A task's tab group unused this long is folded and its server stopped. */
const GROUP_IDLE_MS = 10 * 60_000;
const GROUP_REAP_MS = 60_000;
const PORT_PROBE_MS = 300;
/** A Chrome that exits 0 and opens no port in this long handed off its window. */
const HANDED_OFF_MS = 5000;
/** How long a new window waits for the last one to finish closing. */
const CLOSING_WAIT_MS = 20_000;

/**
 * Bearer token agents send to `/browser/mcp`, one per access level (the
 * proxy reads the turn's access from it). `act` keeps the original label.
 */
export const browserToken = (
  serviceSecret: string,
  access: BrowserAccess = "act"
): string =>
  createHmac("sha256", serviceSecret)
    .update(
      access === "act"
        ? BROWSER_TOKEN_LABEL
        : `${BROWSER_TOKEN_LABEL}:${access}`
    )
    .digest("base64url");

/** How often a waiting sign-in looks at the agent's tab. */
const SIGNIN_POLL_MS = 1500;
/** A comment on the waiting call's stream, so no client gives up on it. */
const SIGNIN_BEAT_MS = 15_000;
/** Turned-down sign-in sites remembered (one run asks for a few at most). */
const SIGNIN_REFUSED_MAX = 200;
/** Tools that type into a page (refused where it asks for a password). */
const TYPING_TOOLS = new Set(["browser_type", "browser_fill_form"]);

/** An agent counts as working this long after its last tool call. */
const WORKING_MS = 15_000;
/** Snapshot names kept for the Ask me first check (refs, newest win). */
const MAX_REF_NAMES = 5000;
/** Agent MCP sessions remembered (each got its own tab once). */
const MAX_SESSIONS = 500;
/** The loopback names a start page may be asked for (no DNS rebinding). */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

const BEARER = /^Bearer\s+/iu;

/** The longest one of the proxy's own calls to the MCP server may take. */
const INTERNAL_CALL_MS = 10_000;
/** Marking an agent's tab: quick, or the tab is frozen (then not told apart). */
const MARK_CALL_MS = 2000;
/** How long an answer waits for a download the call started to finish. */
const DOWNLOAD_WAIT_MS = 15_000;
/** The longest a PDF open in a tab is fetched for its text. */
const PDF_FETCH_MS = 30_000;
/** PDFs read from tabs, remembered by address. */
const MAX_PDF_PAGES = 50;
/** The largest PDF fetched from a tab to read. */
const MAX_TAB_PDF_BYTES = 30 * 1024 * 1024;
const PDF_CONTENT_TYPE = "application/pdf";
/**
 * In the agent's tab: the PDF it shows, fetched again with the page's own
 * cookies, as base64 (Playwright MCP's `browser_evaluate`).
 */
const PDF_BYTES_SCRIPT = `async () => {
  const response = await fetch(location.href, { credentials: "include" });
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > ${MAX_TAB_PDF_BYTES}) return { error: "it is too large to read here" };
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return { data: btoa(text) };
}`;
/** A `browser_evaluate` value: its JSON, up to the next section. */
const RESULT_JSON = /^### Result\n(?<json>[\s\S]*?)(?:\n### |$(?![\s\S]))/u;

/** The value a `browser_evaluate` answered (`### Result` JSON), if any. */
const evaluateResult = (text: string): unknown => {
  const json = RESULT_JSON.exec(text)?.groups?.json;
  if (json === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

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
 * The port in a `DevToolsActivePort` file, or undefined. Chrome writes it
 * into its profile (the port, then the browser's ws path) only for an
 * ephemeral port: "Allow remote debugging" at chrome://inspect, or
 * `--remote-debugging-port=0`; never for the Handoff window's fixed port.
 * Tolerates Windows line endings.
 */
export const devToolsActivePort = (content: string): number | undefined => {
  const [first] = content.split(LINE_BREAK);
  const port = Number(first?.trim());
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : undefined;
};

const LINE_BREAK = /\r?\n/u;

/** The browser's DevTools socket from a `DevToolsActivePort` file. */
export const devToolsSocketUrl = (content: string): string | undefined => {
  const port = devToolsActivePort(content);
  const path = content.split(LINE_BREAK)[1]?.trim();
  return port && path?.startsWith("/devtools/browser/")
    ? `ws://127.0.0.1:${port}${path}`
    : undefined;
};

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

const BROWSER_ID = /\/devtools\/browser\/(?<id>[\w-]+)/u;

/** The DevTools id of the browser on a loopback port (`/json/version`). */
const browserIdAt = async (
  port: number,
  timeoutMs = PROBE_TIMEOUT_MS
): Promise<string | undefined> => {
  try {
    const response = await fetch(`${cdpUrl(port)}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const version = (await response.json()) as {
      webSocketDebuggerUrl?: unknown;
    };
    return typeof version.webSocketDebuggerUrl === "string"
      ? BROWSER_ID.exec(version.webSocketDebuggerUrl)?.groups?.id
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The id of the window on its saved port. A busy Chrome (a page loading, a
 * slow machine) can miss the quick look; while something still holds the
 * port, it is asked again with time to answer. Taking a slow window for a
 * closed one would start a second Chrome on the same profile, which hands
 * its window over and is lost, and restart the browser tools under every
 * agent's call.
 */
const windowIdAt = async (port: number): Promise<string | undefined> =>
  (await browserIdAt(port)) ??
  ((await portFree(port)) ? undefined : await browserIdAt(port, BUSY_PROBE_MS));

/** One JSON-RPC call to the MCP server in an agent's session. */
/** An agent's request headers for the MCP server (no auth, no hop-by-hop). */
const forwardHeaders = (incoming: Headers): Headers => {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (!FORWARD_SKIP.has(name.toLowerCase())) {
      headers.set(name, value);
    }
  }
  return headers;
};

const mcpCall = async (
  port: number,
  sessionId: string | undefined,
  body: Record<string, unknown>,
  timeoutMs = INTERNAL_CALL_MS
): Promise<{ sessionId: string | undefined; text: string }> => {
  // A frozen page must not hold the proxy's own calls forever.
  const signal = AbortSignal.timeout(timeoutMs);
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    signal,
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...body }),
  });
  return {
    sessionId: response.headers.get("mcp-session-id") ?? sessionId,
    text: await response.text(),
  };
};

/**
 * Marks the tab an MCP session acts on (through Playwright, so it is that
 * session's tab), to tell it apart from another tab on the same page.
 */
const markTab = async (
  port: number,
  sessionId: string
): Promise<string | undefined> => {
  const mark = randomUUID();
  const answer = await mcpCall(
    port,
    sessionId,
    {
      id: "handoff-mark",
      method: "tools/call",
      params: {
        name: "browser_evaluate",
        arguments: { function: `() => (window.${TAB_MARK} = "${mark}")` },
      },
    },
    MARK_CALL_MS
  ).catch(() => undefined);
  return answer && evaluateResult(responseText(answer.text)) === mark
    ? mark
    : undefined;
};

/** The tab an MCP session acts on (`browser_tabs` list). */
const currentTab = async (
  port: number,
  sessionId: string
): Promise<ListedTab | undefined> => {
  const listed = await mcpCall(port, sessionId, {
    id: "handoff-tabs",
    method: "tools/call",
    params: { name: "browser_tabs", arguments: { action: "list" } },
  });
  return tabsOf(responseText(listed.text)).find((tab) => tab.current);
};

/**
 * Brings a session's tab to the front. Chrome doesn't paint a background
 * tab, so its screenshot would time out when another agent's tab (or the
 * start page) is in front. Only screenshots do this: the person may be
 * typing in another tab.
 */
const frontTab = async (port: number, sessionId: string): Promise<void> => {
  const current = await currentTab(port, sessionId);
  if (current) {
    await mcpCall(port, sessionId, {
      id: "handoff-front",
      method: "tools/call",
      params: {
        name: "browser_tabs",
        arguments: { action: "select", index: current.index },
      },
    });
  }
};

/**
 * DevTools calls on the tab at `url` (Chrome's page endpoint; another
 * DevTools client beside Playwright's is fine), in order: their results, or
 * undefined when the tab isn't there or doesn't answer.
 */
const onPage = async (
  port: number,
  url: string,
  calls: readonly { method: string; params?: Record<string, unknown> }[]
): Promise<unknown[] | undefined> => {
  const targets = (await fetch(`${cdpUrl(port)}/json/list`, {
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  }).then((response) => response.json())) as {
    type?: string;
    url?: string;
    webSocketDebuggerUrl?: string;
  }[];
  const target = targets.find(
    (item) => item.type === "page" && item.url === url
  );
  const socketUrl = target?.webSocketDebuggerUrl;
  if (!socketUrl) {
    return;
  }
  return await new Promise<unknown[] | undefined>((resolve) => {
    const results: unknown[] = [];
    const socket = new WebSocket(socketUrl);
    const done = (value: unknown[] | undefined) => {
      clearTimeout(timer);
      socket.close();
      resolve(value);
    };
    const timer = setTimeout(() => done(undefined), PROBE_TIMEOUT_MS);
    socket.addEventListener("open", () => {
      for (const [index, call] of calls.entries()) {
        socket.send(JSON.stringify({ id: index + 1, ...call }));
      }
    });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
      };
      if (typeof message.id === "number") {
        results[message.id - 1] = message.result ?? null;
        if (
          results.filter((item) => item !== undefined).length >= calls.length
        ) {
          done(results);
        }
      }
    });
    socket.addEventListener("error", () => done(undefined));
  });
};

/** Runs `expression` in the tab at `url` (the agent banner). */
const evaluateOn = async (
  port: number,
  url: string,
  expression: string
): Promise<void> => {
  await onPage(port, url, [
    { method: "Runtime.evaluate", params: { expression } },
  ]);
};

/**
 * The check's page, in the person's browser: whether this profile keeps
 * the page's own cookie (it keeps sign-ins). The browser sends it by
 * itself; nothing reads the browser's cookies.
 */
const checkPageResponse = (request: Request): Response => {
  const url = new URL(request.url);
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    return errorResponse(403, "forbidden", "Open this from Handoff.");
  }
  const kept = (request.headers.get("cookie") ?? "")
    .split(";")
    .some((part) => part.trim().startsWith(`${CHECK_COOKIE}=`));
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  });
  if (!kept) {
    headers.set(
      "set-cookie",
      `${CHECK_COOKIE}=1; Max-Age=315360000; Path=${CHECK_PAGE_PATH}; SameSite=Strict; HttpOnly`
    );
  }
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Handoff check</title></head><body data-handoff-check="${kept ? "profile" : "new"}"><p>Handoff is checking it can use this browser. This tab closes by itself.</p></body></html>`,
    { headers }
  );
};

/** The extensions page of a browser, by its name. */
const extensionsPageOf = (browser: string | undefined): string => {
  const name = browser?.toLowerCase() ?? "";
  if (name.includes("edge")) {
    return "edge://extensions";
  }
  if (name.includes("brave")) {
    return "brave://extensions";
  }
  return "chrome://extensions";
};

/**
 * The person's browser, picked by Handoff (nothing to choose in Settings):
 * the one the extension connected from, else the first installed (Chrome,
 * Edge, Brave).
 */
const personBrowserOf = (
  connected: string | undefined
): { name: string; path: string } | undefined => {
  const installed = browserCandidates(process.platform, process.env).filter(
    (item) => isFile(item.path)
  );
  const wanted = connected?.toLowerCase().split(" ").at(-1);
  return (
    installed.find(
      (item) => wanted && item.name.toLowerCase().includes(wanted)
    ) ?? installed[0]
  );
};

/**
 * Opens `url` in the person's browser (personBrowserOf). A running browser
 * takes the address into its open window.
 */
const openInPersonBrowser =
  (picked: { path: string } | undefined) =>
  (url: string): Promise<boolean> => {
    if (!picked) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      const child = spawn(picked.path, [url], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.once("error", () => resolve(false));
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
    });
  };

/** An agent's MCP request body, as text, and the tool calls in it. */
const mcpBodyOf = async (request: Request) => {
  if (request.method === "GET" || request.method === "HEAD") {
    return { body: undefined, text: "", calls: [] };
  }
  const body = await request.arrayBuffer();
  const text = new TextDecoder().decode(body);
  return { body, text, calls: toolCallsOf(text) ?? [] };
};

/** A JSON-RPC answer already in text. */
const jsonText = (text: string): Response =>
  new Response(text, { headers: { "content-type": "application/json" } });

const evaluatedValue = (result: unknown): Record<string, unknown> => {
  const value = (result as { result?: { value?: unknown } } | undefined)?.result
    ?.value;
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
};

/**
 * What the tab at `url` shows: a password or code field, and the site's
 * HttpOnly cookies (`cookieUrls`: whose cookies count).
 */
const probePage = async (
  port: number,
  url: string,
  cookieUrls: readonly string[] = [url]
): Promise<PageProbe | undefined> => {
  const results = await onPage(port, url, [
    {
      method: "Runtime.evaluate",
      params: { expression: PAGE_FIELDS_SCRIPT, returnByValue: true },
    },
    { method: "Network.getCookies", params: { urls: [...cookieUrls] } },
  ]);
  if (!results) {
    return;
  }
  const fields = evaluatedValue(results[0]);
  const cookies =
    (
      results[1] as
        | {
            cookies?: { httpOnly?: boolean; name: string; value: string }[];
          }
        | undefined
    )?.cookies ?? [];
  return {
    url,
    secret: fields.secret === true,
    code: fields.code === true,
    cookies: cookies
      .filter((cookie) => cookie.httpOnly)
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .sort()
      .join("; "),
  };
};

/** The MCP server's answer headers, for an answer the proxy rewrites. */
const answerHeaders = (upstream: Response): Headers => {
  const headers = new Headers(upstream.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  return headers;
};

/** An MCP answer that isn't a tool call's; a tool list asks for `effect`. */
const passOn = async (
  upstream: Response,
  headers: Headers,
  toolList: boolean
): Promise<Response> =>
  new Response(
    toolList ? withDeclaredFields(await upstream.text()) : upstream.body,
    { status: upstream.status, headers }
  );

export class BrowserService {
  readonly profileDir: string;
  private readonly dir: string;
  private readonly outputDir: string;
  private readonly toolsDir: string;
  private readonly tokens: ReadonlyMap<string, BrowserAccess>;
  private readonly log: (message: string) => void;
  /** Guards "Try it" on the start page (a fresh value per runtime). */
  private readonly startNonce = randomBytes(16).toString("hex");
  /** Accessible names by snapshot ref (`e12` → "Post"), for the banner. */
  private readonly names = new Map<string, string>();
  /** Holds what a page sends while an agent's "look" call runs. */
  private readonly network: NetworkGate;
  /** Settles once the window this service last started has exited (capped). */
  private closing: Promise<unknown> = Promise.resolve();
  /**
   * Agent MCP sessions that have their own tab: the page each is on, the
   * tabs it last saw (a new one is named to it), the last page checked for
   * a PDF.
   */
  private readonly sessions = new Map<
    string,
    {
      /** Its task's tab group in the person's browser (extension). */
      group?: string;
      page?: string;
      pdfChecked?: string;
      /** Its tab's page target ids, as the request check last found them. */
      tabIds?: string[];
      tabs?: ListedTab[];
    }
  >();
  /** Files the browser downloads (agents get theirs with their next answer). */
  private readonly downloads: BrowserDownloads;
  /** PDFs read from agents' tabs, by address. */
  private readonly pdfPages = new Map<
    string,
    { path?: string; pdf: PdfReport }
  >();
  /** Pages agents were on, and when (an idle one is reused, not stacked). */
  private readonly agentPages = new Map<string, number>();
  /** The last agent action, for the start page and the tab banner. */
  private activity: { at: number; words: string } | undefined;
  /** Sign-in requests waiting for the person, by id. */
  private readonly signins = new Map<string, PendingSignin>();
  /**
   * Sites a run's request was turned down on (declined, timed out), by
   * `${mcpSession} ${site}`: asking again in that run is refused
   * (signinRepeatRefusal). Oldest dropped past SIGNIN_REFUSED_MAX.
   */
  private readonly refusedSignins = new Map<string, SigninState>();
  /** Who hears about a Handoff session's sign-in requests (its run). */
  private readonly signinWatchers = new Map<
    string,
    (event: SigninEvent) => void
  >();
  private own: { at: number; found: OwnBrowser | undefined } | null = null;
  private cdpPort: number | undefined;
  /** The DevTools id of the window Handoff started (state.json). */
  private browserId: string | undefined;
  private mcp: { child: ChildProcess; endpoint: string; port: number } | null =
    null;
  private mcpStarting: Promise<number> | null = null;
  /** The person's own browser, through Handoff's extension. */
  readonly extension: ExtensionBridge;
  /** One Playwright MCP server per task's tab group (extension). */
  private readonly groupMcps = new Map<
    string,
    { at: number; child?: ChildProcess; port: Promise<number> }
  >();
  private groupReaper: ReturnType<typeof setInterval> | undefined;
  private launching: Promise<void> | null = null;
  private installing: Promise<void> | null = null;
  private lastError: string | undefined;
  private runtimeUrl: string | undefined;
  private readonly options: BrowserServiceOptions;

  constructor(options: BrowserServiceOptions) {
    this.options = options;
    this.dir = join(options.dataDir, "browser");
    this.profileDir = join(this.dir, "profile");
    // Under `presented/`: screenshots an agent links show in the thread
    // (files.ts serves that folder).
    this.outputDir = join(options.dataDir, "presented", "browser");
    this.toolsDir = join(options.dataDir, "tools", "ms-playwright");
    this.tokens = new Map(
      BROWSER_ACCESS.map((access) => [
        browserToken(options.serviceSecret, access),
        access,
      ])
    );
    this.log = options.log ?? (() => undefined);
    this.downloads = new BrowserDownloads({
      dir: join(this.outputDir, "downloads"),
      log: this.log,
      personDir: options.personDownloadsDir ?? join(homedir(), "Downloads"),
    });
    this.extension = new ExtensionBridge({
      dir: this.dir,
      log: this.log,
      ...(options.extensionIds ? { extensionIds: options.extensionIds } : {}),
    });
    this.network = new NetworkGate({
      downloads: this.downloads,
      log: this.log,
      exempt: (url) =>
        this.runtimeUrl !== undefined && url.startsWith(this.runtimeUrl),
    });
    mkdirSync(this.profileDir, { recursive: true });
    // Retired: "Agents use" (handoff / my-chrome / claude-chrome). Handoff
    // picks the browser itself now.
    rmSync(join(this.dir, "settings.json"), { force: true });
    const state = this.readJsonFile("state.json");
    this.cdpPort =
      typeof state.cdpPort === "number" && state.cdpPort > 0
        ? state.cdpPort
        : undefined;
    this.browserId =
      typeof state.browserId === "string" ? state.browserId : undefined;
  }

  /** The runtime's own URL (`http://127.0.0.1:14337`), once it listens. */
  setRuntimeUrl(url: string): void {
    this.runtimeUrl = url;
    // A paired browser connects again by itself (it tries every port).
    if (this.extension.paired) {
      this.extension.start();
    }
  }

  /** What one turn gets (every agent's runs on this computer). */
  turn(
    access: BrowserAccess,
    sessionId?: string,
    group?: { key: string; title: string }
  ): BrowserTurn {
    return browserTurn({
      access,
      ...(sessionId ? { sessionId } : {}),
      ...(group ? { group } : {}),
      token: browserToken(this.options.serviceSecret, access),
      url: `${this.runtimeUrl ?? ""}${BROWSER_MCP_PATH}`,
    });
  }

  /**
   * A run hears about its session's sign-in requests (the card in the
   * thread) until the returned stop, which also ends a request still
   * waiting (the turn is over: nobody would read its answer).
   */
  watchSignins(
    sessionId: string,
    listener: (event: SigninEvent) => void
  ): () => void {
    this.signinWatchers.set(sessionId, listener);
    return () => {
      for (const pending of [...this.signins.values()]) {
        if (pending.handoffSession === sessionId) {
          pending.settle("cancelled");
        }
      }
      if (this.signinWatchers.get(sessionId) === listener) {
        this.signinWatchers.delete(sessionId);
      }
    };
  }

  /**
   * The person's answer on a session's sign-in card: signed in, not now,
   * or show the tab again. False when no request of that session waits.
   */
  async answerSignin(input: {
    answer: SigninAnswer;
    id?: string;
    sessionId: string;
  }): Promise<boolean> {
    const pending = [...this.signins.values()].find(
      (item) =>
        item.handoffSession === input.sessionId &&
        (input.id === undefined || item.id === input.id)
    );
    if (!pending) {
      return false;
    }
    if (input.answer === "show") {
      const port = this.mcp?.port;
      if (port && pending.mcpSession) {
        await frontTab(port, pending.mcpSession).catch(() => undefined);
      }
      return true;
    }
    pending.settle(input.answer === "done" ? "signed-in" : "declined");
    return true;
  }

  /** The page "Open browser" shows: what this window is for. */
  private startUrl(): string | undefined {
    return this.runtimeUrl ? `${this.runtimeUrl}${START_PATH}` : undefined;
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
    this.saveState();
    return this.cdpPort;
  }

  /**
   * The Handoff window is open: the saved port answers, and it is the same
   * browser Handoff started (its DevTools id, saved in state.json, matches),
   * never another program that took the port since. That window survives a
   * runtime restart and is reused, not started twice.
   */
  async running(): Promise<boolean> {
    if (!this.cdpPort) {
      return false;
    }
    const id = await windowIdAt(this.cdpPort);
    if (!id) {
      return false;
    }
    if (this.browserId && id !== this.browserId) {
      return false;
    }
    if (!this.browserId) {
      // Saved before ids were kept: the window Handoff opened then.
      this.browserId = id;
      this.saveState();
    }
    return true;
  }

  private saveState(): void {
    this.writeJsonFile("state.json", {
      ...(this.cdpPort ? { cdpPort: this.cdpPort } : {}),
      ...(this.browserId ? { browserId: this.browserId } : {}),
    });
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
    const extension = this.extension.status();
    let using: BrowserStatus["using"] = yours ? "yours" : "handoff";
    if (extension.connected) {
      using = "extension";
    }
    return {
      using,
      extension: {
        connected: extension.connected,
        paired: extension.paired,
        ...(extension.browser ? { browser: extension.browser } : {}),
        ...(extension.version ? { version: extension.version } : {}),
        ...(this.options.extensionDir
          ? { folder: this.options.extensionDir }
          : {}),
      },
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
    // A window just closed may still be shutting down, holding the profile:
    // a Chrome started now would hand its window to that one and be lost.
    await this.closing;
    const port = await this.port();
    // A new window gets a new id.
    this.browserId = undefined;
    if (!(await portFree(port))) {
      // Something else took the port since: pick another one.
      this.cdpPort = undefined;
      this.saveState();
    }
    const cdpPort = await this.port();
    const args = chromeArgs({
      headless: this.options.headless ?? noDisplay(),
      port: cdpPort,
      profileDir: this.profileDir,
      root: process.getuid?.() === 0,
      url: url ?? this.startUrl(),
    });
    this.log(`browser: starting ${browser.name} (CDP ${cdpPort})`);
    const chromeLog = join(this.options.dataDir, "logs", "chrome.log");
    let logFd: number | undefined;
    try {
      mkdirSync(dirname(chromeLog), { recursive: true });
      logFd = openSync(chromeLog, "w");
    } catch {
      logFd = undefined;
    }
    let exit: string | undefined;
    let exitedOk = false;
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
      const exited = new Promise<void>((resolve) => {
        child.once("exit", (code, signal) => {
          exit = `exited ${code ?? signal}`;
          exitedOk = code === 0;
          resolve();
        });
      });
      this.closing = Promise.race([exited, sleep(CLOSING_WAIT_MS)]);
      child.unref();
    } finally {
      if (logFd !== undefined) {
        closeSync(logFd);
      }
    }
    const started = Date.now();
    const deadline = started + CDP_WAIT_MS;
    while (Date.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: polling
      const id = await browserIdAt(cdpPort);
      if (id) {
        this.browserId = id;
        this.saveState();
        this.lastError = undefined;
        return;
      }
      if (exitedOk && Date.now() - started > HANDED_OFF_MS) {
        // Chrome passed the window to one already open on this profile
        // without remote debugging (left over from a crash): agents can't
        // reach that one.
        this.lastError =
          "The Handoff browser is already open but agents can't reach it. Close every Handoff browser window, then open it again.";
        throw new Error(this.lastError);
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
      `browser: ${browser.name} at ${browser.path} ${exit ?? "still running"}; ${chromeLog}: ${readText(chromeLog).slice(-LOG_TAIL)}`
    );
    throw new Error(this.lastError);
  }

  /** "Open browser": the window, on `url` or else the start page. */
  async open(url?: string): Promise<void> {
    if ((await this.running()) && this.cdpPort) {
      const target = url ?? this.startUrl() ?? "about:blank";
      // Chrome unescapes the whole query as the URL: `&` and `#` survive.
      const response = await fetch(
        `${cdpUrl(this.cdpPort)}/json/new?${encodeURIComponent(target)}`,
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
    const { child, port } = await this.spawnMcp(endpoint, (exited) => {
      if (this.mcp?.child === exited) {
        this.mcp = null;
      }
    });
    this.mcp = { child, endpoint, port };
    return port;
  }

  /** A Playwright MCP server attached at `endpoint`, once it answers. */
  private async spawnMcp(
    endpoint: string,
    onExit: (child: ChildProcess) => void
  ): Promise<{ child: ChildProcess; port: number }> {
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
        // A page that never loads answers in bounded time (stuckOf).
        "--timeout-navigation",
        String(this.options.navigationTimeoutMs ?? NAVIGATION_TIMEOUT_MS),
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
      onExit(child);
      if (code !== 0 && code !== null) {
        this.log(`browser: MCP server exited ${code}: ${stderr.trim()}`);
      }
    });
    const deadline = Date.now() + MCP_WAIT_MS;
    while (Date.now() < deadline && child.exitCode === null) {
      // biome-ignore lint/performance/noAwaitInLoops: polling
      if (await probe(`http://127.0.0.1:${port}/mcp`)) {
        // The relay's address holds its token: never in the log.
        this.log(
          `browser: MCP server on ${port} (${endpoint.startsWith("ws:") ? "your browser" : endpoint})`
        );
        return { child, port };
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
    this.network.close();
    clearInterval(this.groupReaper);
    for (const key of [...this.groupMcps.keys()]) {
      this.stopGroupMcp(key);
    }
    this.extension.stop();
    await this.stopMcp();
  }

  /**
   * The task's tab group in the person's browser for a request, when that
   * browser is connected (Handoff's extension); undefined otherwise (the
   * Handoff window).
   */
  private groupFor(
    request: Request
  ): { key: string; title: string } | undefined {
    if (!this.extension.connected) {
      return undefined;
    }
    const decoded = (name: string): string | undefined => {
      const raw = request.headers.get(name);
      if (!raw) {
        return undefined;
      }
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    };
    const key = decoded(BROWSER_GROUP_KEY_HEADER)?.slice(0, GROUP_KEY_MAX);
    return {
      key: key || DEFAULT_GROUP_KEY,
      title: groupTitleOf(decoded(BROWSER_GROUP_TITLE_HEADER)),
    };
  }

  /** The Playwright MCP server for a task's tab group, starting it if needed. */
  private async ensureGroupMcp(group: {
    key: string;
    title: string;
  }): Promise<number> {
    const running = this.groupMcps.get(group.key);
    const alive =
      running !== undefined &&
      (running.child === undefined || running.child.exitCode === null);
    if (running && alive) {
      running.at = Date.now();
      return await running.port;
    }
    const entry: { at: number; child?: ChildProcess; port: Promise<number> } = {
      at: Date.now(),
      port: Promise.resolve(0),
    };
    entry.port = this.spawnMcp(
      this.extension.relayUrl(group.key, group.title),
      (exited) => {
        if (this.groupMcps.get(group.key)?.child === exited) {
          this.groupMcps.delete(group.key);
        }
      }
    ).then(
      ({ child, port }) => {
        entry.child = child;
        return port;
      },
      (error: unknown) => {
        this.groupMcps.delete(group.key);
        throw error;
      }
    );
    this.groupMcps.set(group.key, entry);
    this.groupReaper ??= setInterval(() => this.reapGroups(), GROUP_REAP_MS);
    return await entry.port;
  }

  private stopGroupMcp(key: string): void {
    const entry = this.groupMcps.get(key);
    this.groupMcps.delete(key);
    entry?.child?.kill();
  }

  /** A task's group nobody used for a while: its server stops, the group folds. */
  private reapGroups(): void {
    const now = Date.now();
    for (const [key, entry] of this.groupMcps) {
      if (now - entry.at > GROUP_IDLE_MS) {
        this.log(`browser: tidied the tab group ${key}`);
        this.stopGroupMcp(key);
        this.extension.tidy(key).catch(() => undefined);
      }
    }
  }

  /** The Handoff window's DevTools port, unless `sessionId` is in the person's browser. */
  private windowPort(sessionId: string | undefined): number | undefined {
    return sessionId && this.sessions.get(sessionId)?.group
      ? undefined
      : this.cdpPort;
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

  /** The access a request's bearer token grants, or undefined. */
  private accessOf(request: Request): BrowserAccess | undefined {
    const header = request.headers.get("authorization") ?? "";
    const given = Buffer.from(header.replace(BEARER, ""));
    for (const [token, access] of this.tokens) {
      const expected = Buffer.from(token);
      if (
        given.length === expected.length &&
        timingSafeEqual(given, expected)
      ) {
        return access;
      }
    }
    return undefined;
  }

  /** Remembers the element names of every snapshot an agent got. */
  private learnNames(text: string): void {
    const sources = [
      text,
      ...snapshotFilesOf(text)
        .filter((path) => path.startsWith(this.outputDir))
        .map((path) => readText(path)),
    ];
    for (const source of sources) {
      for (const [ref, name] of refNames(source)) {
        this.names.delete(ref);
        this.names.set(ref, name);
      }
    }
    for (const ref of this.names.keys()) {
      if (this.names.size <= MAX_REF_NAMES) {
        break;
      }
      this.names.delete(ref);
    }
  }

  /**
   * Before an agent session's first action: its own tab. Playwright starts
   * every session on the newest tab, which may be the start page or a site
   * the person is using, so a fresh tab is opened unless the current one is
   * blank or a page an agent left (no agent on it for a while), so each
   * turn doesn't stack one more tab.
   */
  private async ownTab(port: number, sessionId: string): Promise<void> {
    if (this.sessions.has(sessionId)) {
      return;
    }
    this.sessions.set(sessionId, {});
    for (const id of this.sessions.keys()) {
      if (this.sessions.size <= MAX_SESSIONS) {
        break;
      }
      this.sessions.delete(id);
    }
    // A frozen tab doesn't answer: start the agent on a fresh one then.
    const listed = await mcpCall(port, sessionId, {
      id: "handoff-tabs",
      method: "tools/call",
      params: { name: "browser_tabs", arguments: { action: "list" } },
    })
      .then((result) => tabsOf(responseText(result.text)))
      .catch(() => undefined);
    const current = listed
      ? listed.find((tab) => tab.current)
      : { current: true, index: -1, title: "", url: "" };
    const lastAgentAt = current ? this.agentPages.get(current.url) : undefined;
    const reusable =
      current?.url === "about:blank" ||
      (lastAgentAt !== undefined && Date.now() - lastAgentAt > WORKING_MS);
    let tabs = listed;
    if (current && !reusable) {
      const opened = await mcpCall(port, sessionId, {
        id: "handoff-new-tab",
        method: "tools/call",
        params: { name: "browser_tabs", arguments: { action: "new" } },
      });
      tabs = tabsOf(responseText(opened.text));
    }
    // What it had, so a tab a page opens later is named to it (newTabs).
    this.sessions.set(sessionId, tabs?.length ? { tabs } : {});
  }

  /**
   * Before a screenshot: the agent's tab in front (Chrome doesn't paint a
   * background tab) and without the banner (it isn't the site's).
   */
  private async readyForScreenshot(
    port: number,
    sessionId: string
  ): Promise<void> {
    await frontTab(port, sessionId);
    const page = this.sessions.get(sessionId)?.page;
    if (page && this.cdpPort) {
      await evaluateOn(this.cdpPort, page, HIDE_BANNER_SCRIPT).catch(
        () => undefined
      );
    }
  }

  /** Notes what an agent just did; shows the banner on its tab. */
  private noteActivity(
    call: BrowserToolCall,
    text: string,
    sessionId?: string
  ): void {
    const page = pageUrlOf(text);
    const detail =
      call.name === "browser_navigate"
        ? siteOf(
            typeof call.args.url === "string" ? call.args.url : (page ?? "")
          )
        : this.names.get(String(call.args.target ?? "")) ||
          (typeof call.args.element === "string" ? call.args.element : "");
    const words = activityWords(call.name, detail || undefined);
    this.activity = { at: Date.now(), words };
    if (page) {
      this.agentPages.delete(page);
      this.agentPages.set(page, Date.now());
      for (const url of this.agentPages.keys()) {
        if (this.agentPages.size <= MAX_SESSIONS) {
          break;
        }
        this.agentPages.delete(url);
      }
    }
    const ownPage =
      this.runtimeUrl !== undefined && page?.startsWith(this.runtimeUrl);
    const windowPort = this.windowPort(sessionId);
    if (page && windowPort && !ownPage) {
      evaluateOn(windowPort, page, agentBannerScript(words)).catch(
        () => undefined
      );
    }
  }

  /** The DevTools socket of the browser the MCP server drives. */
  private async devToolsSocket(): Promise<string | undefined> {
    const own = await this.ownBrowser();
    if (own) {
      return devToolsSocketUrl(readText(join(own.dir, "DevToolsActivePort")));
    }
    if (!this.cdpPort) {
      return undefined;
    }
    const version = (await fetch(`${cdpUrl(this.cdpPort)}/json/version`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
      .then((response) => response.json())
      .catch(() => ({}))) as { webSocketDebuggerUrl?: unknown };
    return typeof version.webSocketDebuggerUrl === "string"
      ? version.webSocketDebuggerUrl
      : undefined;
  }

  /** The request check's DevTools connection (before an agent's tab opens). */
  private async connectNetwork(): Promise<void> {
    const url = await this.devToolsSocket();
    if (!url) {
      throw new Error("no DevTools socket");
    }
    await this.network.ensure(url);
  }

  /** A refusal as the tool's error. */
  private refusal(call: BrowserToolCall, words: string): Response {
    this.log(`browser: refused ${call.name}: ${words}`);
    return new Response(toolError(call.id, words), {
      headers: { "content-type": "application/json" },
    });
  }

  /**
   * The proxy's verdict on a call: a refusal, or whether to watch the
   * page's requests while it runs (it said it only looks).
   */
  private gate(
    call: BrowserToolCall,
    access: BrowserAccess,
    sessionId: string | undefined
  ): Response | { watch: boolean } {
    const page = sessionId ? this.sessions.get(sessionId)?.page : undefined;
    const verdict = gateToolCall(call, {
      access,
      site: siteOf(page ?? "") ?? "this site",
    });
    if ("refusal" in verdict) {
      const declaration = declarationOf(call);
      if (declaration.effect === "change" && declaration.summary) {
        this.activity = {
          at: Date.now(),
          words: `waiting for your OK: ${declaration.summary}`,
        };
      }
      return this.refusal(call, verdict.refusal);
    }
    return verdict;
  }

  /** Starts watching the page's requests, or a refusal when it can't. */
  private async watchRequests(
    call: BrowserToolCall,
    sessionId: string | undefined,
    port: number
  ): Promise<NetworkWatch | Response> {
    try {
      await this.connectNetwork();
      const session = sessionId ? this.sessions.get(sessionId) : undefined;
      const tabIds = await this.network.coverAgentTab(
        session?.page,
        sessionId ? () => markTab(port, sessionId) : undefined
      );
      if (session) {
        session.tabIds = tabIds;
      }
      if (!tabIds) {
        return this.refusal(
          call,
          "Handoff can't tell which tab is yours (another tab is on the same page), so it can't check what this sends. Open the page in a new tab (browser_tabs new, then navigate) and do it there."
        );
      }
      // Only its own tabs: another agent's requests meanwhile go on.
      return this.network.open(tabIds.length > 0 ? tabIds : undefined);
    } catch (error) {
      this.log(
        `browser: can't check requests: ${error instanceof Error ? error.message : String(error)}`
      );
      return this.refusal(
        call,
        "The browser's safety check isn't ready (it watches what a page sends). Try again in a moment."
      );
    }
  }

  /**
   * A Playwright timeout in plain words (stuckOf), and a navigation that
   * turned into a download said as one. A page that never loaded is
   * stopped, so the tab doesn't change under the agent later.
   */
  private async plainResult(
    call: BrowserToolCall,
    raw: string,
    port: number,
    sessionId: string | undefined
  ): Promise<string> {
    const text = responseText(raw);
    if (startedDownload(text)) {
      await this.downloads.settle(DOWNLOAD_WAIT_MS);
      const url = typeof call.args.url === "string" ? call.args.url : undefined;
      return withResult(
        raw,
        downloadedWords(url, this.downloads.hasNews()),
        false
      );
    }
    const stuck = stuckOf(text);
    if (!stuck) {
      return raw;
    }
    this.log(`browser: ${call.name} ${stuck.kind} after ${stuck.ms} ms`);
    if (stuck.kind === "frozen") {
      const replaced = await this.replaceFrozenTab(port, sessionId, stuck.ms);
      if (replaced) {
        return withResult(raw, `### Page not responding\n${replaced}`, true);
      }
    }
    if (stuck.kind === "navigation") {
      // Playwright can't act on a tab mid-navigation; DevTools can.
      const page = sessionId ? this.sessions.get(sessionId)?.page : undefined;
      await this.network
        .stopLoading([stuck.url, ...(page ? [page] : [])])
        .catch(() => false);
    }
    const words = stuckWords(stuck);
    return withResult(raw, words.text, words.isError);
  }

  /**
   * The PDF the agent's tab shows, read (the viewer has nothing to
   * snapshot): fetched again in the tab with its cookies, kept with the
   * downloads, its text in a `.txt` beside it. Undefined when the tab
   * isn't on a PDF.
   */
  private async pdfInTab(
    port: number,
    sessionId: string,
    url: string
  ): Promise<{ path?: string; pdf: PdfReport } | undefined> {
    const known = this.pdfPages.get(url);
    if (known) {
      return known;
    }
    const evaluate = (fn: string, timeoutMs?: number) =>
      mcpCall(
        port,
        sessionId,
        {
          id: "handoff-pdf",
          method: "tools/call",
          params: { name: "browser_evaluate", arguments: { function: fn } },
        },
        timeoutMs
      ).then((result) => evaluateResult(responseText(result.text)));
    const type = await evaluate("() => document.contentType").catch(
      () => undefined
    );
    if (type !== PDF_CONTENT_TYPE) {
      return undefined;
    }
    const fetched = (await evaluate(PDF_BYTES_SCRIPT, PDF_FETCH_MS).catch(
      (error: unknown) => ({
        error: error instanceof Error ? error.message : String(error),
      })
    )) as { data?: unknown; error?: unknown } | undefined;
    let found: { path?: string; pdf: PdfReport };
    if (typeof fetched?.data === "string") {
      const bytes = new Uint8Array(Buffer.from(fetched.data, "base64"));
      const last = new URL(url).pathname.split("/").at(-1) ?? "";
      const name = safeFileName(decodeURIComponent(last), "document.pdf");
      const path = this.downloads.keep(
        name.toLowerCase().endsWith(".pdf") ? name : `${name}.pdf`,
        bytes
      );
      found = { path, pdf: await readPdf(bytes, `${path}.txt`) };
    } else {
      found = {
        pdf: {
          error:
            typeof fetched?.error === "string"
              ? fetched.error
              : "the tab didn't give it",
        },
      };
    }
    if (!found.path) {
      // Not remembered: it may read next time.
      return found;
    }
    this.pdfPages.set(url, found);
    for (const key of this.pdfPages.keys()) {
      if (this.pdfPages.size <= MAX_PDF_PAGES) {
        break;
      }
      this.pdfPages.delete(key);
    }
    return found;
  }

  /**
   * What the page did beyond the call's own answer: tabs it opened, files
   * it downloaded, a PDF it shows.
   */
  private async pageNotes(
    call: BrowserToolCall,
    text: string,
    port: number,
    sessionId: string | undefined
  ): Promise<string[]> {
    const notes: string[] = [];
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    const tabs = tabsOf(text);
    if (session && tabs.length > 0) {
      const added =
        session.tabs && call.name !== "browser_tabs"
          ? newTabs(session.tabs, tabs)
          : [];
      if (added.length > 0) {
        notes.push(newTabsWords(added));
      }
      session.tabs = tabs;
    }
    await this.downloads.settle(DOWNLOAD_WAIT_MS);
    const downloaded = this.downloads.take();
    if (downloaded.length > 0) {
      notes.push(downloadsWords(downloaded));
    }
    const url = pageUrlOf(text) ?? tabs.find((tab) => tab.current)?.url;
    const ours =
      this.runtimeUrl !== undefined && url?.startsWith(this.runtimeUrl);
    if (session && sessionId && url && !ours && session.pdfChecked !== url) {
      session.pdfChecked = url;
      const pdf = await this.pdfInTab(port, sessionId, url);
      if (pdf) {
        notes.push(pdfPageWords(url, pdf.path, pdf.pdf));
      }
    }
    return notes;
  }

  /** A file the browser tools saved (a page snapshot), never one elsewhere. */
  private savedFile(path: string): string | undefined {
    const full = resolvePath(path);
    if (!full.startsWith(`${resolvePath(this.outputDir)}${sep}`)) {
      return undefined;
    }
    try {
      return readFileSync(full, "utf8");
    } catch {
      return undefined;
    }
  }

  /**
   * A tool result is one message: read it to learn the page's element
   * names (for the banner), what the agent did and where. A "look" call
   * whose page tried to send something gets a note on what was held back;
   * a page that hung, a new tab, a download or a PDF gets one too.
   */
  private async afterCall(
    call: BrowserToolCall,
    sessionId: string | undefined,
    port: number,
    upstream: Response,
    headers: Headers,
    watch: NetworkWatch | undefined,
    inlineFiles = false
  ): Promise<Response> {
    const raw = await this.plainResult(
      call,
      await upstream.text(),
      port,
      sessionId
    );
    watch?.close();
    const text = responseText(raw);
    this.learnNames(text);
    const page = pageUrlOf(text);
    if (sessionId && page) {
      this.sessions.set(sessionId, {
        ...this.sessions.get(sessionId),
        page,
      });
    }
    this.noteActivity(call, text, sessionId);
    // Held while it ran, or after the agent's last call answered.
    const tabIds = sessionId ? this.sessions.get(sessionId)?.tabIds : undefined;
    const held = [
      ...this.network.takeLate(tabIds?.length ? tabIds : undefined),
      ...(watch?.held ?? []),
    ];
    if (held.length > 0) {
      this.activity = {
        at: Date.now(),
        words: `held back what the page tried to send to ${siteOf(held[0]?.url ?? "") ?? "a site"}`,
      };
    }
    const notes = [
      ...(held.length > 0 ? [heldWords(call.name, held)] : []),
      ...(await this.pageNotes(call, text, port, sessionId)),
      // A sign-in page: the person signs in, never the agent.
      ...((await this.asksSecret(page, sessionId)) ? [SIGNIN_NOTE] : []),
    ];
    const noted = notes.reduce((body, note) => withNote(body, note), raw);
    const answer = inlineFiles
      ? withInlinedFiles(noted, (path) => this.savedFile(path))
      : noted;
    return new Response(answer, { status: upstream.status, headers });
  }

  /**
   * Before a call goes to the MCP server: the window and server up, the
   * session's own tab, and the request watch when the call said it looks.
   */
  private async readyFor(
    call: BrowserToolCall | undefined,
    sessionId: string | undefined,
    watching: boolean,
    group?: { key: string; title: string }
  ): Promise<Response | { port: number; watch?: NetworkWatch }> {
    if (group) {
      return await this.readyInGroup(call, sessionId, group);
    }
    if (call && !(await this.ownBrowser())) {
      // The first tool call opens the window (visible: the user sees it).
      await this.ensureWindow();
    }
    const port = await this.ensureMcp();
    if (!call) {
      return { port };
    }
    // Connected before the agent's tab opens, so that tab is known as its.
    await this.connectNetwork().catch(() => undefined);
    if (sessionId) {
      await this.ownTab(port, sessionId);
      if (call.name === "browser_take_screenshot") {
        await this.readyForScreenshot(port, sessionId);
      }
    }
    if (!watching) {
      if (BROWSER_ACTING_TOOLS.includes(call.name)) {
        const tabIds = this.sessions.get(sessionId ?? "")?.tabIds;
        this.network.disarm(tabIds?.length ? tabIds : undefined);
      }
      return { port };
    }
    const watch = await this.watchRequests(call, sessionId, port);
    return watch instanceof Response ? watch : { port, watch };
  }

  /**
   * Before a call in the person's own browser: the task group's server up
   * and the session's own tab in that group. Their browser has no request
   * watch (it is reached through the extension, not DevTools); the declared
   * effect and "Ask me first" still gate every call (gate).
   */
  private async readyInGroup(
    call: BrowserToolCall | undefined,
    sessionId: string | undefined,
    group: { key: string; title: string }
  ): Promise<{ port: number }> {
    const port = await this.ensureGroupMcp(group);
    if (call && sessionId) {
      const known = this.sessions.get(sessionId);
      if (known && known.group !== group.key) {
        // Was in the Handoff window (or another group): starts afresh.
        this.sessions.delete(sessionId);
      }
      await this.ownTab(port, sessionId);
      this.sessions.set(sessionId, {
        ...this.sessions.get(sessionId),
        group: group.key,
      });
    }
    return { port };
  }

  /** Whether the agent's tab shows a password or one-time-code field. */
  private async asksSecret(
    page: string | undefined,
    sessionId: string | undefined
  ): Promise<boolean> {
    if (!page || page.startsWith(this.runtimeUrl ?? "-")) {
      return false;
    }
    const group = sessionId ? this.sessions.get(sessionId)?.group : undefined;
    if (group) {
      const fields = (await this.extension
        .evaluate(group, page, PAGE_FIELDS_SCRIPT)
        .catch(() => undefined)) as { secret?: unknown } | undefined;
      return fields?.secret === true;
    }
    if (!this.cdpPort) {
      return false;
    }
    const fields = await probePage(this.cdpPort, page).catch(() => undefined);
    return fields?.secret === true;
  }

  /** Tells the session's run (its card) where a sign-in request is. */
  private emitSignin(
    pending: PendingSignin,
    state: SigninState,
    detected?: boolean
  ): void {
    const watcher = pending.handoffSession
      ? this.signinWatchers.get(pending.handoffSession)
      : undefined;
    watcher?.({
      id: pending.id,
      site: pending.site,
      reason: pending.reason,
      state,
      ...(detected ? { detected: true } : {}),
    });
  }

  /**
   * While a sign-in waits: the banner on the agent's tab (again after each
   * page load) and Handoff's own check that the person finished, twice in
   * a row (`signinFinished`).
   */
  private async watchSignin(
    pending: PendingSignin,
    port: number,
    before: PageProbe | undefined,
    settled: () => boolean
  ): Promise<void> {
    const pollMs = this.options.signinPollMs ?? SIGNIN_POLL_MS;
    const origin = before ? new URL(before.url).origin : undefined;
    let finishedOnce = false;
    while (!settled()) {
      // biome-ignore lint/performance/noAwaitInLoops: one look at a time.
      await sleep(pollMs);
      const tab = pending.mcpSession
        ? await currentTab(port, pending.mcpSession).catch(() => undefined)
        : undefined;
      const windowPort = this.windowPort(pending.mcpSession);
      if (settled() || !(tab && windowPort)) {
        continue;
      }
      await evaluateOn(
        windowPort,
        tab.url,
        signinBannerScript(pending.site)
      ).catch(() => undefined);
      if (!(before && origin)) {
        continue;
      }
      const now = await probePage(windowPort, tab.url, [origin, tab.url]).catch(
        () => undefined
      );
      const finished = now !== undefined && signinFinished(before, now);
      if (finished && finishedOnce) {
        pending.settle("signed-in", true);
        return;
      }
      finishedOnce = finished;
    }
  }

  /**
   * `browser_request_signin`: the agent hit a sign-in. Its tab comes to the
   * front with a banner, the session's card asks the person to sign in, and
   * the call waits (an event stream with a comment every 15 s) until the
   * person says they're signed in or not now, Handoff sees the sign-in
   * finish, the wait runs out, or the CLI goes away.
   */
  private async requestSignin(
    call: BrowserToolCall,
    request: Request,
    port: number,
    mcpSession: string | undefined
  ): Promise<Response> {
    let tab = mcpSession
      ? await currentTab(port, mcpSession).catch(() => undefined)
      : undefined;
    const asked = signinRequestOf(call.args, tab?.url);
    if ("error" in asked) {
      return jsonText(signinResult(call.id, asked.error, true));
    }
    // Without an MCP session there is no run to remember it for.
    const refusedKey = mcpSession ? `${mcpSession} ${asked.site}` : undefined;
    const refused = refusedKey
      ? this.refusedSignins.get(refusedKey)
      : undefined;
    if (refused) {
      return jsonText(
        signinResult(call.id, signinRepeatRefusal(asked.site, refused), true)
      );
    }
    if (
      [...this.signins.values()].some((item) => item.mcpSession === mcpSession)
    ) {
      return jsonText(
        signinResult(
          call.id,
          "You already asked the person to sign in: wait for that answer.",
          true
        )
      );
    }
    // Asked before opening the site: open it, so there is a page to sign in on.
    const blank = !tab || tab.url === "about:blank";
    if (blank && mcpSession && safeOpenUrl(asked.site)) {
      await mcpCall(port, mcpSession, {
        id: "handoff-signin-open",
        method: "tools/call",
        params: {
          name: "browser_navigate",
          arguments: { url: safeOpenUrl(asked.site) },
        },
      }).catch(() => undefined);
      tab = await currentTab(port, mcpSession).catch(() => undefined);
    }
    // The tab comes to the front alongside the card, never before it: with
    // another run's tab in front, selecting this one can take Playwright
    // MCP many seconds (a background tab doesn't render), and the person
    // would see nothing meanwhile.
    if (mcpSession) {
      frontTab(port, mcpSession).catch(() => undefined);
    }
    const signinPort = this.windowPort(mcpSession);
    const before =
      tab && signinPort
        ? await probePage(signinPort, tab.url).catch(() => undefined)
        : undefined;
    const waitMs = this.options.signinWaitMs ?? BROWSER_SIGNIN_WAIT_MS;
    const handoffSession =
      request.headers.get(BROWSER_SESSION_HEADER) ?? undefined;
    let outcome: { detected?: boolean; state: SigninState } | undefined;
    let answer: (value: { detected?: boolean; state: SigninState }) => void =
      () => undefined;
    const answered = new Promise<{ detected?: boolean; state: SigninState }>(
      (resolve) => {
        answer = resolve;
      }
    );
    const pending: PendingSignin = {
      id: randomUUID(),
      ...(handoffSession ? { handoffSession } : {}),
      ...(mcpSession ? { mcpSession } : {}),
      site: asked.site,
      reason: asked.reason,
      settle: (state, detected) => {
        if (outcome) {
          return;
        }
        outcome = { state, ...(detected ? { detected } : {}) };
        this.signins.delete(pending.id);
        if (refusedKey && SIGNIN_FINAL_STATES.has(state)) {
          this.refusedSignins.set(refusedKey, state);
          for (const key of this.refusedSignins.keys()) {
            if (this.refusedSignins.size <= SIGNIN_REFUSED_MAX) {
              break;
            }
            this.refusedSignins.delete(key);
          }
        }
        this.log(`browser: sign-in to ${asked.site}: ${state}`);
        this.activity = {
          at: Date.now(),
          words:
            state === "signed-in"
              ? `went on after you signed in to ${asked.site}`
              : `stopped waiting for a sign-in to ${asked.site}`,
        };
        this.emitSignin(pending, state, detected);
        if (mcpSession && signinPort) {
          const cdp = signinPort;
          currentTab(port, mcpSession)
            .then((now) =>
              now ? evaluateOn(cdp, now.url, HIDE_BANNER_SCRIPT) : undefined
            )
            .catch(() => undefined);
        }
        answer(outcome);
      },
    };
    this.signins.set(pending.id, pending);
    this.activity = {
      at: Date.now(),
      words: `is waiting for you to sign in to ${asked.site}`,
    };
    this.log(`browser: sign-in to ${asked.site} asked`);
    this.emitSignin(pending, "waiting");
    if (tab && signinPort) {
      await evaluateOn(
        signinPort,
        tab.url,
        signinBannerScript(asked.site)
      ).catch(() => undefined);
    }
    const timer = setTimeout(() => pending.settle("timed-out"), waitMs);
    request.signal.addEventListener("abort", () => pending.settle("cancelled"));
    this.watchSignin(pending, port, before, () => outcome !== undefined).catch(
      () => undefined
    );
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const send = (text: string) => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            // The CLI went away: the request settles as cancelled.
          }
        };
        send(": waiting for the person to sign in\n\n");
        const beat = setInterval(
          () => send(": still waiting\n\n"),
          SIGNIN_BEAT_MS
        );
        answered
          .then((result) => {
            clearInterval(beat);
            clearTimeout(timer);
            const text = signinAnswerText(
              { site: asked.site, ...result },
              waitMs
            );
            send(`event: message\ndata: ${signinResult(call.id, text)}\n\n`);
            controller.close();
          })
          .catch(() => undefined);
      },
      cancel: () => pending.settle("cancelled"),
    });
    return new Response(body, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      },
    });
  }

  /**
   * The calls the proxy answers itself: a sign-in request (held until the
   * person signs in), and typing on a page that asks for a password.
   */
  private async answeredHere(
    call: BrowserToolCall | undefined,
    request: Request,
    port: number,
    sessionId: string | undefined
  ): Promise<Response | undefined> {
    if (!call) {
      return undefined;
    }
    if (call.name === BROWSER_SIGNIN_TOOL) {
      return await this.requestSignin(call, request, port, sessionId);
    }
    const page = sessionId ? this.sessions.get(sessionId)?.page : undefined;
    if (
      TYPING_TOOLS.has(call.name) &&
      (await this.asksSecret(page, sessionId))
    ) {
      return this.refusal(call, SECRET_PAGE_REFUSAL);
    }
    return undefined;
  }

  /** How long a call may take before its page counts as frozen. */
  private deadlineFor(call: BrowserToolCall): number {
    return callDeadlineMs(call.name, call.args, this.options.callDeadlineMs);
  }

  /**
   * A tool call, on to Playwright and its answer back (afterCall). A call
   * on a frozen page would never answer: past its deadline the agent is
   * told so, and goes on.
   */
  private async forwardCall(
    call: BrowserToolCall,
    request: Request,
    text: string,
    port: number,
    watch: NetworkWatch | undefined
  ): Promise<Response> {
    const sessionId = request.headers.get("mcp-session-id") ?? undefined;
    const waitMs = this.deadlineFor(call);
    const deadline = AbortSignal.timeout(waitMs);
    try {
      const upstream = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: request.method,
        headers: forwardHeaders(request.headers),
        // The declared fields are Handoff's, not Playwright's.
        body: withoutDeclaredFields(text),
        signal: AbortSignal.any([request.signal, deadline]),
      });
      return await this.afterCall(
        call,
        sessionId,
        port,
        upstream,
        answerHeaders(upstream),
        watch,
        request.headers.get(BROWSER_INLINE_HEADER) === "1"
      );
    } catch (error) {
      if (!deadline.aborted || request.signal.aborted) {
        throw error;
      }
      watch?.close();
      this.log(`browser: ${call.name} didn't answer in ${waitMs} ms`);
      const replaced = await this.replaceFrozenTab(port, sessionId, waitMs);
      return this.refusal(call, replaced ?? frozenSentence(waitMs));
    }
  }

  /**
   * A frozen agent tab is closed and the session given a fresh one (what
   * it asks of the frozen one would never answer, and its later calls wait
   * behind it): what the agent is told, or undefined when that tab can't
   * be told apart.
   */
  private async replaceFrozenTab(
    port: number,
    sessionId: string | undefined,
    waitedMs: number
  ): Promise<string | undefined> {
    const page = sessionId ? this.sessions.get(sessionId)?.page : undefined;
    if (!(sessionId && page)) {
      return undefined;
    }
    const closed = await this.network.closeFrozenTab(page).catch(() => false);
    if (!closed) {
      return undefined;
    }
    this.log(`browser: closed a frozen tab on ${page}`);
    const opened = await mcpCall(port, sessionId, {
      id: "handoff-new-tab",
      method: "tools/call",
      params: { name: "browser_tabs", arguments: { action: "new" } },
    }).catch(() => undefined);
    const session = this.sessions.get(sessionId);
    if (session) {
      session.page = undefined;
      session.tabs = opened ? tabsOf(responseText(opened.text)) : undefined;
    }
    return replacedTabSentence(page, waitedMs);
  }

  /** `/browser/mcp`: forwards an agent's MCP request to the server. */
  private async proxy(request: Request): Promise<Response> {
    const access = this.accessOf(request);
    if (!access) {
      return errorResponse(401, "unauthorized", "Missing or invalid token.");
    }
    const { body, text, calls } = await mcpBodyOf(request);
    if (calls.length > 1) {
      return errorResponse(400, "bad_request", "One tool call at a time.");
    }
    const [call] = calls;
    const sessionId = request.headers.get("mcp-session-id") ?? undefined;
    const verdict = call
      ? this.gate(call, access, sessionId)
      : { watch: false };
    if (verdict instanceof Response) {
      return verdict;
    }
    const group = this.groupFor(request);
    const answer = this.answerProxied(request, {
      body,
      text,
      call,
      sessionId,
      watching: verdict.watch,
      group,
    });
    // A sign-in waits for the person (up to 10 minutes) on purpose; every
    // other call is answered within its bound, ready or not.
    if (!call || call.name === BROWSER_SIGNIN_TOOL) {
      return await answer;
    }
    const boundMs = proxyDeadlineMs(this.deadlineFor(call));
    return await withinDeadline(answer, boundMs, () => {
      this.log(`browser: ${call.name} took over ${boundMs} ms; answered`);
      return this.refusal(call, unansweredSentence(boundMs));
    });
  }

  /** A gated `/browser/mcp` request, ready, on to the server and back. */
  private async answerProxied(
    request: Request,
    input: {
      body: ArrayBuffer | undefined;
      call: BrowserToolCall | undefined;
      group: { key: string; title: string } | undefined;
      sessionId: string | undefined;
      text: string;
      watching: boolean;
    }
  ): Promise<Response> {
    const { body, call, group, sessionId, text } = input;
    let watch: NetworkWatch | undefined;
    // Tabs that open during an agent's call are its own (never the person's).
    const endAgentCall =
      call && !group ? this.network.beginAgentCall() : undefined;
    try {
      const ready = await this.readyFor(call, sessionId, input.watching, group);
      if (ready instanceof Response) {
        return ready;
      }
      const { port } = ready;
      ({ watch } = ready);
      const own = await this.answeredHere(call, request, port, sessionId);
      if (own) {
        watch?.close();
        return own;
      }
      if (call) {
        return await this.forwardCall(call, request, text, port, watch);
      }
      const upstream = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: request.method,
        headers: forwardHeaders(request.headers),
        ...(body ? { body } : {}),
        signal: request.signal,
      });
      return await passOn(
        upstream,
        answerHeaders(upstream),
        asksToolList(text)
      );
    } catch (error) {
      watch?.close();
      const message = error instanceof Error ? error.message : String(error);
      this.log(`browser: ${message}`);
      return errorResponse(503, "busy", message);
    } finally {
      endAgentCall?.();
    }
  }

  /** What the start page shows: connected, and what an agent is doing. */
  private async startState(): Promise<Record<string, unknown>> {
    const connected = (await this.running()) && existsSync(this.mcpCli());
    const { activity } = this;
    const waiting = this.signins.size > 0;
    return {
      connected,
      agent: activity
        ? {
            working: waiting || Date.now() - activity.at < WORKING_MS,
            words: activity.words,
            at: activity.at,
          }
        : null,
    };
  }

  /**
   * "Try it" on the start page: opens the try page in a new tab, types and
   * clicks, through the same MCP server and proxy checks agents use.
   */
  async tryIt(): Promise<void> {
    const port = await this.ensureMcp();
    const init = await mcpCall(port, undefined, {
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "handoff-try-it", version: "1" },
      },
    });
    const { sessionId } = init;
    if (!sessionId) {
      throw new Error("The browser tools didn't answer.");
    }
    await mcpCall(port, sessionId, {
      method: "notifications/initialized",
    });
    await this.ownTab(port, sessionId);
    const act = async (name: string, args: Record<string, unknown>) => {
      const call = { id: name, name, args };
      const result = await mcpCall(port, sessionId, {
        id: name,
        method: "tools/call",
        params: { name, arguments: args },
      });
      const text = responseText(result.text);
      if (text.startsWith("### Error")) {
        throw new Error(text.slice("### Error".length).trim());
      }
      this.learnNames(text);
      this.noteActivity(call, text);
      return text;
    };
    await act("browser_navigate", {
      url: `${this.runtimeUrl ?? ""}${TRY_PATH}`,
    });
    const refOf = (label: string): string | undefined =>
      [...this.names].findLast(([, name]) => name === label)?.[0];
    await act("browser_snapshot", {});
    await act("browser_type", {
      element: TRY_FIELD,
      target: refOf(TRY_FIELD),
      text: TRY_TEXT,
      slowly: true,
    });
    await act("browser_click", {
      element: TRY_BUTTON,
      target: refOf(TRY_BUTTON),
    });
  }

  /** The start page routes (GET pages, a state poll, "Try it"). */
  private async startRoute(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Only the window itself, never a rebound DNS name or another site.
    if (!LOOPBACK_HOSTS.has(url.hostname)) {
      return errorResponse(403, "forbidden", "Open this from Handoff.");
    }
    const html = (content: string) =>
      new Response(content, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy":
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
        },
      });
    if (request.method === "GET" && url.pathname === START_PATH) {
      return html(startPageHtml({ nonce: this.startNonce }));
    }
    if (request.method === "GET" && url.pathname === TRY_PATH) {
      return html(tryPageHtml());
    }
    if (request.method === "GET" && url.pathname === `${START_PATH}/state`) {
      return Response.json(await this.startState(), {
        headers: { "cache-control": "no-store" },
      });
    }
    if (request.method === "POST" && url.pathname === TRY_PATH) {
      if (request.headers.get("x-handoff-start") !== this.startNonce) {
        return errorResponse(403, "forbidden", "Open this from Handoff.");
      }
      try {
        await this.tryIt();
        return Response.json({ ok: true });
      } catch (error) {
        return Response.json({
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return errorResponse(404, "not_found", "No such page.");
  }

  /** `/browser/signin`: the person's answer on a sign-in card. */
  private async signinRoute(
    record: Record<string, unknown>
  ): Promise<Response> {
    const { answer, id, sessionId } = record;
    if (
      typeof sessionId !== "string" ||
      !(answer === "done" || answer === "decline" || answer === "show")
    ) {
      return errorResponse(400, "bad_request", "sessionId and answer.");
    }
    const found = await this.answerSignin({
      sessionId,
      answer,
      ...(typeof id === "string" ? { id } : {}),
    });
    return Response.json({ ok: true, found });
  }

  /**
   * Connect your browser (Settings): a fresh pairing, opened in the
   * person's browser (personBrowserOf), where the extension takes it. The
   * pairing page's addresses come back too (to open by hand).
   */
  async pairExtension(): Promise<{ opened: boolean; urls: string[] }> {
    const { urls } = await this.extension.pair();
    const [url] = urls;
    if (!url) {
      return { opened: false, urls };
    }
    const browser = personBrowserOf(this.extension.status().browser);
    const opened = await (
      this.options.openInBrowser ?? openInPersonBrowser(browser)
    )(url).catch(() => false);
    return { opened, urls };
  }

  /**
   * Install the extension (Settings, until it is in the Chrome Web Store):
   * the browser's extensions page, where the person turns on Developer
   * mode and loads the unpacked copy, shown in the file manager.
   */
  async installExtension(): Promise<{ folder?: string; opened: boolean }> {
    const browser = personBrowserOf(this.extension.status().browser);
    const page = extensionsPageOf(browser?.name);
    const opened = await (
      this.options.openInBrowser ?? openInPersonBrowser(browser)
    )(page).catch(() => false);
    const folder = this.options.extensionDir;
    if (folder) {
      await openFolder(folder).catch(() => undefined);
    }
    return { opened, ...(folder ? { folder } : {}) };
  }

  /** The Settings check of the person's browser (ExtensionBridge.check). */
  async checkExtension(): Promise<ExtensionCheck> {
    if (!this.runtimeUrl) {
      return { ok: false, problem: "Handoff is still starting.", steps: [] };
    }
    return await this.extension.check(`${this.runtimeUrl}${CHECK_PAGE_PATH}`);
  }

  /** `/browser/extension/*`: pair, check, forget the person's browser. */
  private async extensionRoute(
    pathname: string
  ): Promise<Response | undefined> {
    if (pathname === "/browser/extension/pair") {
      return Response.json({ ok: true, ...(await this.pairExtension()) });
    }
    if (pathname === "/browser/extension/install") {
      return Response.json({ ok: true, ...(await this.installExtension()) });
    }
    if (pathname === "/browser/extension/check") {
      return Response.json({ ok: true, check: await this.checkExtension() });
    }
    if (pathname === "/browser/extension/unpair") {
      await this.extension.unpair();
      return Response.json({ ok: true, ...(await this.status()) });
    }
    return undefined;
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
    if (pathname === CHECK_PAGE_PATH && request.method === "GET") {
      return checkPageResponse(request);
    }
    if (pathname === START_PATH || pathname.startsWith(`${START_PATH}/`)) {
      return await this.startRoute(request);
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
      if (pathname === "/browser/signin") {
        return await this.signinRoute(record);
      }
      const extension = await this.extensionRoute(pathname);
      if (extension) {
        return extension;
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
