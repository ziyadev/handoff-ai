import { runFunction } from "./convex-admin.ts";
import { errorMessage, log } from "./log.ts";

/**
 * Desktop notifications (packages/backend/convex/desktopNotifyModel.ts): the
 * backend queues them, this loop claims them with the admin key and hands
 * each to the Tauri shell as a `HANDOFF_NOTIFY <json>` stdout line (only
 * the shell reads stdout). The shell shows it while the main window is not
 * focused and opens `path` on a click (src-tauri/src/notify.rs).
 */

export const NOTIFY_PREFIX = "HANDOFF_NOTIFY";
const POLL_MS = 2000;
/** After a failure (backend restarting), wait longer before the next try. */
const BACKOFF_MS = 15_000;

export interface ShellNotification {
  body: string;
  path: string;
  title: string;
}

const isNotification = (value: unknown): value is ShellNotification => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { body, path, title } = value as Record<string, unknown>;
  return (
    typeof body === "string" &&
    typeof path === "string" &&
    typeof title === "string"
  );
};

/** The line the shell reads: one JSON object, never a raw newline in it. */
export const notifyLine = ({ title, body, path }: ShellNotification): string =>
  `${NOTIFY_PREFIX} ${JSON.stringify({ title, body, path })}\n`;

/** Starts polling; returns a stop function. */
export const watchNotifications = (
  adminKey: string,
  write: (line: string) => void = (line) => process.stdout.write(line)
): (() => void) => {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async (): Promise<void> => {
    let wait = POLL_MS;
    try {
      const claimed = await runFunction(
        adminKey,
        "desktopNotify:claimForDesktop"
      );
      for (const item of Array.isArray(claimed) ? claimed : []) {
        if (isNotification(item)) {
          write(notifyLine(item));
        }
      }
    } catch (error) {
      log("notify", `claiming notifications failed: ${errorMessage(error)}`);
      wait = BACKOFF_MS;
    }
    if (!stopped) {
      timer = setTimeout(tick, wait);
    }
  };
  timer = setTimeout(tick, POLL_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
};
