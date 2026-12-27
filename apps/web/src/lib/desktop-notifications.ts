import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { usePreferences } from "#/lib/preferences.ts";

/**
 * Desktop notifications (packages/backend/convex/desktopNotifyModel.ts).
 *
 * - The desktop app: the backend queues them, the host claims them and the
 *   Tauri shell shows them while the window is not focused; a click opens
 *   the thread (apps/desktop/src-tauri/src/notify.rs). This page only asks
 *   for the OS permission (Settings).
 * - A plain browser: `useBrowserNotifications` claims this person's queued
 *   ones and shows them with the Web Notification API while the tab is in
 *   the background; a click focuses the tab and opens the thread or chat.
 */

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const tauri = (): TauriInternals | undefined =>
  typeof window === "undefined"
    ? undefined
    : (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
        .__TAURI_INTERNALS__;

/** True in the desktop app's window: the shell shows notifications. */
export const shellShowsNotifications = (): boolean =>
  IS_DESKTOP || tauri() !== undefined;

const browserNotifications = (): typeof Notification | undefined =>
  typeof window !== "undefined" && "Notification" in window
    ? window.Notification
    : undefined;

export type NotifyPermission = "granted" | "denied" | "default" | "unsupported";

/** Whether this computer or browser lets Handoff show notifications. */
export const notificationPermission = async (): Promise<NotifyPermission> => {
  const app = tauri();
  if (app) {
    try {
      return (await app.invoke("plugin:notification|is_permission_granted"))
        ? "granted"
        : "default";
    } catch {
      return "unsupported";
    }
  }
  return browserNotifications()?.permission ?? "unsupported";
};

/** Asks the OS (desktop app) or the browser for permission, once. */
export const requestNotificationPermission =
  async (): Promise<NotifyPermission> => {
    const app = tauri();
    if (app) {
      try {
        const state = await app.invoke(
          "plugin:notification|request_permission"
        );
        return state === "granted" ? "granted" : "denied";
      } catch {
        return "unsupported";
      }
    }
    const browser = browserNotifications();
    if (!browser) {
      return "unsupported";
    }
    return await browser.requestPermission();
  };

/** In-app paths only: never another origin (`//host`) or a scheme. */
export const isInAppPath = (path: string): boolean =>
  path.startsWith("/") && !path.startsWith("//") && !path.includes("\\");

export interface ClickDeps {
  focus: () => void;
  navigate: (path: string) => void;
}

/**
 * A click on a notification: bring Handoff to the front, then open the
 * thread (`/threads/hnd-12`) or chat (`/chat/<id>`) it came from. A path
 * that isn't in-app only focuses.
 */
export const openNotification = (path: string, deps: ClickDeps): boolean => {
  deps.focus();
  if (!isInAppPath(path)) {
    return false;
  }
  deps.navigate(path);
  return true;
};

const isInBackground = (): boolean =>
  typeof document !== "undefined" &&
  (document.visibilityState === "hidden" || !document.hasFocus());

interface Shown {
  body: string;
  path: string;
  title: string;
}

/** One Web Notification whose click runs `openNotification`. */
const showInBrowser = (
  browser: typeof Notification,
  item: Shown,
  navigate: (path: string) => void
): void => {
  const shown = new browser(item.title, { body: item.body, tag: item.path });
  shown.onclick = () => {
    openNotification(item.path, { focus: () => window.focus(), navigate });
    shown.close();
  };
};

/**
 * A browser tab (not the desktop app): shows this person's queued
 * notifications while the tab is in the background, each once across tabs
 * (`claim`). In front, they are claimed and dropped: the page shows it.
 */
export const useBrowserNotifications = (): void => {
  const { preferences } = usePreferences();
  const enabled =
    preferences.notifyDesktop &&
    !shellShowsNotifications() &&
    browserNotifications()?.permission === "granted";
  const pending = useQuery(api.desktopNotify.pending, enabled ? {} : "skip");
  const claim = useMutation(api.desktopNotify.claim);
  const navigate = useNavigate();
  const seen = useRef(new Set<Id<"desktopNotifications">>());

  useEffect(() => {
    const browser = browserNotifications();
    if (!(pending && browser)) {
      return;
    }
    const goTo = (path: string) => {
      navigate({ to: path }).catch(() => undefined);
    };
    const deliver = async (id: Id<"desktopNotifications">) => {
      const background = isInBackground();
      const claimed = await claim({ id });
      if (claimed && background) {
        showInBrowser(browser, claimed, goTo);
      }
    };
    for (const item of pending) {
      if (!seen.current.has(item.id)) {
        seen.current.add(item.id);
        deliver(item.id).catch(() => undefined);
      }
    }
  }, [pending, claim, navigate]);
};
