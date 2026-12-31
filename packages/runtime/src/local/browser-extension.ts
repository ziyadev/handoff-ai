/**
 * The Browser: the person's own Chrome (or another Chromium) through
 * Handoff's extension (apps/extension, docs/browser.md): their profile and
 * sign-ins, each task's tabs in a tab group titled after it.
 *
 * - The bridge listens on 127.0.0.1 only, on the first free port of
 *   EXTENSION_PORTS. `/extension` takes only Handoff's extension (its
 *   `chrome-extension://` origin) with the paired token; nothing a website
 *   can open. `/relay/<group>` takes only local programs (no Origin: no
 *   page) with this run's relay token.
 * - The relay speaks the browser's DevTools protocol to Playwright MCP
 *   (`--cdp-endpoint`) and drives the group's tabs through the extension
 *   (chrome.debugger). It answers for those tabs only: never another tab
 *   of the person's, and never their cookies (Storage.* is refused).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RequestCheck, TAB_MARK } from "./browser-request-check.ts";

/** Same values as apps/extension/src/protocol.ts (its test checks). */
export const EXTENSION_PORTS = [47_811, 47_812, 47_813, 47_814, 47_815];
export const EXTENSION_PATH = "/extension";
export const WELCOME = "welcome";
/**
 * Handoff's extension: the id its manifest key gives the bundled
 * (unpacked) copy. A Chrome Web Store listing's id joins this list.
 */
export const EXTENSION_IDS = ["akedahibbieakggafecdbklnnbhfbfij"];
const RELAY_PATH = "/relay/";
const REQUEST_MS = 30_000;
const PING_MS = 20_000;
const TAB_SESSION = "tab-";
/** The DevTools context id the relay gives the person's profile. */
const CONTEXT_ID = "handoff-profile";
const TITLE_MAX = 60;
const KEY_MAX = 200;
const COOKIE_REFUSAL = "Handoff never reads or changes the Browser's cookies.";

export interface ExtensionTab {
  favIconUrl?: string;
  groupId: number;
  key: string;
  tabId: number;
  title: string;
  url: string;
}

export interface ExtensionStatus {
  browser?: string;
  /** Connected now (the extension is on and paired). */
  connected: boolean;
  incognito?: boolean;
  /** The person paired a browser once (Settings). */
  paired: boolean;
  port?: number;
  version?: string;
}

export interface ExtensionCheckStep {
  id: "connected" | "group" | "read" | "signins";
  ok: boolean;
  text: string;
}

export interface ExtensionCheck {
  ok: boolean;
  /** One line on what to fix, when not ok. */
  problem?: string;
  steps: ExtensionCheckStep[];
}

interface SocketData {
  key?: string;
  kind: "extension" | "relay";
  title?: string;
}

/** The slice of Bun's server WebSocket used here. */
interface BunSocket {
  close: (code?: number, reason?: string) => void;
  data: SocketData;
  send: (data: string) => void;
}

interface BunWsServer {
  port: number;
  stop: (closeActiveConnections?: boolean) => void;
  upgrade: (request: Request, options: { data: SocketData }) => boolean;
}

interface BunServeWs {
  serve: (options: {
    fetch: (
      request: Request,
      server: BunWsServer
    ) => Promise<Response | undefined> | Response | undefined;
    hostname: string;
    port: number;
    websocket: {
      close: (ws: BunSocket) => void;
      idleTimeout?: number;
      message: (ws: BunSocket, message: string | Uint8Array) => void;
      open?: (ws: BunSocket) => void;
    };
  }) => BunWsServer;
}

interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

interface Group {
  /** The relay's clients (Playwright MCP) that asked to auto-attach. */
  attaching: Set<BunSocket>;
  /** Child sessions (frames, workers) -> their tab. */
  children: Map<string, number>;
  clients: Set<BunSocket>;
  key: string;
  tabs: Map<number, ExtensionTab>;
  title: string;
}

/** What the extension tells of an agent tab's download. */
export type ExtensionDownload =
  | {
      guid: string;
      kind: "begin";
      suggestedFilename?: string;
      tabId: number;
      url?: string;
    }
  | { guid: string; kind: "progress"; receivedBytes?: number; state?: string }
  | { downloadId: number; guid: string; kind: "saved"; path: string };

