/**
 * Handoff's extension, the service worker: connects to the Handoff app on
 * this computer and lets its agents use this browser, in a tab group per
 * task (titled after it), through the debugger. See protocol.ts.
 */
import type {
  AgentTab,
  ExtensionEvent,
  Hello,
  Method,
  Reply,
  Request,
  Welcome,
} from "./protocol.ts";
import { EXTENSION_PATH, EXTENSION_PORTS, WELCOME } from "./protocol.ts";

/** `chrome.debugger` (its name is a reserved word in a namespace). */
const chromeDebugger = (chrome as unknown as { debugger: ChromeDebuggerApi })
  .debugger;

const PAIRING_KEY = "pairing";
const TABS_KEY = "agentTabs";
const GROUPS_KEY = "agentGroups";
const RECONNECT_ALARM = "handoff-reconnect";
const CONNECT_TIMEOUT_MS = 3000;
const DEBUGGER_VERSION = "1.3";
const COLORS: chrome.tabGroups.Color[] = [
  "blue",
  "purple",
  "cyan",
  "green",
  "orange",
  "pink",
  "yellow",
  "red",
];

interface Pairing {
  port: number;
  token: string;
}

/** What the popup and the pairing page show. */
interface Status {
  connected: boolean;
  paired: boolean;
  port?: number;
}

let socket: WebSocket | undefined;
let connecting: Promise<void> | undefined;
/** tabId -> its agent's group key (kept in session storage over restarts). */
const agentTabs = new Map<number, string>();
/** group key -> tab group id. */
const agentGroups = new Map<string, number>();
const attached = new Set<number>();
/** Agent tabs that just opened a window (`Page.windowOpen`), oldest first. */
const opening: { at: number; tabId: number; url: string }[] = [];
const OPENING_MS = 5000;
/**
 * Downloads agents' tabs started (`Page.downloadWillBegin`), by address,
 * until the browser's own download of that address is known.
 */
const startedDownloads: {
  at: number;
  guid: string;
  tabId: number;
  url: string;
}[] = [];
/** The browser's download ids of agents' downloads -> their tab and guid. */
const agentDownloads = new Map<number, { guid: string; tabId: number }>();
const DOWNLOAD_MATCH_MS = 60_000;
let restored: Promise<void> | undefined;

const restore = (): Promise<void> => {
  restored ??= (async () => {
    const saved = await chrome.storage.session.get([TABS_KEY, GROUPS_KEY]);
    for (const [tab, key] of Object.entries(
      (saved[TABS_KEY] ?? {}) as Record<string, string>
    )) {
      agentTabs.set(Number(tab), key);
    }
    for (const [key, group] of Object.entries(
      (saved[GROUPS_KEY] ?? {}) as Record<string, number>
    )) {
      agentGroups.set(key, group);
    }
  })();
  return restored;
};

const persist = async (): Promise<void> => {
  await chrome.storage.session.set({
    [TABS_KEY]: Object.fromEntries(agentTabs),
    [GROUPS_KEY]: Object.fromEntries(agentGroups),
  });
};

const send = (message: Reply | ExtensionEvent): void => {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
};

const colorOf = (key: string): chrome.tabGroups.Color => {
  let hash = 0;
  for (const char of key) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return COLORS[hash % COLORS.length] ?? "blue";
};

const ownTab = (tabId: unknown): number => {
  const id = Number(tabId);
  if (!agentTabs.has(id)) {
    // Never a tab of the person's.
    throw new Error("That tab isn't one Handoff opened.");
  }
  return id;
};

const describe = async (tabId: number): Promise<AgentTab> => {
  const tab = await chrome.tabs.get(tabId);
  return {
    tabId,
    key: agentTabs.get(tabId) ?? "",
    groupId: tab.groupId,
    title: tab.title ?? "",
    url: tab.url ?? "",
    ...(tab.favIconUrl ? { favIconUrl: tab.favIconUrl } : {}),
  };
};

/** The group for `key`, if it is still there. */
const groupOf = async (
  key: string
): Promise<chrome.tabGroups.TabGroup | undefined> => {
  const id = agentGroups.get(key);
  if (id === undefined) {
    return undefined;
  }
  try {
    return await chrome.tabGroups.get(id);
  } catch {
    agentGroups.delete(key);
    return undefined;
  }
};

