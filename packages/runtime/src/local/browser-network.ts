/**
 * The network half of the browser's Ask me first check (docs/browser.md):
 * one DevTools connection to the Handoff window that intercepts the
 * requests of the agents' own tabs (and their frames), with CDP's Fetch
 * domain. While an agent's call that said it only looks is running (and a
 * moment after), a request that would change state (`requestVerdict`) is
 * failed before it leaves the browser and reported to that call; everything
 * else goes on at once. The person's tabs are never intercepted: a tab is
 * an agent's when it opened during an agent's call (its own tab, a popup it
 * clicked open), or when it is the one tab on the page the agent is on.
 */
import type { PageRequest } from "../browser-guard.ts";
import { requestVerdict } from "../browser-guard.ts";
import type { BrowserDownloads } from "./browser-downloads.ts";

/** After a "look" call answers, its late requests are still checked. */
const TAIL_MS = 1500;
const CONNECT_TIMEOUT_MS = 5000;
const COMMAND_TIMEOUT_MS = 5000;

/**
 * One "look" call's watch: the requests held while it ran. It covers the
 * calling agent's own tabs (`tabs`, page target ids, and the tabs that
 * open while it runs), never another agent's: two agents at once don't
 * hold each other's requests. Without `tabs` (an agent whose tab isn't
 * known yet) it covers every agent tab.
 */
export interface NetworkWatch {
  close: () => void;
  held: PageRequest[];
  tabs?: Set<string>;
}

/** Where an agent's tab carries its mark (`coverAgentTab`'s `mark`). */
export const TAB_MARK = "__handoffTab";

interface CdpMessage {
  error?: { message?: string };
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  sessionId?: string;
}

interface PausedRequest {
  request?: {
    headers?: Record<string, string>;
    method?: string;
    postData?: string;
    url?: string;
  };
  requestId?: string;
  resourceType?: string;
}

const INTERCEPTED = new Set(["page", "iframe"]);

const headerOf = (
  headers: Record<string, string> | undefined,
  name: string
): string | undefined => {
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === name) {
      return value;
    }
  }
  return undefined;
};

export class NetworkGate {
  private socket: WebSocket | undefined;
  private connecting: Promise<void> | undefined;
  private url: string | undefined;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { reject: (error: Error) => void; resolve: (result: unknown) => void }
  >();
  /** Page and frame targets seen: their DevTools session. */
  private readonly sessions = new Map<string, string>();
  /** A frame's session → the page target it belongs to. */
  private readonly frameOf = new Map<string, string>();
  /** Session → its target. */
  private readonly targetOf = new Map<string, string>();
  /** Tabs that were open when the check connected (the person's, unless marked). */
  private readonly existing = new Set<string>();
  /** The agents' tabs: only these are intercepted. */
  private readonly agentTabs = new Set<string>();
  /** Fetch is on for these sessions. */
  private readonly intercepted = new Set<string>();
  private agentCalls = 0;
  /** Tab setups still running (Fetch being turned on). */
  private readonly settling = new Set<Promise<unknown>>();
  private readonly watches = new Set<NetworkWatch>();
  /** The moment after a "look" call, per tab ("" for every agent tab). */
  private readonly armedUntil = new Map<string, number>();
  /** Held after every watch closed: told with the agent's next call. */
  private late: { page: string; request: PageRequest }[] = [];
  private readonly log: (message: string) => void;
  /** Requests never held (the runtime's own pages). */
  private readonly exempt: (url: string) => boolean;
  /** Where the browser's downloads go (all of them, over this connection). */
  private readonly downloads: BrowserDownloads | undefined;

  constructor(options: {
    downloads?: BrowserDownloads;
    exempt: (url: string) => boolean;
    log: (message: string) => void;
  }) {
    this.log = options.log;
    this.exempt = options.exempt;
    this.downloads = options.downloads;
  }

  /** Whether the window's requests are being checked. */
  get connected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  /** Connects to the browser's DevTools socket (again after it closed). */
  async ensure(url: string): Promise<void> {
    if (this.connected && this.url === url) {
      return;
    }
    if (this.url !== url) {
      this.socket?.close();
    }
    this.url = url;
    this.connecting ??= this.connect(url).finally(() => {
      this.connecting = undefined;
    });
    await this.connecting;
  }

  /** An agent's call starts: tabs opened until it ends are the agent's. */
  beginAgentCall(): () => void {
    this.agentCalls += 1;
    let ended = false;
    return () => {
      if (!ended) {
        ended = true;
        this.agentCalls -= 1;
      }
    };
  }

