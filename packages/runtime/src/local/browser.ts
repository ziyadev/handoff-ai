/**
 * The Browser on the user's computer (docs/browser.md): the person's own
 * Chrome (or another Chromium) with Handoff's extension. There is one
 * browser and no other: no window of Handoff's own, nothing to pick.
 *
 * - Settings > Connections > Browser installs the extension, pairs it
 *   (a token only, never a cookie or a password) and checks it.
 * - Every agent's calls go to `/browser/mcp` (bearer `browserToken`). Each
 *   thread's tabs are one tab group, titled after it; one Playwright MCP
 *   server per group drives them through the extension's relay
 *   (browser-extension.ts).
 * - While the Browser isn't connected, a tool call is refused with a clear
 *   error (`BROWSER_NOT_CONNECTED`), and the thread gets a card that opens
 *   Settings > Browser (`report`). Nothing falls back to another window.
 * - The proxy gates every call the same way for every agent: the declared
 *   effect and Ask me first, the request check while a "look" call runs
 *   (browser-request-check.ts), the sign-in page refusal, the agent's own
 *   tab, and bounded time.
 * - A group's tabs, as the extension tells them, are reported to Convex
 *   (`report`, kind "tabs"): the thread's Tabs strip.
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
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
import {
  callDeadlineMs,
  downloadedWords,
  downloadsWords,
  frozenSentence,
  NAVIGATION_TIMEOUT_MS,
  newTabs,
  newTabsWords,
  proxyDeadlineMs,
  replacedTabSentence,
  startedDownload,
  stuckOf,
  stuckWords,
  unansweredSentence,
  withinDeadline,
} from "../browser-notes.ts";
import type { SigninEvent, SigninState } from "../browser-signin.ts";
import {
  PAGE_FIELDS_SCRIPT,
  SECRET_PAGE_REFUSAL,
  SIGNIN_FINAL_STATES,
  SIGNIN_NOTE,
  signinAnswerText,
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
  BROWSER_NOT_CONNECTED,
  BROWSER_NOT_CONNECTED_TEXT,
  BROWSER_SESSION_HEADER,
  BROWSER_SIGNIN_TOOL,
  BROWSER_SIGNIN_WAIT_MS,
  BROWSER_TOKEN_LABEL,
  browserTurn,
  siteOf,
} from "../browser-spec.ts";
import { errorResponse, isAuthorized, readJson } from "../http.ts";
import {
  activityWords,
  agentBannerScript,
  HIDE_BANNER_SCRIPT,
  signinBannerScript,
} from "./browser-banner.ts";
import { BrowserDownloads } from "./browser-downloads.ts";
import type { ExtensionCheck, ExtensionDownload } from "./browser-extension.ts";
import {
  CHECK_COOKIE,
  ExtensionBridge,
  groupTitleOf,
} from "./browser-extension.ts";
import type { RequestWatch } from "./browser-request-check.ts";
import { TAB_MARK } from "./browser-request-check.ts";
import { openFolder } from "./open-folder.ts";

export interface DetectedBrowser {
  /** "Google Chrome", "Microsoft Edge", "Chromium" ... */
  name: string;
  path: string;
}

/** Settings > Connections > Browser. */
export interface BrowserStatus {
  /** "Google Chrome", "Microsoft Edge", "Brave", while connected. */
  browser?: string;
  /** Connected now: the extension is on and paired. */
  connected: boolean;
  /** The unpacked extension to load (Settings' install step). */
  folder?: string;
  /** Paired once (Connect), whether or not it's on now. */
  paired: boolean;
  version?: string;
}

/** What the runtime tells Convex about the Browser (`/browser/report`). */
export type BrowserReport =
  | {
      /** The tab the last call acted on, and when. */
      acted?: { at: number; tabId: number };
      key: string;
      kind: "tabs";
      tabs: {
        favIconUrl?: string;
        tabId: number;
        title: string;
        url: string;
      }[];
    }
  | {
      key: string;
      kind: "not-connected";
      /** The Handoff session (or orchestrator) whose call it was. */
      session?: string;
    };