interface Pending {
  reject: (error: Error) => void;
  resolve: (value: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

const textOf = (message: string | Uint8Array): string =>
  typeof message === "string" ? message : new TextDecoder().decode(message);

const parse = (text: string): Record<string, unknown> | undefined => {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const sameText = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const CONTROL = /\p{Cc}/gu;

/** A tab group title: one line, short. */
export const groupTitleOf = (raw: string | undefined | null): string => {
  const line = (raw ?? "").replace(CONTROL, " ").trim();
  return line.length > TITLE_MAX
    ? `${line.slice(0, TITLE_MAX - 1).trimEnd()}…`
    : line || "Handoff";
};

/** `Chrome/159.0.1.2` from a user agent (Browser.getVersion's product). */
const CHROME_PRODUCT = /(?<product>(?:Edg|Chrome|Chromium)\/[\d.]+)/u;

const sessionOfTab = (tabId: number): string => `${TAB_SESSION}${tabId}`;

const tabOfSession = (sessionId: string): number | undefined => {
  if (!sessionId.startsWith(TAB_SESSION)) {
    return undefined;
  }
  const id = Number(sessionId.slice(TAB_SESSION.length));
  return Number.isInteger(id) ? id : undefined;
};

const targetInfoOf = (tab: ExtensionTab, openerTabId?: number) => ({
  targetId: sessionOfTab(tab.tabId),
  type: "page",
  title: tab.title,
  url: tab.url || "about:blank",
  attached: true,
  canAccessOpener: false,
  browserContextId: CONTEXT_ID,
  ...(openerTabId === undefined ? {} : { openerId: sessionOfTab(openerTabId) }),
});

const toExtensionTab = (value: unknown): ExtensionTab | undefined => {
  const tab = value as Partial<ExtensionTab> | undefined;
  return typeof tab?.tabId === "number"
    ? {
        tabId: tab.tabId,
        key: String(tab.key ?? ""),
        groupId: Number(tab.groupId ?? -1),
        title: String(tab.title ?? ""),
        url: String(tab.url ?? ""),
        ...(typeof tab.favIconUrl === "string" && tab.favIconUrl
          ? { favIconUrl: tab.favIconUrl }
          : {}),
      }
    : undefined;
};

const textOrUndefined = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const broadcast = (group: Group, message: CdpMessage): void => {
  const text = JSON.stringify(message);
  for (const client of group.clients) {
    client.send(text);
  }
};

export class ExtensionBridge {
  private server: BunWsServer | undefined;
  private extension: BunSocket | undefined;
  private hello: { browser: string; incognito: boolean; version: string } = {
    browser: "",
    incognito: false,
    version: "",
  };
  private readonly relayToken = randomBytes(24).toString("base64url");
  private readonly groups = new Map<string, Group>();
  /** tabId -> group key, for events. */
  private readonly tabKeys = new Map<number, string>();
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private ping: ReturnType<typeof setInterval> | undefined;
  private readonly waiters = new Set<() => void>();
  /** Holds what an agent tab's page sends while a "look" call runs. */
  readonly requests: RequestCheck;
  private readonly options: {
    dir: string;
    /** Requests never held (the runtime's own pages). */
    exempt?: (url: string) => boolean;
    extensionIds?: readonly string[];
    log: (message: string) => void;
    /** Agent tabs' downloads (the runtime keeps them in its own folder). */
    onDownload?: (event: ExtensionDownload) => void;
    /** A group's tabs changed (opened, closed, moved on, renamed). */
    onTabs?: (key: string) => void;
    ports?: readonly number[];
  };

  constructor(options: ExtensionBridge["options"]) {
    this.options = options;
    this.requests = new RequestCheck({
      exempt: options.exempt ?? (() => false),
      log: options.log,
      send: (tabId, method, params, sessionId) =>
        this.request("debugger.send", {
          tabId,
          method,
          params,
          ...(sessionId ? { sessionId } : {}),
        }),
    });
  }

  private get pairingFile(): string {
    return join(this.options.dir, "extension.json");
  }

  /** The paired token, if the person paired a browser. */
  private savedToken(): string | undefined {
    try {
      const saved = JSON.parse(readFileSync(this.pairingFile, "utf8")) as {
        token?: unknown;
      };
      return typeof saved.token === "string" && saved.token.length >= 32
        ? saved.token
        : undefined;
    } catch {
      return undefined;
    }
  }

  get port(): number | undefined {
    return this.server?.port;
  }

  get connected(): boolean {
    return this.extension !== undefined;
  }

  get paired(): boolean {
    return this.savedToken() !== undefined;
  }

  /** Starts listening (no-op when it is); the port, or undefined if none. */
  start(): number | undefined {
    if (this.server) {
      return this.server.port;
    }
    const bun = (globalThis as { Bun?: BunServeWs }).Bun;
    if (!bun) {
      return undefined;
    }
    for (const port of this.options.ports ?? EXTENSION_PORTS) {
      try {
        this.server = bun.serve({
          hostname: "127.0.0.1",
          port,
          fetch: (request, server) => this.upgrade(request, server),
          websocket: {
            idleTimeout: 120,
            message: (ws, message) => {
              this.onMessage(ws, textOf(message)).catch((error: unknown) => {
                this.options.log(`extension: ${String(error)}`);
              });
            },
            close: (ws) => this.onClose(ws),
          },
        });
        this.options.log(`extension: bridge on ${port}`);
        return port;
      } catch {
        // Taken (another Handoff): the next one.
      }
    }
    this.options.log("extension: no free bridge port");
    return undefined;
  }

  stop(): void {
    clearInterval(this.ping);
    this.server?.stop(true);
    this.server = undefined;
    this.extension = undefined;
  }

  /**
   * A pairing for the Connect button: a fresh token (the old one stops
   * working) and the extension page that takes it.
   */
  async pair(): Promise<{ port: number; urls: string[] }> {
    const port = this.start();
    if (!port) {
      throw new Error("Handoff couldn't listen for its extension.");
    }
    const token = randomBytes(32).toString("base64url");
    mkdirSync(this.options.dir, { recursive: true });
    await writeFile(this.pairingFile, JSON.stringify({ token }), {
      mode: 0o600,
    });
    try {
      chmodSync(this.pairingFile, 0o600);
    } catch {
      // Not on every file system (Windows): the folder is the person's own.
    }
    // A browser paired before keeps going only with the new token.
    this.extension?.close(4001, "paired again");
    const hash = `#port=${port}&token=${encodeURIComponent(token)}`;
    return {
      port,
      urls: (this.options.extensionIds ?? EXTENSION_IDS).map(
        (id) => `chrome-extension://${id}/pair.html${hash}`
      ),
    };
  }

  /** Forgets the pairing: the extension can't connect until paired again. */
  async unpair(): Promise<void> {
    if (existsSync(this.pairingFile)) {
      await writeFile(this.pairingFile, "{}", { mode: 0o600 });
    }
    this.extension?.close(4001, "unpaired");
    this.extension = undefined;
  }

  status(): ExtensionStatus {
    return {
      connected: this.connected,
      paired: this.paired,
      ...(this.server ? { port: this.server.port } : {}),
      ...(this.connected
        ? {
            browser: this.browserName(),
            incognito: this.hello.incognito,
            version: this.hello.version,
          }
        : {}),
    };
  }

  /** Waits up to `ms` for the extension to connect. */
  async waitConnected(ms: number): Promise<boolean> {
    if (this.connected) {
      return true;
    }
    return await new Promise<boolean>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiters.delete(done);
        resolve(this.connected);
      };
      const timer = setTimeout(done, ms);
      this.waiters.add(done);
    });
  }

