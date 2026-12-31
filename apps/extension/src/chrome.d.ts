/* biome-ignore-all lint/style/useConsistentMethodSignatures: mirrors the extension APIs. */
/* biome-ignore-all lint/style/noNamespace: the extension APIs are namespaces (`chrome.tabs`). */
// The parts of the extension APIs Handoff's extension uses (no @types/chrome
// dependency). https://developer.chrome.com/docs/extensions/reference/api

declare namespace chrome {
  namespace runtime {
    const id: string;
    function getManifest(): { version: string };
    const onMessage: {
      addListener(
        callback: (
          message: unknown,
          sender: unknown,
          sendResponse: (response: unknown) => void
        ) => boolean | undefined
      ): void;
    };
    function sendMessage(message: unknown): Promise<unknown>;
    const onStartup: { addListener(callback: () => void): void };
    const onInstalled: { addListener(callback: () => void): void };
  }
  namespace extension {
    const inIncognitoContext: boolean;
  }
  namespace storage {
    interface Area {
      get(keys: string | string[]): Promise<Record<string, unknown>>;
      remove(keys: string | string[]): Promise<void>;
      set(items: Record<string, unknown>): Promise<void>;
    }
    const local: Area;
    const session: Area;
  }
  namespace alarms {
    function create(
      name: string,
      info: { periodInMinutes: number }
    ): Promise<void>;
    const onAlarm: {
      addListener(callback: (alarm: { name: string }) => void): void;
    };
  }
  namespace tabs {
    interface Tab {
      active: boolean;
      favIconUrl?: string;
      groupId: number;
      id?: number;
      openerTabId?: number;
      pendingUrl?: string;
      status?: string;
      title?: string;
      url?: string;
      windowId: number;
    }
    function create(properties: {
      active?: boolean;
      url?: string;
      windowId?: number;
    }): Promise<Tab>;
    function get(tabId: number): Promise<Tab>;
    function query(info: { groupId?: number }): Promise<Tab[]>;
    function remove(tabIds: number | number[]): Promise<void>;
    function update(
      tabId: number,
      properties: { active?: boolean }
    ): Promise<Tab>;
    function group(options: {
      groupId?: number;
      tabIds: number | number[];
    }): Promise<number>;
    const onCreated: { addListener(callback: (tab: Tab) => void): void };
    const onRemoved: { addListener(callback: (tabId: number) => void): void };
    const onUpdated: {
      addListener(
        callback: (
          tabId: number,
          change: { favIconUrl?: string; title?: string; url?: string },
          tab: Tab
        ) => void
      ): void;
    };
  }
  namespace tabGroups {
    type Color =
      | "grey"
      | "blue"
      | "red"
      | "yellow"
      | "green"
      | "pink"
      | "purple"
      | "cyan"
      | "orange";
    interface TabGroup {
      collapsed: boolean;
      color: Color;
      id: number;
      title?: string;
      windowId: number;
    }
    function get(groupId: number): Promise<TabGroup>;
    function update(
      groupId: number,
      properties: { collapsed?: boolean; color?: Color; title?: string }
    ): Promise<TabGroup>;
    const onRemoved: {
      addListener(callback: (group: TabGroup) => void): void;
    };
  }
  namespace windows {
    function getLastFocused(): Promise<{ id?: number }>;
    function update(
      windowId: number,
      properties: { focused?: boolean }
    ): Promise<unknown>;
  }
  namespace downloads {
    interface DownloadItem {
      filename: string;
      fileSize: number;
      finalUrl?: string;
      id: number;
      mime?: string;
      state: "in_progress" | "interrupted" | "complete";
      totalBytes: number;
      url: string;
    }
    function search(query: { id?: number }): Promise<DownloadItem[]>;
    function removeFile(downloadId: number): Promise<void>;
    function erase(query: { id?: number }): Promise<number[]>;
    const onChanged: {
      addListener(
        callback: (delta: { id: number; state?: { current?: string } }) => void
      ): void;
    };
  }
}

/** `chrome.debugger` (a reserved word: reached as `chromeDebugger`). */
interface ChromeDebuggee {
  sessionId?: string;
  tabId?: number;
}
interface ChromeDebuggerApi {
  attach(target: ChromeDebuggee, version: string): Promise<void>;
  detach(target: ChromeDebuggee): Promise<void>;
  onDetach: {
    addListener(
      callback: (source: ChromeDebuggee, reason: string) => void
    ): void;
  };
  onEvent: {
    addListener(
      callback: (
        source: ChromeDebuggee,
        method: string,
        params?: Record<string, unknown>
      ) => void
    ): void;
  };
  sendCommand(
    target: ChromeDebuggee,
    method: string,
    params?: Record<string, unknown>
  ): Promise<unknown>;
}