/** Puts a tab in `key`'s group (made, and titled, the first time). */
const intoGroup = async (
  tabId: number,
  key: string,
  title: string | undefined
): Promise<number> => {
  const existing = await groupOf(key);
  const groupId = await chrome.tabs.group({
    tabIds: tabId,
    ...(existing ? { groupId: existing.id } : {}),
  });
  if (!existing || (title && existing.title !== title)) {
    await chrome.tabGroups.update(groupId, {
      title: title || existing?.title || "Handoff",
      color: existing?.color ?? colorOf(key),
      collapsed: false,
    });
  }
  agentGroups.set(key, groupId);
  agentTabs.set(tabId, key);
  await persist();
  return groupId;
};

const createTab = async (params: Record<string, unknown>) => {
  const key = String(params.key ?? "");
  if (!key) {
    throw new Error("A tab needs its task's key.");
  }
  const existing = await groupOf(key);
  const window = existing
    ? { id: existing.windowId }
    : await chrome.windows.getLastFocused();
  const tab = await chrome.tabs.create({
    url: typeof params.url === "string" ? params.url : "about:blank",
    active: params.active === true,
    ...(window.id === undefined ? {} : { windowId: window.id }),
  });
  if (tab.id === undefined) {
    throw new Error("The browser didn't open a tab.");
  }
  await intoGroup(
    tab.id,
    key,
    typeof params.title === "string" ? params.title : undefined
  );
  return await describe(tab.id);
};

const attach = async (tabId: number) => {
  if (attached.has(tabId)) {
    return { attached: true };
  }
  try {
    await chromeDebugger.attach({ tabId }, DEBUGGER_VERSION);
  } catch (error) {
    if (!String(error).includes("Another debugger")) {
      throw error;
    }
  }
  attached.add(tabId);
  return { attached: true };
};

const handlers: Record<
  Method,
  (params: Record<string, unknown>) => Promise<unknown>