  private browserName(): string {
    const agent = this.hello.browser;
    if (agent.includes("Edg/")) {
      return "Microsoft Edge";
    }
    if (agent.includes("Brave")) {
      return "Brave";
    }
    return agent.includes("Chrome/") ? "Google Chrome" : "Chromium";
  }

  /** The DevTools endpoint Playwright MCP connects to for `key`'s group. */
  relayUrl(key: string, title: string): string {
    const port = this.start();
    if (!port) {
      throw new Error("Handoff couldn't listen for its extension.");
    }
    const group = this.groupOf(key);
    group.title = groupTitleOf(title);
    return `ws://127.0.0.1:${port}${RELAY_PATH}${encodeURIComponent(key)}?t=${this.relayToken}`;
  }

  /** Collapses `key`'s group (the task is done with it for now). */
  async tidy(key: string): Promise<void> {
    if (this.connected) {
      await this.request("group.tidy", { key }).catch(() => undefined);
    }
  }

  /** Runs `expression` in the group's tab at `url` (a page check). */
  async evaluate(
    key: string,
    url: string,
    expression: string
  ): Promise<unknown> {
    const tab = [...this.groupOf(key).tabs.values()].find(
      (item) => item.url === url
    );
    if (!tab) {
      return undefined;
    }
    const result = (await this.request("debugger.send", {
      tabId: tab.tabId,
      method: "Runtime.evaluate",
      params: { expression, returnByValue: true },
    })) as { result?: { value?: unknown } } | undefined;
    return result?.result?.value;
  }

  /** A group's tabs, as the browser last told them. */
  tabsOf(key: string): ExtensionTab[] {
    return [...(this.groups.get(key)?.tabs.values() ?? [])].map((tab) => ({
      ...tab,
    }));
  }

  /** The group's tabs on `url` (two agents can be on the same page). */
  tabsAt(key: string, url: string): ExtensionTab[] {
    return this.tabsOf(key).filter((tab) => tab.url === url);
  }