export interface BrowserServiceOptions {
  /** The proxy's wait for a tool call before the page counts as frozen (tests). */
  callDeadlineMs?: number;
  dataDir: string;
  /** Handoff's extension, unpacked (desktop resources): "Load unpacked" points here. */
  extensionDir?: string;
  /** Handoff's extension ids (tests: the unpacked copy's). */
  extensionIds?: readonly string[];
  /** The bridge's ports (tests: their own, so runs don't meet). */
  extensionPorts?: readonly number[];
  log?: (message: string) => void;
  /** `@playwright/mcp`'s cli.js (the desktop host passes the bundled one). */
  mcpCli?: string;
  /** Playwright's wait for a page to load (`NAVIGATION_TIMEOUT_MS`; tests). */
  navigationTimeoutMs?: number;
  /** How long a call waits for a paired Browser to come back (tests: shorter). */
  notConnectedWaitMs?: number;
  /** Opens a page in the person's browser (tests: their own way). */
  openInBrowser?: (url: string) => Promise<boolean>;
  /** Tells Convex (the thread's tabs, a call refused for no Browser). */
  report?: (report: BrowserReport) => Promise<void>;
  serviceSecret: string;
  /** How often a waiting sign-in shows its banner again (tests: faster). */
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
  settle: (state: SigninState) => void;
  site: string;
}

/** What a person can say on the card. */
export type SigninAnswer = "decline" | "done" | "show";

/** An agent MCP session: its group, its tab, what it last saw. */
interface AgentSession {
  group: string;
  page?: string;
  /** Its tab, once told apart (the request check covers it). */
  tabId?: number;
  tabs?: ListedTab[];
}

interface Group {
  key: string;
  title: string;
}

const MCP_WAIT_MS = 30_000;
const POLL_MS = 200;
const PROBE_TIMEOUT_MS = 1500;
/** Old screenshots go past this (Playwright MCP's own eviction). */
const OUTPUT_MAX_BYTES = 1024 * 1024 * 1024;
const MAX_URL_LENGTH = 2048;
/** The Settings check's page (in the Browser). */
const CHECK_PAGE_PATH = "/browser/extension/check-page";
/** The tab group of calls that name no thread. */
const DEFAULT_GROUP_KEY = "handoff";
const GROUP_KEY_MAX = 200;
/** A thread's tab group unused this long is folded and its server stopped. */
const GROUP_IDLE_MS = 10 * 60_000;
const GROUP_REAP_MS = 60_000;
/** A group's tab changes are told to Convex together, this soon after. */
const TABS_REPORT_MS = 400;
/** A paired Browser that just went away (Chrome restarting) gets this long. */
const NOT_CONNECTED_WAIT_MS = 3000;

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

/** How often a waiting sign-in shows its banner again (after page loads). */
const SIGNIN_POLL_MS = 1500;
/** A comment on the waiting call's stream, so no client gives up on it. */
const SIGNIN_BEAT_MS = 15_000;
/** Turned-down sign-in sites remembered (one run asks for a few at most). */
const SIGNIN_REFUSED_MAX = 200;
/** Tools that type into a page (refused where it asks for a password). */
const TYPING_TOOLS = new Set(["browser_type", "browser_fill_form"]);

/** A page agents were on counts as in use this long after their last call. */
const WORKING_MS = 15_000;
/** Snapshot names kept for the banner (refs, newest win). */
const MAX_REF_NAMES = 5000;
/** Agent MCP sessions remembered (each got its own tab once). */
const MAX_SESSIONS = 500;
/** The loopback names the check page may be asked for (no DNS rebinding). */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

const BEARER = /^Bearer\s+/iu;

/** The longest one of the proxy's own calls to the MCP server may take. */
const INTERNAL_CALL_MS = 10_000;
/** Marking an agent's tab: quick, or the tab is frozen (then not told apart). */
const MARK_CALL_MS = 2000;
/** How long an answer waits for a download the call started to finish. */
const DOWNLOAD_WAIT_MS = 15_000;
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
 * Chrome / Edge / Chromium installs, best first: Chrome (most people's),
 * Edge (every Windows has it), then Chromium and Brave. Where Settings
 * opens the extensions page and the pairing page.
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

/** An http(s) URL a sign-in may open first; anything else: undefined. */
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

/** One JSON-RPC call to the MCP server in an agent's session. */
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
 * Brings a session's tab to the front of its window. Chrome doesn't paint
 * a background tab, so its screenshot would time out behind another tab.
 * Only screenshots and sign-ins do this: the person may be typing elsewhere.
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
 * The check's page, in the Browser: whether this profile keeps the page's
 * own cookie (it keeps sign-ins). The browser sends it by itself; nothing
 * reads the browser's cookies.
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

/**
 * The tool error of a call made while the Browser isn't connected: plain
 * words for the agent, and `_meta` saying so in a way code can read.
 */
export const notConnectedError = (id: unknown): string =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: id ?? null,
    result: {
      content: [
        { type: "text", text: `### Error\n${BROWSER_NOT_CONNECTED_TEXT}` },
      ],
      isError: true,
      _meta: { [BROWSER_NOT_CONNECTED]: true },
    },
  });