> = {
  ping: async () => ({ pong: true }),
  "tab.create": createTab,
  "tab.close": async (params) => {
    const tabId = ownTab(params.tabId);
    await chrome.tabs.remove(tabId);
    return {};
  },
  "tab.activate": async (params) => {
    const tab = await chrome.tabs.update(ownTab(params.tabId), {
      active: true,
    });
    if (params.focus === true) {
      // The person asked to see it: its window comes to the front too.
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return {};
  },
  "download.forget": async (params) => {
    const id = Number(params.downloadId);
    if (!agentDownloads.has(id)) {
      throw new Error("That download isn't one an agent's tab started.");
    }
    agentDownloads.delete(id);
    // The app has its copy: the browser's is removed, and its entry.
    await chrome.downloads.removeFile(id).catch(() => undefined);
    await chrome.downloads.erase({ id });
    return {};
  },
  "tabs.list": async (params) => {
    const key = typeof params.key === "string" ? params.key : undefined;
    const ids = [...agentTabs.entries()]
      .filter(([, tabKey]) => key === undefined || tabKey === key)
      .map(([tabId]) => tabId);
    const tabs = await Promise.all(
      ids.map(async (tabId) => {
        try {
          return await describe(tabId);
        } catch {
          agentTabs.delete(tabId);
        }
      })
    );
    return tabs.filter(Boolean);
  },
  "group.get": async (params) => {
    const group = await groupOf(String(params.key ?? ""));
    return group
      ? { id: group.id, title: group.title ?? "", color: group.color }
      : null;
  },
  "group.tidy": async (params) => {
    const group = await groupOf(String(params.key ?? ""));
    if (group) {
      await chrome.tabGroups.update(group.id, { collapsed: true });
    }
    return {};
  },
  "debugger.attach": async (params) => await attach(ownTab(params.tabId)),
  "debugger.detach": async (params) => {
    const tabId = ownTab(params.tabId);
    attached.delete(tabId);
    await chromeDebugger.detach({ tabId }).catch(() => undefined);
    return {};
  },
  "debugger.send": async (params) => {
    const tabId = ownTab(params.tabId);
    await attach(tabId);
    return await chromeDebugger.sendCommand(
      {
        tabId,
        ...(typeof params.sessionId === "string"
          ? { sessionId: params.sessionId }
          : {}),
      },
      String(params.method),
      (params.params ?? {}) as Record<string, unknown>
    );
  },
};

const onRequest = async (request: Request): Promise<void> => {
  await restore();
  const handler = handlers[request.method];
  try {
    if (!handler) {
      throw new Error(`Unknown request ${request.method}.`);
    }
    send({ id: request.id, result: await handler(request.params ?? {}) });
  } catch (error) {
    send({
      id: request.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

const pairing = async (): Promise<Pairing | undefined> => {
  const saved = (await chrome.storage.local.get(PAIRING_KEY))[PAIRING_KEY] as
    | Pairing
    | undefined;
  return saved?.token ? saved : undefined;
};

/**
 * Opens a socket to the app on `port`: resolves once the app welcomed this
 * extension (the right app: its token matched), rejects otherwise.
 */
const openOn = (port: number, token: string): Promise<WebSocket> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${EXTENSION_PATH}`);
    const fail = (why: string) => {
      clearTimeout(timer);
      ws.onclose = null;
      ws.close();
      reject(new Error(why));
    };
    const timer = setTimeout(() => fail("timed out"), CONNECT_TIMEOUT_MS);
    ws.onopen = () => {
      const hello: Hello = {
        type: "hello",
        token,
        version: chrome.runtime.getManifest().version,
        browser: navigator.userAgent,
        incognito: chrome.extension.inIncognitoContext,
      };
      ws.send(JSON.stringify(hello));
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as Partial<Welcome>;
      if (message.type !== WELCOME) {
        fail("not welcomed");
        return;
      }
      clearTimeout(timer);
      resolve(ws);
    };
    ws.onerror = () => fail("refused");
    ws.onclose = () => fail("closed");
  });

/** The connection to the app: requests in, and gone when it closes. */
const adopt = (ws: WebSocket): void => {
  socket = ws;
  ws.onmessage = (event) => {
    onRequest(JSON.parse(String(event.data)) as Request).catch(() => undefined);
  };
  ws.onclose = () => {
    if (socket === ws) {
      socket = undefined;
    }
  };
};

const connect = (): Promise<void> => {
  connecting ??= (async () => {
    const paired = await pairing();
    if (!paired || socket?.readyState === WebSocket.OPEN) {
      return;
    }
    const ports = [
      paired.port,
      ...EXTENSION_PORTS.filter((port) => port !== paired.port),
    ];
    for (const port of ports) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: the saved port first, then in order.
        adopt(await openOn(port, paired.token));
        if (port !== paired.port) {
          await chrome.storage.local.set({
            [PAIRING_KEY]: { ...paired, port },
          });
        }
        return;
      } catch {
        // Not there: the next port.
      }
    }
  })().finally(() => {
    connecting = undefined;
  });
  return connecting;
};

const pairWith = async (port: number, token: string): Promise<void> => {
  if (!(EXTENSION_PORTS.includes(port) && token)) {
    throw new Error("Not a Handoff pairing.");
  }
  const ws = await openOn(port, token);
  if (socket && socket !== ws) {
    socket.onclose = null;
    socket.close();
  }
  adopt(ws);
  await chrome.storage.local.set({ [PAIRING_KEY]: { port, token } });
};

const status = async (): Promise<Status> => {
  const paired = await pairing();
  return {
    paired: paired !== undefined,
    connected: socket?.readyState === WebSocket.OPEN,
    ...(paired ? { port: paired.port } : {}),
  };
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const record = (message ?? {}) as Record<string, unknown>;
  if (record.type === "pair") {
    const port = Number(record.port);
    const token = String(record.token ?? "");
    // Kept only when Handoff on this computer welcomes it: a page that
    // opens the pairing page with made-up values changes nothing.
    pairWith(port, token)
      .then(() => status())
      .then(sendResponse)
      .catch(async () => sendResponse({ ...(await status()), failed: true }));
    return true;
  }
  if (record.type === "status") {
    (async () => {
      await connect();
      sendResponse(await status());
    })().catch(() => sendResponse({ connected: false, paired: false }));
    return true;
  }
});

chromeDebugger.onEvent.addListener((source, method, params) => {
  if (source.tabId === undefined || !agentTabs.has(source.tabId)) {
    return;
  }
  if (
    method === "Page.downloadWillBegin" &&
    typeof params?.url === "string" &&
    typeof params.guid === "string"
  ) {
    startedDownloads.push({
      at: Date.now(),
      guid: params.guid,
      tabId: source.tabId,
      url: params.url,
    });
  }
  if (method === "Page.windowOpen") {
    // A `target=_blank` link opens without an opener: its tab is the one
    // created next (tabs.onCreated).
    opening.push({
      tabId: source.tabId,
      at: Date.now(),
      url: typeof params?.url === "string" ? params.url : "",
    });
  }
  send({
    type: "cdp",
    tabId: source.tabId,
    method,
    ...(params ? { params } : {}),
    ...(source.sessionId ? { sessionId: source.sessionId } : {}),
  });
});

chromeDebugger.onDetach.addListener((source, reason) => {
  if (source.tabId === undefined) {
    return;
  }
  attached.delete(source.tabId);
  if (agentTabs.has(source.tabId)) {
    send({ type: "detached", tabId: source.tabId, reason });
  }
});

/** The agent tab a new tab came from: its opener, or one that just opened a window. */
const openerOf = (tab: chrome.tabs.Tab): number | undefined => {
  if (tab.openerTabId !== undefined && agentTabs.has(tab.openerTabId)) {
    return tab.openerTabId;
  }
  const now = Date.now();
  const recent = opening.filter((item) => now - item.at < OPENING_MS);
  const url = tab.pendingUrl || tab.url || "";
  // The same page, when both are known (a tab the person opens isn't it).
  const match = recent.find((item) => !(item.url && url) || item.url === url);
  opening.length = 0;
  opening.push(...recent.filter((item) => item !== match));
  return match?.tabId;
};

chrome.tabs.onCreated.addListener((tab) => {
  restore()
    .then(async () => {
      const opener = openerOf(tab);
      const key = opener === undefined ? undefined : agentTabs.get(opener);
      if (key === undefined || tab.id === undefined) {
        return;
      }
      // A popup or new tab an agent's page opened: its group, its tab.
      await intoGroup(tab.id, key, undefined);
      send({
        type: "tabOpened",
        tabId: tab.id,
        openerTabId: opener ?? -1,
        key,
      });
    })
    .catch(() => undefined);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (!agentTabs.has(tabId)) {
    return;
  }
  agentTabs.delete(tabId);
  attached.delete(tabId);
  persist().catch(() => undefined);
  send({ type: "tabRemoved", tabId });
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (
    agentTabs.has(tabId) &&
    (change.url || change.title || change.favIconUrl)
  ) {
    send({
      type: "tabUpdated",
      tabId,
      url: change.url,
      title: change.title,
      favIconUrl: change.favIconUrl,
    });
  }
});

/**
 * A finished download of an agent's tab: the one whose address the tab's
 * `Page.downloadWillBegin` named (the oldest such, for the same address
 * twice). The person's own downloads are never told.
 */
chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current !== "complete") {
    return;
  }
  (async () => {
    const [item] = await chrome.downloads.search({ id: delta.id });
    if (!item) {
      return;
    }
    const now = Date.now();
    const fresh = startedDownloads.filter(
      (entry) => now - entry.at < DOWNLOAD_MATCH_MS
    );
    const match = fresh.find(
      (entry) => entry.url === item.url || entry.url === item.finalUrl
    );
    startedDownloads.length = 0;
    startedDownloads.push(...fresh.filter((entry) => entry !== match));
    if (!match) {
      return;
    }
    agentDownloads.set(item.id, { guid: match.guid, tabId: match.tabId });
    send({
      type: "downloaded",
      tabId: match.tabId,
      guid: match.guid,
      downloadId: item.id,
      path: item.filename,
      bytes: item.fileSize || item.totalBytes,
    });
  })().catch(() => undefined);
});

const wake = () => {
  restore()
    .then(connect)
    .catch(() => undefined);
};

chrome.alarms
  .create(RECONNECT_ALARM, { periodInMinutes: 0.5 })
  .catch(() => undefined);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) {
    wake();
  }
});
chrome.runtime.onStartup.addListener(wake);
chrome.runtime.onInstalled.addListener(wake);
wake();