  /**
   * Makes sure the tab the agent is on (`pageUrl`) is intercepted, and
   * says which it is: its page target ids, `[]` when the agent has no page
   * yet (its own tab is new: covered once it opens), or undefined when it
   * can't tell which tab that is (two tabs on the same page that `mark`
   * can't tell apart): nothing of the person's is ever held. `mark` sets
   * a mark in the agent's own tab (through Playwright) and answers it.
   */
  async coverAgentTab(
    pageUrl: string | undefined,
    mark?: () => Promise<string | undefined>
  ): Promise<string[] | undefined> {
    await Promise.all(this.settling);
    const { targetInfos } = (await this.send("Target.getTargets", {})) as {
      targetInfos?: { targetId: string; type: string; url: string }[];
    };
    const pages = (targetInfos ?? []).filter((info) => info.type === "page");
    const candidates = pageUrl
      ? pages.filter((info) => info.url === pageUrl)
      : [];
    if (!pageUrl) {
      return this.agentTabs.size > 0 ? [] : undefined;
    }
    if (candidates.length <= 1) {
      const only = candidates[0]?.targetId;
      return only ? [await this.markAgentTab(only)] : undefined;
    }
    const marked = mark
      ? await this.markedTab(
          candidates.map((info) => info.targetId),
          await mark()
        )
      : undefined;
    if (marked) {
      return [await this.markAgentTab(marked)];
    }
    // Told apart from the person's tabs, not from each other: checked together.
    const agents = candidates
      .map((info) => info.targetId)
      .filter((targetId) => this.agentTabs.has(targetId));
    return agents.length > 0 ? agents : undefined;
  }
  /** Of `targets`, the one whose page carries `mark` (TAB_MARK). */
  private async markedTab(
    targets: readonly string[],
    mark: string | undefined
  ): Promise<string | undefined> {
    if (!mark) {
      return undefined;
    }
    const marks = await Promise.all(
      targets.map(async (targetId) => {
        const session = this.sessions.get(targetId);
        if (!session) {
          return;
        }
        try {
          const { result } = (await this.send(
            "Runtime.evaluate",
            { expression: `window.${TAB_MARK} ?? null`, returnByValue: true },
            session
          )) as { result?: { value?: unknown } };
          return result?.value;
        } catch {
          // A tab that doesn't answer has no mark.
          return null;
        }
      })
    );
    return targets.find((_, index) => marks[index] === mark);
  }

  /**
   * The agent's tab on the first of `urls` that exactly one of its tabs is
   * on (Playwright's list has no ids), with its DevTools session.
   */
  private async agentTabOn(
    urls: readonly string[]
  ): Promise<{ session: string; targetId: string } | undefined> {
    const { targetInfos } = (await this.send("Target.getTargets", {})) as {
      targetInfos?: { targetId: string; type: string; url: string }[];
    };
    const tabs = (targetInfos ?? []).filter(
      (info) => info.type === "page" && this.agentTabs.has(info.targetId)
    );
    for (const url of urls) {
      const onUrl = tabs.filter((info) => info.url === url);
      const [only] = onUrl;
      const session = only ? this.sessions.get(only.targetId) : undefined;
      if (onUrl.length === 1 && only && session) {
        return { session, targetId: only.targetId };
      }
    }
    return undefined;
  }

  /**
   * Stops a page load that never ends in the agent's tab (`urls`, in
   * order: the address being loaded, then the page before): the tab stays
   * on what it showed. False when it can't tell which tab that is.
   */
  async stopLoading(urls: readonly string[]): Promise<boolean> {
    const tab = await this.agentTabOn(urls);
    if (!tab) {
      return false;
    }
    await this.send("Page.stopLoading", {}, tab.session);
    return true;
  }

  /**
   * Closes the agent's tab on `url` whose page froze: nothing Playwright
   * asks of it would answer, and its calls wait behind each other. Never
   * a tab of the person's. False when it can't tell which tab that is.
   */
  async closeFrozenTab(url: string): Promise<boolean> {
    const tab = await this.agentTabOn([url]);
    if (!tab) {
      return false;
    }
    await this.send("Target.closeTarget", { targetId: tab.targetId });
    return true;
  }

  /**
   * Starts checking requests for one "look" call, in the calling agent's
   * `tabs` (every agent tab when undefined).
   */
  open(tabs?: readonly string[]): NetworkWatch {
    const watch: NetworkWatch = {
      held: [],
      ...(tabs ? { tabs: new Set(tabs) } : {}),
      close: () => {
        this.watches.delete(watch);
        const until = Date.now() + TAIL_MS;
        for (const tab of watch.tabs ?? [""]) {
          this.armedUntil.set(tab, until);
        }
      },
    };
    this.watches.add(watch);
    return watch;
  }