  /**
   * Which of the group's tabs an agent is on: the one on `url`, or of two
   * on it, the one carrying `mark` (TAB_MARK, set in the agent's own tab
   * through Playwright). Undefined when it can't tell.
   */
  async agentTab(
    key: string,
    url: string,
    mark: () => Promise<string | undefined>
  ): Promise<number | undefined> {
    const candidates = this.tabsAt(key, url);
    if (candidates.length <= 1) {
      return candidates[0]?.tabId;
    }
    const wanted = await mark();
    if (!wanted) {
      return undefined;
    }
    const marks = await Promise.all(
      candidates.map((tab) =>
        this.evaluateIn(tab.tabId, `window.${TAB_MARK} ?? null`).catch(
          () => null
        )
      )
    );
    return candidates.find((_, index) => marks[index] === wanted)?.tabId;
  }

  private async evaluateIn(
    tabId: number,
    expression: string
  ): Promise<unknown> {
    const result = (await this.request("debugger.send", {
      tabId,
      method: "Runtime.evaluate",
      params: { expression, returnByValue: true },
    })) as { result?: { value?: unknown } } | undefined;
    return result?.result?.value;
  }

  /** The one tab of the group on the first of `urls` exactly one is on. */
  private onlyTabAt(key: string, urls: readonly string[]): number | undefined {
    for (const url of urls) {
      const found = this.tabsAt(key, url);
      if (found.length === 1) {
        return found[0]?.tabId;
      }
    }
    return undefined;
  }

  /**
   * Stops a load that never ends in the group's tab on the first of `urls`
   * (the address being loaded, then the page before). False: can't tell.
   */
  async stopLoading(key: string, urls: readonly string[]): Promise<boolean> {
    const tabId = this.onlyTabAt(key, urls);
    if (tabId === undefined) {
      return false;
    }
    await this.request("debugger.send", {
      tabId,
      method: "Page.stopLoading",
      params: {},
    });
    return true;
  }

  /** Closes the group's tab on `url` whose page froze. False: can't tell. */
  async closeTab(key: string, url: string): Promise<boolean> {
    const tabId = this.onlyTabAt(key, [url]);
    if (tabId === undefined) {
      return false;
    }
    await this.request("tab.close", { tabId });
    return true;
  }

  /** Shows one of the group's tabs to the person, its window in front. */
  async focus(key: string, tabId: number): Promise<boolean> {
    if (!this.groups.get(key)?.tabs.has(tabId)) {
      return false;
    }
    await this.request("tab.activate", { tabId, focus: true });
    return true;
  }

  /** The runtime kept its copy of an agent's download: the browser's goes. */
  async forgetDownload(downloadId: number): Promise<void> {
    await this.request("download.forget", { downloadId });
  }

  /**
   * The Settings check: connected, can open a tab in a named group, can
   * read the page, and the tab is in the person's own profile (their
   * sign-ins): the check page's own cookie, set once at pairing, comes
   * back from that browser by itself. Nothing reads the browser's cookies.
   */
  async check(checkPageUrl: string): Promise<ExtensionCheck> {
    const steps: ExtensionCheckStep[] = [];
    const fail = (problem: string): ExtensionCheck => ({
      ok: false,
      problem,
      steps,
    });
    if (!(this.connected || (await this.waitConnected(5000)))) {
      steps.push({
        id: "connected",
        ok: false,
        text: "Not connected",
      });
      return fail(
        this.paired
          ? "Turn on the Handoff extension on Chrome's Extensions page (or open Chrome), then check again."
          : "Click Connect to pair the Browser with Handoff."
      );
    }
    steps.push({
      id: "connected",
      ok: true,
      text: `Connected to ${this.browserName()}`,
    });
    if (this.hello.incognito) {
      return fail(
        "The extension runs in a private window: use a normal window so agents have your sign-ins."
      );
    }
    const key = "handoff-check";
    let tab: ExtensionTab | undefined;
    try {
      tab = toExtensionTab(
        await this.request("tab.create", {
          key,
          title: "Handoff check",
          url: checkPageUrl,
        })
      );
      if (!tab) {
        throw new Error("no tab");
      }
      this.adopt(key, tab);
      const group = (await this.request("group.get", { key })) as {
        title?: string;
      } | null;
      if (group?.title !== "Handoff check") {
        throw new Error("no group");
      }
      steps.push({
        id: "group",
        ok: true,
        text: "Opened a tab in its own group",
      });
    } catch (error) {
      steps.push({ id: "group", ok: false, text: "Couldn't open a tab" });
      return fail(
        `The extension couldn't open a tab group (${error instanceof Error ? error.message : String(error)}). Update Chrome, then check again.`
      );
    }
    try {
      const page = await this.readCheckPage(tab.tabId);
      if (!page.ready) {
        steps.push({ id: "read", ok: false, text: "Couldn't read the page" });
        return fail(
          "The extension couldn't read the page: allow it on all sites (its Details page), then check again."
        );
      }
      steps.push({ id: "read", ok: true, text: "Read the page" });
      steps.push(
        page.profile
          ? { id: "signins", ok: true, text: "Keeps your sign-ins" }
          : { id: "signins", ok: false, text: "Not your profile" }
      );
      return page.profile
        ? { ok: true, steps }
        : fail(
            "This browser profile keeps no sign-ins (a guest or private profile): pair Handoff from your usual profile."
          );
    } finally {
      await this.request("tab.close", { tabId: tab.tabId }).catch(
        () => undefined
      );
    }
  }

