/**
 * The network half of the browser's Ask me first check (docs/browser.md):
 * one DevTools connection to the Handoff window that intercepts every
 * request its tabs (and their frames) send, with CDP's Fetch domain. While
 * an agent's call that said it only looks is running (and a moment after),
 * a request that would change state (`requestVerdict`) is failed before it
 * leaves the browser and reported to that call; everything else goes on at
 * once. When no agent is acting, nothing is held: a person signing in, or
 * browsing in the window, is never stopped.
 */
import type { PageRequest } from "../browser-guard.ts";
import { requestVerdict } from "../browser-guard.ts";

/** After a "look" call answers, its late requests are still checked. */
const TAIL_MS = 1500;
const CONNECT_TIMEOUT_MS = 5000;
const COMMAND_TIMEOUT_MS = 5000;

/** One "look" call's watch: the requests held while it ran. */
export interface NetworkWatch {
  close: () => void;
  held: PageRequest[];
}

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
  private readonly attached = new Set<string>();
  private readonly watches = new Set<NetworkWatch>();
  private armedUntil = 0;
  /** Held after every watch closed: told with the agent's next call. */
  private late: PageRequest[] = [];
  private readonly log: (message: string) => void;
  /** Requests never held (the runtime's own pages). */
  private readonly exempt: (url: string) => boolean;

  constructor(options: {
    exempt: (url: string) => boolean;
    log: (message: string) => void;
  }) {
    this.log = options.log;
    this.exempt = options.exempt;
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

  /** Starts checking requests for one "look" call. */
  open(): NetworkWatch {
    const watch: NetworkWatch = {
      held: [],
      close: () => {
        this.watches.delete(watch);
        this.armedUntil = Date.now() + TAIL_MS;
      },
    };
    this.watches.add(watch);
    return watch;
  }

  /**
   * A call allowed to change something starts: the last "look" call's
   * moment after is over, so the change isn't held for it.
   */
  disarm(): void {
    this.armedUntil = 0;
  }

  /** Requests held after their call answered (once). */
  takeLate(): PageRequest[] {
    const { late } = this;
    this.late = [];
    return late;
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
    this.attached.clear();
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
    await this.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
    const { targetInfos } = (await this.send("Target.getTargets", {})) as {
      targetInfos?: { targetId: string; type: string }[];
    };
    for (const target of targetInfos ?? []) {
      if (INTERCEPTED.has(target.type) && !this.attached.has(target.targetId)) {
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
      this.onAttached(message.params ?? {});
    } else if (message.method === "Fetch.requestPaused" && message.sessionId) {
      this.onPaused(message.sessionId, (message.params ?? {}) as PausedRequest);
    }
  }

  private onAttached(params: Record<string, unknown>): void {
    const sessionId =
      typeof params.sessionId === "string" ? params.sessionId : "";
    const info = (params.targetInfo ?? {}) as {
      targetId?: string;
      type?: string;
    };
    if (!(sessionId && info.targetId && INTERCEPTED.has(info.type ?? ""))) {
      return;
    }
    this.attached.add(info.targetId);
    const setUp = async () => {
      // Its frames from other sites (a payment form) are targets too.
      await this.send(
        "Target.setAutoAttach",
        { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
        sessionId
      );
      await this.send(
        "Fetch.enable",
        { patterns: [{ urlPattern: "*", requestStage: "Request" }] },
        sessionId
      );
    };
    setUp().catch((error: unknown) => {
      this.log(
        `browser: couldn't check a tab's requests: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  }

  private watching(): boolean {
    return this.watches.size > 0 || Date.now() < this.armedUntil;
  }

  private onPaused(sessionId: string, paused: PausedRequest): void {
    const { requestId } = paused;
    if (!requestId) {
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
      this.watching() &&
      !this.exempt(request.url) &&
      requestVerdict(request) === "hold";
    if (!hold) {
      this.send("Fetch.continueRequest", { requestId }, sessionId).catch(
        () => undefined
      );
      return;
    }
    this.log(`browser: held ${request.method} ${request.url}`);
    if (this.watches.size === 0) {
      this.late.push(request);
    }
    for (const watch of this.watches) {
      watch.held.push(request);
    }
    this.send(
      "Fetch.failRequest",
      { requestId, errorReason: "BlockedByClient" },
      sessionId
    ).catch(() => undefined);
  }
}