const decodedHeader = (request: Request, name: string): string | undefined => {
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

/** The thread's tab group a request names (a default one otherwise). */
const groupFor = (request: Request): Group => {
  const key = decodedHeader(request, BROWSER_GROUP_KEY_HEADER)?.slice(
    0,
    GROUP_KEY_MAX
  );
  return {
    key: key || DEFAULT_GROUP_KEY,
    title: groupTitleOf(decodedHeader(request, BROWSER_GROUP_TITLE_HEADER)),
  };
};

export class BrowserService {
  private readonly dir: string;
  private readonly outputDir: string;
  private readonly tokens: ReadonlyMap<string, BrowserAccess>;
  private readonly log: (message: string) => void;
  /** Accessible names by snapshot ref (`e12` → "Post"), for the banner. */
  private readonly names = new Map<string, string>();
  /** Agent MCP sessions: their group and their own tab. */
  private readonly sessions = new Map<string, AgentSession>();
  /** Files agents download (they get theirs with their next answer). */
  private readonly downloads: BrowserDownloads;
  /** Pages agents were on, and when (an idle one is reused, not stacked). */
  private readonly agentPages = new Map<string, number>();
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
  /** The Browser, through Handoff's extension. */
  readonly extension: ExtensionBridge;
  /** One Playwright MCP server per thread's tab group. */
  private readonly groupMcps = new Map<
    string,
    { at: number; child?: ChildProcess; port: Promise<number> }
  >();
  private groupReaper: ReturnType<typeof setInterval> | undefined;
  /** Groups whose tabs Convex will hear about shortly, and the tab last acted on. */
  private readonly tabReports = new Map<
    string,
    {
      acted?: { at: number; tabId: number };
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  private runtimeUrl: string | undefined;
  private readonly options: BrowserServiceOptions;

  constructor(options: BrowserServiceOptions) {
    this.options = options;
    this.dir = join(options.dataDir, "browser");
    // Under `presented/`: screenshots an agent links show in the thread
    // (files.ts serves that folder).
    this.outputDir = join(options.dataDir, "presented", "browser");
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
    });
    this.extension = new ExtensionBridge({
      dir: this.dir,
      log: this.log,
      exempt: (url) =>
        this.runtimeUrl !== undefined && url.startsWith(this.runtimeUrl),
      onDownload: (event) => this.onDownload(event),
      onTabs: (key) => this.scheduleTabsReport(key),
      ...(options.extensionIds ? { extensionIds: options.extensionIds } : {}),
      ...(options.extensionPorts ? { ports: options.extensionPorts } : {}),
    });
    mkdirSync(this.dir, { recursive: true });
    // Retired with the separate browser window: its settings and state
    // (at once), its own profile and the Chromium downloaded for it (in
    // the background: they can be large).
    for (const old of ["settings.json", "state.json"]) {
      rmSync(join(this.dir, old), { force: true });
    }
    for (const old of [
      join(this.dir, "profile"),
      join(options.dataDir, "tools", "ms-playwright"),
    ]) {
      rm(old, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** The runtime's own URL (`http://127.0.0.1:14337`), once it listens. */
  setRuntimeUrl(url: string): void {
    this.runtimeUrl = url;
    // The bridge listens from the start: a paired Browser connects by
    // itself, and Settings can pair one.
    this.extension.start();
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
      const port = await this.portOf(pending.mcpSession);
      if (port && pending.mcpSession) {
        await frontTab(port, pending.mcpSession).catch(() => undefined);
        await this.focusSessionTab(pending.mcpSession);
      }
      return true;
    }
    pending.settle(input.answer === "done" ? "signed-in" : "declined");
    return true;
  }

  /** The Browser's state for Settings. */
  status(): BrowserStatus {
    const extension = this.extension.status();
    return {
      connected: extension.connected,
      paired: extension.paired,
      ...(extension.browser ? { browser: extension.browser } : {}),
      ...(extension.version ? { version: extension.version } : {}),
      ...(this.options.extensionDir
        ? { folder: this.options.extensionDir }
        : {}),
    };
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

  /** A Playwright MCP server on a group's relay, once it answers. */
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
        this.log(`browser: MCP server on ${port}`);
        return { child, port };
      }
      await sleep(POLL_MS);
    }
    child.kill();
    throw new Error(
      `The browser tools didn't start${stderr ? `: ${stderr.trim()}` : "."}`
    );
  }

  async stop(): Promise<void> {
    clearInterval(this.groupReaper);
    for (const entry of this.tabReports.values()) {
      clearTimeout(entry.timer);
    }
    for (const key of [...this.groupMcps.keys()]) {
      this.stopGroupMcp(key);
    }
    this.extension.stop();
    await Promise.resolve();
  }

  /** The Playwright MCP server for a thread's tab group, starting it if needed. */
  private async ensureGroupMcp(group: Group): Promise<number> {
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

  /** A thread's group nobody used for a while: its server stops, the group folds. */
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

  /** The port of the server a session's group runs on, if it runs. */
  private async portOf(
    sessionId: string | undefined
  ): Promise<number | undefined> {
    const group = sessionId ? this.sessions.get(sessionId)?.group : undefined;
    const entry = group ? this.groupMcps.get(group) : undefined;
    return entry ? await entry.port.catch(() => undefined) : undefined;
  }

  /** Shows a session's tab to the person (its window in front). */
  private async focusSessionTab(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session?.tabId !== undefined) {
      await this.extension
        .focus(session.group, session.tabId)
        .catch(() => undefined);
    }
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
   * Before an agent session's first action: its own tab in the group.
   * Playwright starts every session on the group's newest tab, which may
   * be another agent's, so a fresh tab is opened unless the current one is
   * blank or a page an agent left (no agent on it for a while).
   */
  private async ownTab(
    port: number,
    sessionId: string,
    group: string
  ): Promise<void> {
    const known = this.sessions.get(sessionId);
    if (known?.group === group) {
      return;
    }
    this.sessions.set(sessionId, { group });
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
    this.sessions.set(sessionId, { group, ...(tabs?.length ? { tabs } : {}) });
  }

  /** Runs a script in a session's tab (the banner), when that tab is known. */
  private async inSessionTab(
    sessionId: string | undefined,
    url: string | undefined,
    expression: string
  ): Promise<void> {
    const group = sessionId ? this.sessions.get(sessionId)?.group : undefined;
    if (!(group && url) || url.startsWith(this.runtimeUrl ?? "-")) {
      return;
    }
    await this.extension
      .evaluate(group, url, expression)
      .catch(() => undefined);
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
    await this.inSessionTab(sessionId, page, HIDE_BANNER_SCRIPT);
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
    this.inSessionTab(sessionId, page, agentBannerScript(words)).catch(
      () => undefined
    );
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
        this.inSessionTab(
          sessionId,
          page,
          agentBannerScript(`waiting for your OK: ${declaration.summary}`)
        ).catch(() => undefined);
      }
      return this.refusal(call, verdict.refusal);
    }
    return verdict;
  }

  /**
   * The session's own tab in its group, told apart from another agent's
   * on the same page by a mark set through Playwright. Undefined: the
   * session has no page yet (every tab of the group is covered then).
   * "unknown": two tabs on its page that can't be told apart.
   */
  private async sessionTab(
    port: number,
    sessionId: string | undefined
  ): Promise<number | "unknown" | undefined> {
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    if (!(session && sessionId && session.page)) {
      return undefined;
    }
    const tabId = await this.extension
      .agentTab(session.group, session.page, () => markTab(port, sessionId))
      .catch(() => undefined);
    if (tabId === undefined) {
      return this.extension.tabsAt(session.group, session.page).length > 1
        ? "unknown"
        : undefined;
    }
    session.tabId = tabId;
    return tabId;
  }

  /** Starts watching the page's requests, or a refusal when it can't. */
  private async watchRequests(
    call: BrowserToolCall,
    sessionId: string | undefined,
    port: number,
    group: Group
  ): Promise<RequestWatch | Response> {
    const tab = await this.sessionTab(port, sessionId);
    if (tab === "unknown") {
      return this.refusal(
        call,
        "Handoff can't tell which tab is yours (another tab is on the same page), so it can't check what this sends. Open the page in a new tab (browser_tabs new, then navigate) and do it there."
      );
    }
    // Only its own tab: another agent's requests meanwhile go on.
    return this.extension.requests.open(
      group.key,
      tab === undefined ? undefined : [tab]
    );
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
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    if (stuck.kind === "navigation" && session) {
      // Playwright can't act on a tab mid-navigation; the debugger can.
      await this.extension
        .stopLoading(session.group, [
          stuck.url,
          ...(session.page ? [session.page] : []),
        ])
        .catch(() => false);
    }
    const words = stuckWords(stuck);
    return withResult(raw, words.text, words.isError);
  }

  /**
   * What the page did beyond the call's own answer: tabs it opened, files
   * it downloaded (a PDF among them, its text read).
   */
  private async pageNotes(
    call: BrowserToolCall,
    text: string,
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
    watch: RequestWatch | undefined,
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
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    if (session && page) {
      session.page = page;
    }
    this.noteActivity(call, text, sessionId);
    const tab = await this.sessionTab(port, sessionId);
    if (session && typeof tab === "number") {
      this.scheduleTabsReport(session.group, { at: Date.now(), tabId: tab });
    }
    // Held while it ran, or after the agent's last call answered.
    const held = session
      ? [
          ...this.extension.requests.takeLate(
            session.group,
            typeof tab === "number" ? [tab] : undefined
          ),
          ...(watch?.held ?? []),
        ]
      : (watch?.held ?? []);
    const notes = [
      ...(held.length > 0 ? [heldWords(call.name, held)] : []),
      ...(await this.pageNotes(call, text, sessionId)),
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
   * Before a call goes to the MCP server: the group's server up, the
   * session's own tab in the group, and the request watch when the call
   * said it only looks.
   */
  private async readyFor(
    call: BrowserToolCall | undefined,
    sessionId: string | undefined,
    watching: boolean,
    group: Group
  ): Promise<Response | { port: number; watch?: RequestWatch }> {
    const port = await this.ensureGroupMcp(group);
    if (!call) {
      return { port };
    }
    if (sessionId) {
      await this.ownTab(port, sessionId, group.key);
      if (call.name === "browser_take_screenshot") {
        await this.readyForScreenshot(port, sessionId);
      }
    }
    if (!watching) {
      if (BROWSER_ACTING_TOOLS.includes(call.name)) {
        const tab = sessionId ? this.sessions.get(sessionId)?.tabId : undefined;
        this.extension.requests.disarm(
          group.key,
          tab === undefined ? undefined : [tab]
        );
      }
      return { port };
    }
    const watch = await this.watchRequests(call, sessionId, port, group);
    return watch instanceof Response ? watch : { port, watch };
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
    if (!group) {
      return false;
    }
    const fields = (await this.extension
      .evaluate(group, page, PAGE_FIELDS_SCRIPT)
      .catch(() => undefined)) as { secret?: unknown } | undefined;
    return fields?.secret === true;
  }

  /** Tells the session's run (its card) where a sign-in request is. */
  private emitSignin(pending: PendingSignin, state: SigninState): void {
    const watcher = pending.handoffSession
      ? this.signinWatchers.get(pending.handoffSession)
      : undefined;
    watcher?.({
      id: pending.id,
      site: pending.site,
      reason: pending.reason,
      state,
    });
  }

  /**
   * While a sign-in waits: the banner on the agent's tab, shown again
   * after each page load. The person says when they're signed in (Handoff
   * never reads the site's cookies to find out).
   */
  private async keepSigninBanner(
    pending: PendingSignin,
    port: number,
    settled: () => boolean
  ): Promise<void> {
    const pollMs = this.options.signinPollMs ?? SIGNIN_POLL_MS;
    while (!settled()) {
      // biome-ignore lint/performance/noAwaitInLoops: one look at a time.
      await sleep(pollMs);
      const tab = pending.mcpSession
        ? await currentTab(port, pending.mcpSession).catch(() => undefined)
        : undefined;
      if (!settled() && tab) {
        await this.inSessionTab(
          pending.mcpSession,
          tab.url,
          signinBannerScript(pending.site)
        );
      }
    }
  }

  /**
   * `browser_request_signin`: the agent hit a sign-in. Its tab comes to the
   * front with a banner, the session's card asks the person to sign in, and
   * the call waits (an event stream with a comment every 15 s) until the
   * person says they're signed in or not now, the wait runs out, or the
   * CLI goes away.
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
      const session = this.sessions.get(mcpSession);
      if (session && tab) {
        session.page = tab.url;
      }
    }
    // The tab comes to the front alongside the card, never before it.
    if (mcpSession) {
      frontTab(port, mcpSession)
        .then(async () => {
          await this.sessionTab(port, mcpSession);
          await this.focusSessionTab(mcpSession);
        })
        .catch(() => undefined);
    }
    const waitMs = this.options.signinWaitMs ?? BROWSER_SIGNIN_WAIT_MS;
    const handoffSession =
      request.headers.get(BROWSER_SESSION_HEADER) ?? undefined;
    let outcome: { state: SigninState } | undefined;
    let answer: (value: { state: SigninState }) => void = () => undefined;
    const answered = new Promise<{ state: SigninState }>((resolve) => {
      answer = resolve;
    });
    const pending: PendingSignin = {
      id: randomUUID(),
      ...(handoffSession ? { handoffSession } : {}),
      ...(mcpSession ? { mcpSession } : {}),
      site: asked.site,
      reason: asked.reason,
      settle: (state) => {
        if (outcome) {
          return;
        }
        outcome = { state };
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
        this.emitSignin(pending, state);
        if (mcpSession) {
          currentTab(port, mcpSession)
            .then((now) =>
              this.inSessionTab(mcpSession, now?.url, HIDE_BANNER_SCRIPT)
            )
            .catch(() => undefined);
        }
        answer(outcome);
      },
    };
    this.signins.set(pending.id, pending);
    this.log(`browser: sign-in to ${asked.site} asked`);
    this.emitSignin(pending, "waiting");
    await this.inSessionTab(
      mcpSession,
      tab?.url,
      signinBannerScript(asked.site)
    );
    const timer = setTimeout(() => pending.settle("timed-out"), waitMs);
    request.signal.addEventListener("abort", () => pending.settle("cancelled"));
    this.keepSigninBanner(pending, port, () => outcome !== undefined).catch(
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
    watch: RequestWatch | undefined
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
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    const page = session?.page;
    if (!(sessionId && session && page)) {
      return undefined;
    }
    const closed = await this.extension
      .closeTab(session.group, page)
      .catch(() => false);
    if (!closed) {
      return undefined;
    }
    this.log(`browser: closed a frozen tab on ${page}`);
    const opened = await mcpCall(port, sessionId, {
      id: "handoff-new-tab",
      method: "tools/call",
      params: { name: "browser_tabs", arguments: { action: "new" } },
    }).catch(() => undefined);
    session.page = undefined;
    session.tabId = undefined;
    session.tabs = opened ? tabsOf(responseText(opened.text)) : undefined;
    return replacedTabSentence(page, waitedMs);
  }

  /**
   * The Browser is connected, or a paired one comes back in a moment (its
   * extension reconnects by itself after Chrome restarts).
   */
  private async connected(): Promise<boolean> {
    if (this.extension.connected) {
      return true;
    }
    if (!this.extension.paired) {
      return false;
    }
    return await this.extension.waitConnected(
      this.options.notConnectedWaitMs ?? NOT_CONNECTED_WAIT_MS
    );
  }

  /**
   * A call made while the Browser isn't connected: refused, never sent to
   * another browser, and the thread hears of it (its card opens Settings
   * > Browser).
   */
  private notConnected(
    call: BrowserToolCall,
    request: Request,
    group: Group
  ): Response {
    this.log(`browser: refused ${call.name}: the Browser isn't connected`);
    const session = request.headers.get(BROWSER_SESSION_HEADER) ?? undefined;
    this.report({
      kind: "not-connected",
      key: group.key,
      ...(session ? { session } : {}),
    });
    return jsonText(notConnectedError(call.id));
  }

  /** `/browser/mcp`: forwards an agent's MCP request to its group's server. */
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
    const group = groupFor(request);
    const sessionId = request.headers.get("mcp-session-id") ?? undefined;
    // What the gate refuses is refused whatever the Browser's state.
    const verdict = call
      ? this.gate(call, access, sessionId)
      : { watch: false };
    if (verdict instanceof Response) {
      return verdict;
    }
    if (call && !(await this.connected())) {
      return this.notConnected(call, request, group);
    }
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
      group: Group;
      sessionId: string | undefined;
      text: string;
      watching: boolean;
    }
  ): Promise<Response> {
    const { body, call, group, sessionId, text } = input;
    let watch: RequestWatch | undefined;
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
      if (call && !this.extension.connected) {
        // It went away mid-call (Chrome closed): said as such.
        return this.notConnected(call, request, group);
      }
      return errorResponse(503, "busy", message);
    }
  }

  /** Tells Convex, never holding up the call (a failure is only logged). */
  private report(report: BrowserReport): void {
    this.options
      .report?.(report)
      .catch((error: unknown) =>
        this.log(
          `browser: couldn't tell Handoff (${report.kind}): ${error instanceof Error ? error.message : String(error)}`
        )
      );
  }

  /**
   * A group's tabs changed, or an agent acted on one (`acted`): Convex
   * hears of the group's tabs shortly, all changes together.
   */
  private scheduleTabsReport(
    key: string,
    acted?: { at: number; tabId: number }
  ): void {
    if (!(this.options.report && this.extension.connected)) {
      return;
    }
    const entry = this.tabReports.get(key) ?? {};
    if (acted) {
      entry.acted = acted;
    }
    if (!entry.timer) {
      entry.timer = setTimeout(() => {
        entry.timer = undefined;
        if (!this.extension.connected) {
          return;
        }
        this.report({
          kind: "tabs",
          key,
          tabs: this.extension.tabsOf(key).map((tab) => ({
            tabId: tab.tabId,
            title: tab.title,
            url: tab.url,
            ...(tab.favIconUrl ? { favIconUrl: tab.favIconUrl } : {}),
          })),
          ...(entry.acted ? { acted: entry.acted } : {}),
        });
      }, TABS_REPORT_MS);
    }
    this.tabReports.set(key, entry);
  }

  /** An agent tab's download: followed, then kept in Handoff's folder. */
  private onDownload(event: ExtensionDownload): void {
    if (event.kind === "begin") {
      this.downloads.begin(event);
      return;
    }
    if (event.kind === "progress") {
      this.downloads.progress(event);
      return;
    }
    this.downloads
      .saved(event.guid, event.path)
      .then(async (kept) => {
        if (kept) {
          await this.extension.forgetDownload(event.downloadId);
        }
      })
      .catch(() => undefined);
  }

  /**
   * Connect (Settings): a fresh pairing, opened in the person's browser
   * (personBrowserOf), where the extension takes it. The pairing page's
   * addresses come back too (to open by hand).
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

  /** The Settings check of the Browser (ExtensionBridge.check). */
  async checkExtension(): Promise<ExtensionCheck> {
    if (!this.runtimeUrl) {
      return { ok: false, problem: "Handoff is still starting.", steps: [] };
    }
    return await this.extension.check(`${this.runtimeUrl}${CHECK_PAGE_PATH}`);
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

  /** `/browser/tab/focus`: the person clicked a tab in a thread's Tabs strip. */
  private async focusRoute(record: Record<string, unknown>): Promise<Response> {
    const { key, tabId } = record;
    if (typeof key !== "string" || typeof tabId !== "number") {
      return errorResponse(400, "bad_request", "key and tabId.");
    }
    if (!this.extension.connected) {
      return Response.json({
        ok: false,
        code: "not_connected",
        message: BROWSER_NOT_CONNECTED_TEXT,
      });
    }
    const found = await this.extension.focus(key, tabId);
    return Response.json({ ok: true, found });
  }

  /** `/browser/extension/*` and the other POST routes (service secret). */
  private async route(
    pathname: string,
    record: Record<string, unknown>
  ): Promise<Response | undefined> {
    switch (pathname) {
      case "/browser/status":
        return Response.json({ ok: true, ...this.status() });
      case "/browser/signin":
        return await this.signinRoute(record);
      case "/browser/tab/focus":
        return await this.focusRoute(record);
      case "/browser/extension/pair":
        return Response.json({ ok: true, ...(await this.pairExtension()) });
      case "/browser/extension/install":
        return Response.json({ ok: true, ...(await this.installExtension()) });
      case "/browser/extension/check":
        return Response.json({ ok: true, check: await this.checkExtension() });
      case "/browser/extension/unpair":
        await this.extension.unpair();
        return Response.json({ ok: true, ...this.status() });
      default:
        return undefined;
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
    if (pathname === CHECK_PAGE_PATH && request.method === "GET") {
      return checkPageResponse(request);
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
      const answered = await this.route(pathname, record);
      if (answered) {
        return answered;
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
