/**
 * How Handoff's extension and the Handoff app on this computer talk
 * (docs/browser.md "Your own browser"). The same values are in the
 * runtime's browser-extension.ts; its test checks they match.
 *
 * - The app listens on the first free port of EXTENSION_PORTS, on
 *   127.0.0.1 only. The extension connects to `ws://127.0.0.1:<port>/extension`
 *   and says hello with the pairing token it got from the pairing page; the
 *   app welcomes it, or closes the connection for any other origin than this
 *   extension's or a wrong token (the extension then tries the next port).
 * - Then the app asks (`Request`) and the extension answers (`Reply`); the
 *   extension also tells what happens in its tabs (`ExtensionEvent`).
 * - The extension only ever touches tabs it opened for an agent (in that
 *   agent's tab group) and the tabs those open. It never reads cookies or
 *   passwords: pages are driven through the debugger, like a person would.
 */

export const EXTENSION_PORTS = [47_811, 47_812, 47_813, 47_814, 47_815];
export const EXTENSION_PATH = "/extension";
/** The app pings this often; the connection keeps the worker awake. */
export const PING_MS = 20_000;

export interface Hello {
  browser: string;
  incognito: boolean;
  token: string;
  type: "hello";
  version: string;
}

/** The app's answer to a hello with the right token. */
export const WELCOME = "welcome";
export interface Welcome {
  type: typeof WELCOME;
}

export type Method =
  | "debugger.attach"
  | "debugger.detach"
  | "debugger.send"
  | "download.forget"
  | "group.get"
  | "group.tidy"
  | "ping"
  | "tab.activate"
  | "tab.close"
  | "tab.create"
  | "tabs.list";

export interface Request {
  id: number;
  method: Method;
  params?: Record<string, unknown>;
}

export interface Reply {
  error?: string;
  id: number;
  result?: unknown;
}

export type ExtensionEvent =
  | {
      method: string;
      params?: Record<string, unknown>;
      sessionId?: string;
      tabId: number;
      type: "cdp";
    }
  | { reason: string; tabId: number; type: "detached" }
  | { key: string; openerTabId: number; tabId: number; type: "tabOpened" }
  | { tabId: number; type: "tabRemoved" }
  | {
      favIconUrl?: string;
      tabId: number;
      title?: string;
      type: "tabUpdated";
      url?: string;
    }
  /**
   * A download an agent's tab started (its `Page.downloadWillBegin`) is in
   * the browser's own folder now: the app takes it (`path`) and then asks
   * for it to go (`download.forget`).
   */
  | {
      bytes: number;
      downloadId: number;
      guid: string;
      path: string;
      tabId: number;
      type: "downloaded";
    };

/** What a tab of an agent's is, as `tabs.list` and `tab.create` say. */
export interface AgentTab {
  favIconUrl?: string;
  groupId: number;
  key: string;
  tabId: number;
  title: string;
  url: string;
}