  /** What the check page says once loaded (CHECK_PAGE_SCRIPT). */
  private async readCheckPage(
    tabId: number
  ): Promise<{ profile: boolean; ready: boolean }> {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: polling the page
      const result = (await this.request("debugger.send", {
        tabId,
        method: "Runtime.evaluate",
        params: { expression: CHECK_PAGE_SCRIPT, returnByValue: true },
      }).catch(() => undefined)) as
        | { result?: { value?: { profile?: boolean; ready?: boolean } } }
        | undefined;
      const value = result?.result?.value;
      if (value?.ready) {
        return { ready: true, profile: value.profile === true };
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return { ready: false, profile: false };
  }

  private groupOf(key: string): Group {
    let group = this.groups.get(key);
    if (!group) {
      group = {
        key,
        title: "Handoff",
        clients: new Set(),
        attaching: new Set(),
        tabs: new Map(),
        children: new Map(),
      };
      this.groups.set(key, group);
    }
    return group;
  }

  private adopt(key: string, tab: ExtensionTab): Group {
    const group = this.groupOf(key);
    group.tabs.set(tab.tabId, { ...tab, key });
    this.tabKeys.set(tab.tabId, key);
    this.options.onTabs?.(key);
    return group;
  }

  private forget(tabId: number): void {
    const key = this.tabKeys.get(tabId);
    this.tabKeys.delete(tabId);
    const group = key === undefined ? undefined : this.groups.get(key);
    this.requests.forget(tabId);
    if (!group?.tabs.delete(tabId)) {
      return;
    }
    this.options.onTabs?.(group.key);
    for (const [child, tab] of group.children) {
      if (tab === tabId) {
        group.children.delete(child);
      }
    }
    const sessionId = sessionOfTab(tabId);
    broadcast(group, {
      method: "Target.detachedFromTarget",
      params: { sessionId, targetId: sessionId },
    });
  }

  /** A request to the extension; its answer. */
  request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const socket = this.extension;
    if (!socket) {
      return Promise.reject(new Error("The Browser isn't connected."));
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The Browser didn't answer ${method}.`));
      }, REQUEST_MS);
      this.pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  private upgrade(request: Request, server: BunWsServer): Response | undefined {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (url.pathname === EXTENSION_PATH) {
      const ids = this.options.extensionIds ?? EXTENSION_IDS;
      const allowed = ids.some((id) => origin === `chrome-extension://${id}`);
      if (!allowed) {
        return new Response("Only Handoff's extension.", { status: 403 });
      }
      return server.upgrade(request, { data: { kind: "extension" } })
        ? undefined
        : new Response("WebSocket only.", { status: 400 });
    }
    if (url.pathname.startsWith(RELAY_PATH)) {
      // A page always sends an Origin: the relay is for local programs only.
      const token = url.searchParams.get("t") ?? "";
      if (origin || !sameText(token, this.relayToken)) {
        return new Response("Forbidden.", { status: 403 });
      }
      const key = decodeURIComponent(url.pathname.slice(RELAY_PATH.length));
      if (!key || key.length > KEY_MAX) {
        return new Response("No such group.", { status: 404 });
      }
      return server.upgrade(request, { data: { kind: "relay", key } })
        ? undefined
        : new Response("WebSocket only.", { status: 400 });
    }
    return new Response("Not found.", { status: 404 });
  }

  private async onMessage(ws: BunSocket, text: string): Promise<void> {
    const message = parse(text);
    if (!message) {
      return;
    }
    if (ws.data.kind === "relay") {
      await this.onRelayMessage(ws, message as CdpMessage);
      return;
    }
    if (ws !== this.extension) {
      this.onHello(ws, message);
      return;
    }
    this.onExtensionMessage(message);
  }