  /**
   * A call allowed to change something starts in `tabs`: their last
   * "look" call's moment after is over, so the change isn't held for it.
   * Another agent's moment after stays (`tabs` unknown: only a moment
   * after that covered every agent tab ends).
   */
  disarm(tabs?: readonly string[]): void {
    // An agent whose tab isn't known only had watches over every agent tab.
    this.armedUntil.delete("");
    for (const tab of tabs ?? []) {
      this.armedUntil.delete(tab);
    }
  }

  /** Requests held in `tabs` after their call answered (once). */
  takeLate(tabs?: readonly string[]): PageRequest[] {
    const mine = this.late.filter(
      (entry) => !tabs || tabs.includes(entry.page)
    );
    this.late = this.late.filter((entry) => !mine.includes(entry));
    return mine.map((entry) => entry.request);
  }

  close(): void {
    this.socket?.close();
  }

  private async connect(url: string): Promise<void> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("The browser's DevTools didn't answer."));
      }, CONNECT_TIMEOUT_MS);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("Couldn't reach the browser's DevTools."));
      });
    });
    this.socket = socket;
    for (const set of [this.existing, this.agentTabs, this.intercepted]) {
      set.clear();
    }
    this.sessions.clear();
    this.frameOf.clear();
    this.targetOf.clear();
    socket.addEventListener("message", (event) => {
      this.onMessage(String(event.data));
    });
    socket.addEventListener("close", () => {
      if (this.socket === socket) {
        this.socket = undefined;
      }
      for (const { reject } of this.pending.values()) {
        reject(new Error("The browser closed."));
      }
      this.pending.clear();
    });
    const { targetInfos } = (await this.send("Target.getTargets", {})) as {
      targetInfos?: { targetId: string; type: string }[];
    };
    for (const target of targetInfos ?? []) {
      this.existing.add(target.targetId);
    }
    await this.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
    if (this.downloads) {
      // Downloads land in Handoff's folder, not unseen in the person's
      // (Chrome drops this when the connection closes).
      await this.send(
        "Browser.setDownloadBehavior",
        this.downloads.behavior()
      ).catch((error: unknown) => {
        this.log(
          `browser: downloads stay with the browser: ${error instanceof Error ? error.message : String(error)}`
        );
      });
    }
    for (const target of targetInfos ?? []) {
      if (INTERCEPTED.has(target.type) && !this.sessions.has(target.targetId)) {
        // biome-ignore lint/performance/noAwaitInLoops: one tab at a time.
        await this.send("Target.attachToTarget", {
          targetId: target.targetId,
          flatten: true,
        }).catch(() => undefined);
      }
    }
    this.log("browser: checking the window's requests");
  }

  private send(
    method: string,
    params: Record<string, unknown>,
    sessionId?: string
  ): Promise<unknown> {
    const { socket } = this;
    if (!socket) {
      return Promise.reject(new Error("Not connected to the browser."));
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, COMMAND_TIMEOUT_MS);
      this.pending.set(id, {
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.send(
        JSON.stringify({
          id,
          method,
          params,
          ...(sessionId ? { sessionId } : {}),
        })
      );
    });
  }

  private onMessage(data: string): void {
    let message: CdpMessage;
    try {
      message = JSON.parse(data) as CdpMessage;
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const waiting = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        waiting?.reject(new Error(message.error.message ?? "CDP error"));
      } else {
        waiting?.resolve(message.result ?? {});
      }
      return;
    }
    if (message.method === "Target.attachedToTarget") {
      this.onAttached(message.params ?? {}, message.sessionId);
    } else if (message.method === "Fetch.requestPaused" && message.sessionId) {
      this.onPaused(message.sessionId, (message.params ?? {}) as PausedRequest);
    } else if (message.method?.startsWith("Browser.download")) {
      this.onDownload(message.method, message.params ?? {});
    }
  }

  /** A download's start or progress, told to the downloads. */
  private onDownload(method: string, params: Record<string, unknown>): void {
    const { guid } = params;
    if (!(this.downloads && typeof guid === "string")) {
      return;
    }
    const text = (value: unknown) =>
      typeof value === "string" ? value : undefined;
    if (method === "Browser.downloadWillBegin") {
      const frameId = text(params.frameId);
      this.downloads.begin(
        {
          guid,
          ...(text(params.url) ? { url: text(params.url) } : {}),
          ...(text(params.suggestedFilename)
            ? { suggestedFilename: text(params.suggestedFilename) }
            : {}),
        },
        this.forAgent(frameId)
      );
    } else if (method === "Browser.downloadProgress") {
      this.downloads.progress({
        guid,
        ...(typeof params.receivedBytes === "number"
          ? { receivedBytes: params.receivedBytes }
          : {}),
        ...(text(params.state) ? { state: text(params.state) } : {}),
      });
    }
  }

  /**
   * Whether a download started for an agent: in an agent's tab or one of
   * its frames (a frame's id is its target's), or while an agent's call
   * ran (a frame Handoff doesn't track).
   */
  private forAgent(frameId: string | undefined): boolean {
    if (this.agentCalls > 0) {
      return true;
    }
    if (!frameId) {
      return false;
    }
    const session = this.sessions.get(frameId);
    const page = session ? this.pageOf(session) : frameId;
    return this.agentTabs.has(frameId) || this.agentTabs.has(page ?? "");
  }

  private onAttached(
    params: Record<string, unknown>,
    parentSession: string | undefined
  ): void {
    const sessionId =
      typeof params.sessionId === "string" ? params.sessionId : "";
    const info = (params.targetInfo ?? {}) as {
      targetId?: string;
      type?: string;
    };
    const { targetId } = info;
    if (!(sessionId && targetId && INTERCEPTED.has(info.type ?? ""))) {
      return;
    }
    this.sessions.set(targetId, sessionId);
    this.targetOf.set(sessionId, targetId);
    const parent = parentSession ? this.pageOf(parentSession) : undefined;
    if (info.type === "iframe" && parent) {
      this.frameOf.set(sessionId, parent);
    }
    const setUp = async () => {
      // Its frames from other sites (a payment form) are targets too.
      await this.send(
        "Target.setAutoAttach",
        { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
        sessionId
      );
      const page = this.pageOf(sessionId);
      const opensForAgent =
        info.type === "page" &&
        this.agentCalls > 0 &&
        !this.existing.has(targetId);
      if (opensForAgent) {
        // A popup or new tab opened during a "look" call is checked with it.
        for (const watch of this.watches) {
          watch.tabs?.add(targetId);
        }
        await this.markAgentTab(targetId);
      } else if (page && this.agentTabs.has(page)) {
        await this.intercept(sessionId);
      }
    };
    const settled = setUp()
      .catch((error: unknown) => {
        this.log(
          `browser: couldn't check a tab's requests: ${error instanceof Error ? error.message : String(error)}`
        );
      })
      .finally(() => {
        this.settling.delete(settled);
      });
    this.settling.add(settled);
  }

  /** The page target a session belongs to (itself, or a frame's page). */
  private pageOf(sessionId: string): string | undefined {
    return this.frameOf.get(sessionId) ?? this.targetOf.get(sessionId);
  }

  private async markAgentTab(targetId: string): Promise<string> {
    this.agentTabs.add(targetId);
    const sessions = [...this.targetOf.keys()].filter(
      (session) => this.pageOf(session) === targetId
    );
    for (const session of sessions) {
      // biome-ignore lint/performance/noAwaitInLoops: the tab, then its frames.
      await this.intercept(session);
    }
    return targetId;
  }

  private async intercept(sessionId: string): Promise<void> {
    if (this.intercepted.has(sessionId)) {
      return;
    }
    this.intercepted.add(sessionId);
    await this.send(
      "Fetch.enable",
      { patterns: [{ urlPattern: "*", requestStage: "Request" }] },
      sessionId
    );
  }

  /** The open watches that cover `page`. */
  private watchesOf(page: string): NetworkWatch[] {
    return [...this.watches].filter(
      (watch) => !watch.tabs || watch.tabs.has(page)
    );
  }

  /** Whether a "look" call's requests in `page` are checked now. */
  private watching(page: string): boolean {
    const now = Date.now();
    return (
      this.watchesOf(page).length > 0 ||
      now < (this.armedUntil.get(page) ?? 0) ||
      now < (this.armedUntil.get("") ?? 0)
    );
  }

  private onPaused(sessionId: string, paused: PausedRequest): void {
    const { requestId } = paused;
    if (!requestId) {
      return;
    }
    const page = this.pageOf(sessionId);
    const request: PageRequest = {
      method: paused.request?.method ?? "GET",
      url: paused.request?.url ?? "",
      resourceType: paused.resourceType ?? "Other",
      ...(paused.request?.postData
        ? { postData: paused.request.postData }
        : {}),
      ...(headerOf(paused.request?.headers, "referer")
        ? { pageUrl: headerOf(paused.request?.headers, "referer") }
        : {}),
    };
    const hold =
      page !== undefined &&
      this.agentTabs.has(page) &&
      this.watching(page) &&
      !this.exempt(request.url) &&
      requestVerdict(request) === "hold";
    if (!hold) {
      this.send("Fetch.continueRequest", { requestId }, sessionId).catch(
        () => undefined
      );
      return;
    }
    this.log(`browser: held ${request.method} ${request.url}`);
    const watches = this.watchesOf(page);
    if (watches.length === 0) {
      this.late.push({ page, request });
    }
    for (const watch of watches) {
      watch.held.push(request);
    }
    this.send(
      "Fetch.failRequest",
      { requestId, errorReason: "BlockedByClient" },
      sessionId
    ).catch(() => undefined);
  }
}
