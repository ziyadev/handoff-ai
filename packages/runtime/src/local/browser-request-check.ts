/**
 * The network half of the browser's Ask me first check (docs/browser.md
 * "What the page sends"), in the person's Browser through Handoff's
 * extension. Every agent tab (only tabs Handoff opened for an agent, and
 * the tabs those open) and its cross-site frames have CDP's Fetch domain
 * on, through the extension's debugger. While an agent's call that said it
 * only looks is running (and a moment after), a request that would change
 * state (`requestVerdict`) is failed before it leaves the browser and
 * reported to that call; everything else goes on at once. The person's
 * own tabs are never touched: the extension refuses them.
 *
 * A page answered as a PDF (`application/pdf`, HTTP's own word for it) is
 * saved as a download instead of shown: Chrome's PDF viewer is another
 * extension's page, which Handoff's extension may not drive, so the tab
 * would be lost to the agent. Saved, its text is read (browser-downloads.ts).
 */
import type { PageRequest } from "../browser-guard.ts";
import { requestVerdict } from "../browser-guard.ts";

/** After a "look" call answers, its late requests are still checked. */
const TAIL_MS = 1500;

/** Where an agent's tab carries its mark (to tell two tabs on one page apart). */
export const TAB_MARK = "__handoffTab";

/**
 * One "look" call's watch: the requests held while it ran, in the calling
 * agent's own tabs (`tabs`, and the tabs those open while it runs), never
 * another agent's. Without `tabs` it covers every tab of its group.
 */
export interface RequestWatch {
  close: () => void;
  held: PageRequest[];
  key: string;
  tabs?: Set<number>;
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
  responseHeaders?: { name: string; value: string }[];
  responseStatusCode?: number;
}

const PDF_TYPE = "application/pdf";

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

const targetKey = (tabId: number, sessionId: string | undefined): string =>
  `${tabId}:${sessionId ?? ""}`;

export const FETCH_PATTERNS = {
  patterns: [
    { urlPattern: "*", requestStage: "Request" },
    // Pages, once answered: a PDF is saved instead (see above).
    { urlPattern: "*", resourceType: "Document", requestStage: "Response" },
  ],
};

/** A page's answer headers, `attachment` added when it is a PDF shown inline. */
const asDownload = (
  headers: { name: string; value: string }[]
): { name: string; value: string }[] | undefined => {
  const headerValue = (name: string) =>
    headers.find((header) => header.name.toLowerCase() === name)?.value ?? "";
  const pdf = headerValue("content-type").toLowerCase().startsWith(PDF_TYPE);
  const attached = headerValue("content-disposition")
    .toLowerCase()
    .startsWith("attachment");
  if (!pdf || attached) {
    return undefined;
  }
  return [
    ...headers.filter(
      (header) => header.name.toLowerCase() !== "content-disposition"
    ),
    { name: "Content-Disposition", value: "attachment" },
  ];
};

export class RequestCheck {
  /** Tabs and frames whose requests pass through here. */
  private readonly intercepted = new Set<string>();
  /** Tabs and frames where Playwright turned Fetch on itself (it handles them). */
  private readonly playwright = new Set<string>();
  private readonly watches = new Set<RequestWatch>();
  /** The moment after a "look" call, per tab (-1: every tab of the group). */
  private readonly armedUntil = new Map<string, number>();
  /** Held after every watch closed: told with the agent's next call. */
  private late: { key: string; request: PageRequest; tabId: number }[] = [];
  private readonly options: {
    exempt: (url: string) => boolean;
    log: (message: string) => void;
    send: (
      tabId: number,
      method: string,
      params: Record<string, unknown>,
      sessionId?: string
    ) => Promise<unknown>;
  };

  constructor(options: RequestCheck["options"]) {
    this.options = options;
  }

  /** Turns the check on for an agent tab, or a frame (`sessionId`) in one. */
  async intercept(tabId: number, sessionId?: string): Promise<void> {
    const at = targetKey(tabId, sessionId);
    if (this.intercepted.has(at) || this.playwright.has(at)) {
      return;
    }
    this.intercepted.add(at);
    try {
      await this.options.send(tabId, "Fetch.enable", FETCH_PATTERNS, sessionId);
    } catch (error) {
      this.intercepted.delete(at);
      throw error;
    }
  }

  /** A tab went away (closed, or the debugger let go): forget it. */
  forget(tabId: number): void {
    for (const set of [this.intercepted, this.playwright]) {
      for (const at of [...set]) {
        if (at.startsWith(`${tabId}:`)) {
          set.delete(at);
        }
      }
    }
  }