  private onHello(ws: BunSocket, message: Record<string, unknown>): void {
    const token = this.savedToken();
    const given = typeof message.token === "string" ? message.token : "";
    if (message.type !== "hello" || !token || !sameText(given, token)) {
      ws.close(4003, "not paired");
      return;
    }
    if (this.extension && this.extension !== ws) {
      this.extension.close(4000, "another browser connected");
    }
    this.extension = ws;
    this.hello = {
      browser: String(message.browser ?? ""),
      incognito: message.incognito === true,
      version: String(message.version ?? ""),
    };
    ws.send(JSON.stringify({ type: WELCOME }));
    this.options.log(`extension: connected (${this.browserName()})`);
    clearInterval(this.ping);
    this.ping = setInterval(() => {
      this.request("ping", {}).catch(() => undefined);
    }, PING_MS);
    for (const waiter of [...this.waiters]) {
      waiter();
    }
    this.restoreTabs().catch(() => undefined);
  }

  /** After a reconnect: the agent tabs the extension still knows. */
  private async restoreTabs(): Promise<void> {
    const listed = (await this.request("tabs.list", {})) as unknown[] | null;
    for (const item of listed ?? []) {
      const tab = toExtensionTab(item);
      if (tab?.key) {
        this.adopt(tab.key, tab);
      }
    }
  }

  private onExtensionMessage(message: Record<string, unknown>): void {
    if (typeof message.id === "number") {
      const waiting = this.pending.get(message.id);
      if (!waiting) {
        return;
      }
      this.pending.delete(message.id);
      clearTimeout(waiting.timer);
      if (typeof message.error === "string") {
        waiting.reject(new Error(message.error));
      } else {
        waiting.resolve(message.result);
      }
      return;
    }
    this.onExtensionEvent(message);
  }

  private onExtensionEvent(message: Record<string, unknown>): void {
    const tabId = Number(message.tabId);
    switch (message.type) {
      case "cdp":
        this.onTabEvent(tabId, message);
        return;
      case "tabOpened":
        this.onTabOpened(tabId, message).catch((error: unknown) => {
          this.options.log(`extension: a new tab: ${String(error)}`);
        });
        return;
      case "tabUpdated": {
        const key = this.tabKeys.get(tabId);
        const tab =
          key === undefined ? undefined : this.groups.get(key)?.tabs.get(tabId);
        if (tab && key !== undefined) {
          tab.url = textOrUndefined(message.url) ?? tab.url;
          tab.title = textOrUndefined(message.title) ?? tab.title;
          const icon = textOrUndefined(message.favIconUrl);
          if (icon) {
            tab.favIconUrl = icon;
          }
          this.options.onTabs?.(key);
        }
        return;
      }
      case "downloaded":
        this.onDownloaded(message);
        return;
      case "tabRemoved":
      case "detached":
        this.forget(tabId);
        return;
      default:
    }
  }

  /** The browser saved an agent tab's download in its own folder. */
  private onDownloaded(message: Record<string, unknown>): void {
    const { downloadId, guid, path } = message;
    if (
      typeof downloadId === "number" &&
      typeof guid === "string" &&
      typeof path === "string" &&
      this.tabKeys.has(Number(message.tabId))
    ) {
      this.options.onDownload?.({ kind: "saved", downloadId, guid, path });
    }
  }

  /** A download an agent tab's page started, or its progress. */
  private onPageDownload(
    tabId: number,
    method: string,
    params: Record<string, unknown>
  ): void {
    const guid = textOrUndefined(params.guid);
    if (!guid) {
      return;
    }
    if (method === "Page.downloadWillBegin") {
      const url = textOrUndefined(params.url);
      const suggestedFilename = textOrUndefined(params.suggestedFilename);
      this.options.onDownload?.({
        kind: "begin",
        guid,
        tabId,
        ...(url ? { url } : {}),
        ...(suggestedFilename ? { suggestedFilename } : {}),
      });
      return;
    }
    const state = textOrUndefined(params.state);
    this.options.onDownload?.({
      kind: "progress",
      guid,
      ...(typeof params.receivedBytes === "number"
        ? { receivedBytes: params.receivedBytes }
        : {}),
      ...(state ? { state } : {}),
    });
  }

  /** What the bridge itself follows: frames attached, the tab's address. */
  private trackTargets(
    group: Group,
    tabId: number,
    method: string,
    params: Record<string, unknown>,
    childSession: string | undefined
  ): void {
    const child = typeof params.sessionId === "string" ? params.sessionId : "";
    if (method === "Target.attachedToTarget" && child) {
      group.children.set(child, tabId);
      const info = params.targetInfo as { type?: string } | undefined;
      if (info?.type === "iframe") {
        // A cross-site frame (a payment form) is checked with its tab.
        this.requests.intercept(tabId, child).catch(() => undefined);
      }
      return;
    }
    if (method === "Target.detachedFromTarget" && child) {
      group.children.delete(child);
      return;
    }
    if (method === "Page.frameNavigated" && !childSession) {
      const frame = params.frame as
        | { parentId?: string; url?: string }
        | undefined;
      const tab = group.tabs.get(tabId);
      if (tab && frame && !frame.parentId && frame.url) {
        tab.url = frame.url;
        this.options.onTabs?.(group.key);
      }
    }
  }

  private onTabEvent(tabId: number, message: Record<string, unknown>): void {
    const key = this.tabKeys.get(tabId);
    const group = key === undefined ? undefined : this.groups.get(key);
    if (!group) {
      return;
    }
    const method = String(message.method ?? "");
    const params = (message.params ?? {}) as Record<string, unknown>;
    const childSession = textOrUndefined(message.sessionId);
    if (
      method === "Fetch.requestPaused" &&
      this.requests.owns(tabId, childSession)
    ) {
      // The request check's own: Playwright never asked for these.
      this.requests.paused(group.key, tabId, childSession, params);
      return;
    }
    if (
      !childSession &&
      (method === "Page.downloadWillBegin" ||
        method === "Page.downloadProgress")
    ) {
      this.onPageDownload(tabId, method, params);
    }
    this.trackTargets(group, tabId, method, params, childSession);
    broadcast(group, {
      method,
      params,
      sessionId:
        typeof message.sessionId === "string"
          ? message.sessionId
          : sessionOfTab(tabId),
    });
  }

  /** A tab an agent's page opened (a popup): its group's, attached. */
  private async onTabOpened(
    tabId: number,
    message: Record<string, unknown>
  ): Promise<void> {
    const key = String(message.key ?? "");
    const group = this.adopt(key, {
      tabId,
      key,
      groupId: -1,
      title: "",
      url: "",
    });
    const opener = Number(message.openerTabId);
    this.requests.opened(key, opener, tabId);
    if (group.attaching.size > 0) {
      await this.attachTab(group, tabId, opener);
    }
  }

  private async attachTab(
    group: Group,
    tabId: number,
    openerTabId?: number
  ): Promise<void> {
    await this.request("debugger.attach", { tabId });
    await this.requests.intercept(tabId).catch(() => undefined);
    const tab = group.tabs.get(tabId);
    if (!tab) {
      return;
    }
    const opener =
      openerTabId !== undefined && group.tabs.has(openerTabId)
        ? openerTabId
        : undefined;
    const event = {
      method: "Target.attachedToTarget",
      params: {
        sessionId: sessionOfTab(tabId),
        targetInfo: targetInfoOf(tab, opener),
        waitingForDebugger: false,
      },
    };
    for (const client of group.attaching) {
      client.send(JSON.stringify(event));
    }
  }