  /**
   * Playwright turned Fetch on or off for a tab (its own routes): while
   * on, its events are its own; once off, the check turns on again.
   */
  playwrightFetch(
    tabId: number,
    sessionId: string | undefined,
    enabled: boolean
  ): boolean {
    const at = targetKey(tabId, sessionId);
    if (enabled) {
      this.playwright.add(at);
      this.intercepted.delete(at);
      return false;
    }
    this.playwright.delete(at);
    return true;
  }

  /** Whether a paused request in this tab or frame is the check's to answer. */
  owns(tabId: number, sessionId: string | undefined): boolean {
    const at = targetKey(tabId, sessionId);
    return this.intercepted.has(at) && !this.playwright.has(at);
  }

  /** Starts checking requests for one "look" call. */
  open(key: string, tabs?: readonly number[]): RequestWatch {
    const watch: RequestWatch = {
      key,
      held: [],
      ...(tabs && tabs.length > 0 ? { tabs: new Set(tabs) } : {}),
      close: () => {
        this.watches.delete(watch);
        const until = Date.now() + TAIL_MS;
        for (const tab of watch.tabs ?? [-1]) {
          this.armedUntil.set(`${key}:${tab}`, until);
        }
      },
    };
    this.watches.add(watch);
    return watch;
  }

  /** A tab an agent's tab opened during a "look" call is checked with it. */
  opened(key: string, openerTabId: number, tabId: number): void {
    for (const watch of this.watches) {
      if (watch.key === key && watch.tabs?.has(openerTabId)) {
        watch.tabs.add(tabId);
      }
    }
  }

  /**
   * A call allowed to change something starts in `tabs`: their last "look"
   * call's moment after is over, so the change isn't held for it.
   */
  disarm(key: string, tabs?: readonly number[]): void {
    this.armedUntil.delete(`${key}:-1`);
    for (const tab of tabs ?? []) {
      this.armedUntil.delete(`${key}:${tab}`);
    }
  }

  /** Requests held in `tabs` (every tab of the group: none given) after their call answered. */
  takeLate(key: string, tabs?: readonly number[]): PageRequest[] {
    const mine = this.late.filter(
      (entry) =>
        entry.key === key &&
        (!tabs || tabs.length === 0 || tabs.includes(entry.tabId))
    );
    this.late = this.late.filter((entry) => !mine.includes(entry));
    return mine.map((entry) => entry.request);
  }

  private watchesOf(key: string, tabId: number): RequestWatch[] {
    return [...this.watches].filter(
      (watch) => watch.key === key && (!watch.tabs || watch.tabs.has(tabId))
    );
  }

  private watching(key: string, tabId: number): boolean {
    const now = Date.now();
    return (
      this.watchesOf(key, tabId).length > 0 ||
      now < (this.armedUntil.get(`${key}:${tabId}`) ?? 0) ||
      now < (this.armedUntil.get(`${key}:-1`) ?? 0)
    );
  }

  /** A page's answer, on its way: a PDF goes on as a download. */
  private answered(
    tabId: number,
    sessionId: string | undefined,
    requestId: string,
    response: { code: number; headers: { name: string; value: string }[] }
  ): void {
    const goOn = () =>
      this.options
        .send(tabId, "Fetch.continueRequest", { requestId }, sessionId)
        .catch(() => undefined);
    const download = asDownload(response.headers);
    if (!download) {
      goOn();
      return;
    }
    this.options
      .send(
        tabId,
        "Fetch.continueResponse",
        {
          requestId,
          responseCode: response.code,
          responseHeaders: download,
        },
        sessionId
      )
      .catch((error: unknown) => {
        this.options.log(
          `browser: a PDF couldn't be saved instead (${error instanceof Error ? error.message : String(error)})`
        );
        goOn();
      });
  }

  /** `Fetch.requestPaused` in an agent tab of group `key`: on, or held. */
  paused(
    key: string,
    tabId: number,
    sessionId: string | undefined,
    paused: PausedRequest
  ): void {
    const { requestId } = paused;
    if (!requestId) {
      return;
    }
    if (paused.responseStatusCode !== undefined) {
      this.answered(tabId, sessionId, requestId, {
        code: paused.responseStatusCode,
        headers: paused.responseHeaders ?? [],
      });
      return;
    }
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
      this.watching(key, tabId) &&
      !this.options.exempt(request.url) &&
      requestVerdict(request) === "hold";
    if (!hold) {
      this.options
        .send(tabId, "Fetch.continueRequest", { requestId }, sessionId)
        .catch(() => undefined);
      return;
    }
    this.options.log(`browser: held ${request.method} ${request.url}`);
    const watches = this.watchesOf(key, tabId);
    if (watches.length === 0) {
      this.late.push({ key, request, tabId });
    }
    for (const watch of watches) {
      watch.held.push(request);
    }
    this.options
      .send(
        tabId,
        "Fetch.failRequest",
        { requestId, errorReason: "BlockedByClient" },
        sessionId
      )
      .catch(() => undefined);
  }
}