  private onClose(ws: BunSocket): void {
    if (ws.data.kind === "relay") {
      const group = this.groups.get(ws.data.key ?? "");
      group?.clients.delete(ws);
      group?.attaching.delete(ws);
      return;
    }
    if (ws !== this.extension) {
      return;
    }
    this.extension = undefined;
    clearInterval(this.ping);
    this.options.log("extension: disconnected");
    for (const [id, waiting] of this.pending) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error("The Browser disconnected."));
      this.pending.delete(id);
    }
    for (const group of this.groups.values()) {
      for (const tabId of [...group.tabs.keys()]) {
        this.forget(tabId);
      }
    }
  }

  private async onRelayMessage(
    ws: BunSocket,
    message: CdpMessage
  ): Promise<void> {
    const group = this.groupOf(ws.data.key ?? "");
    group.clients.add(ws);
    const { id, method = "", params = {}, sessionId } = message;
    try {
      const result = sessionId
        ? await this.onTabCommand(group, sessionId, method, params)
        : await this.onBrowserCommand(group, ws, method, params);
      ws.send(
        JSON.stringify({
          id,
          ...(sessionId ? { sessionId } : {}),
          result: result ?? {},
        })
      );
    } catch (error) {
      ws.send(
        JSON.stringify({
          id,
          ...(sessionId ? { sessionId } : {}),
          error: {
            code: -32_000,
            message: error instanceof Error ? error.message : String(error),
          },
        })
      );
    }
  }

  /** A command for one of the group's tabs (or a frame or worker in one). */
  private async onTabCommand(
    group: Group,
    sessionId: string,
    method: string,
    params: Record<string, unknown>
  ): Promise<unknown> {
    if (method.startsWith("Storage.") || method === "Network.getAllCookies") {
      throw new Error(COOKIE_REFUSAL);
    }
    const tabId = tabOfSession(sessionId) ?? group.children.get(sessionId);
    if (tabId === undefined || !group.tabs.has(tabId)) {
      throw new Error(`No such session ${sessionId}.`);
    }
    const child = tabOfSession(sessionId) === undefined ? sessionId : undefined;
    const result = await this.request("debugger.send", {
      tabId,
      method,
      params,
      ...(child ? { sessionId: child } : {}),
    });
    if (method === "Fetch.enable" || method === "Fetch.disable") {
      // Playwright's own routes: its Fetch replaces the check's while on.
      const again = this.requests.playwrightFetch(
        tabId,
        child,
        method === "Fetch.enable"
      );
      if (again) {
        await this.requests.intercept(tabId, child).catch(() => undefined);
      }
    }
    return result;
  }

  /** The browser-level protocol, for the group only. */
  private async onBrowserCommand(
    group: Group,
    ws: BunSocket,
    method: string,
    params: Record<string, unknown>
  ): Promise<unknown> {
    if (method.startsWith("Storage.")) {
      throw new Error(COOKIE_REFUSAL);
    }
    switch (method) {
      case "Browser.getVersion": {
        const agent = this.hello.browser;
        return {
          protocolVersion: "1.3",
          product: CHROME_PRODUCT.exec(agent)?.groups?.product ?? "Chrome/0",
          revision: "",
          userAgent: agent,
          jsVersion: "",
        };
      }
      case "Target.setAutoAttach": {
        group.attaching.add(ws);
        await this.attachExisting(group, ws);
        return {};
      }
      case "Target.getTargetInfo":
        return {
          targetInfo: {
            targetId: "browser",
            type: "browser",
            title: "",
            url: "",
            attached: true,
          },
        };
      case "Target.getBrowserContexts":
        return { browserContextIds: [] };
      case "Target.createTarget":
        return await this.createTab(group, params);
      case "Target.closeTarget": {
        const tabId = tabOfSession(String(params.targetId ?? ""));
        if (tabId === undefined || !group.tabs.has(tabId)) {
          return { success: false };
        }
        await this.request("tab.close", { tabId });
        return { success: true };
      }
      case "Target.activateTarget": {
        const tabId = tabOfSession(String(params.targetId ?? ""));
        if (tabId !== undefined && group.tabs.has(tabId)) {
          await this.request("tab.activate", { tabId });
        }
        return {};
      }
      case "Target.setDiscoverTargets":
      case "Target.detachFromTarget":
      case "Browser.setDownloadBehavior":
      case "Browser.grantPermissions":
      case "Browser.resetPermissions":
      case "Browser.close":
        // The person's browser: never closed, nor its settings changed.
        return {};
      default:
        throw new Error(`${method} isn't available in the Browser.`);
    }
  }

  private async attachExisting(group: Group, ws: BunSocket): Promise<void> {
    if (!this.connected) {
      return;
    }
    const listed = (await this.request("tabs.list", {
      key: group.key,
    })) as unknown[] | null;
    for (const item of listed ?? []) {
      const tab = toExtensionTab(item);
      if (tab) {
        this.adopt(group.key, tab);
      }
    }
    for (const tabId of group.tabs.keys()) {
      // biome-ignore lint/performance/noAwaitInLoops: one attach at a time
      await this.request("debugger.attach", { tabId });
      await this.requests.intercept(tabId).catch(() => undefined);
      const tab = group.tabs.get(tabId);
      if (tab) {
        ws.send(
          JSON.stringify({
            method: "Target.attachedToTarget",
            params: {
              sessionId: sessionOfTab(tabId),
              targetInfo: targetInfoOf(tab),
              waitingForDebugger: false,
            },
          })
        );
      }
    }
  }

  private async createTab(
    group: Group,
    params: Record<string, unknown>
  ): Promise<{ targetId: string }> {
    const url = typeof params.url === "string" ? params.url : "about:blank";
    const tab = toExtensionTab(
      await this.request("tab.create", {
        key: group.key,
        title: group.title,
        url,
        active: false,
      })
    );
    if (!tab) {
      throw new Error("The Browser didn't open a tab.");
    }
    this.adopt(group.key, tab);
    await this.attachTab(group, tab.tabId);
    return { targetId: sessionOfTab(tab.tabId) };
  }
}

/**
 * The check page's answer: loaded, and whether this profile kept the
 * page's own cookie. The first visit sets it and loads the page once more.
 */
export const CHECK_PAGE_SCRIPT = `(() => {
  const state = document.body && document.body.dataset.handoffCheck;
  if (document.readyState !== "complete" || !state) return { ready: false };
  if (state === "profile") return { ready: true, profile: true };
  if (sessionStorage.getItem("handoffCheckReloaded")) return { ready: true, profile: false };
  sessionStorage.setItem("handoffCheckReloaded", "1");
  setTimeout(() => location.reload(), 0);
  return { ready: false };
})()`;

export const CHECK_COOKIE = "handoff_profile";
