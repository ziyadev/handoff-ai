import type { ConvexReactClient } from "convex/react";
import { queuedMessageCount } from "#/lib/message-outbox.ts";

// Messages, approvals and other changes wait in the Convex client's memory
// until the backend takes them (a dropped connection holds them). A full
// page reload or an app restart throws that memory away, so anything the
// app reloads or restarts on its own first checks here. Closing the tab is
// covered by the Convex client itself (its `beforeunload` warning).

type Client = Pick<ConvexReactClient, "connectionState">;

/** Messages still in an outbox (a parameter so tests don't share the page's outboxes). */
type QueuedCount = () => number;

/** Changes the backend hasn't confirmed yet (and messages still in an outbox). */
export const pendingSendCount = (
  client: Client,
  queued: QueuedCount = queuedMessageCount
): number => client.connectionState().inflightMutations + queued();

/** What to ask before dropping them (`action`: "reload", "restart"). */
export const pendingSendsWarning = (
  count: number,
  action: "reload" | "restart" = "reload"
): string => {
  const doing = action === "reload" ? "Reloading" : "Restarting";
  const what =
    count === 1
      ? "A message or change you made hasn't reached Handoff yet"
      : `${count} messages or changes you made haven't reached Handoff yet`;
  return `${what}. ${doing} now loses ${count === 1 ? "it" : "them"}. ${action === "reload" ? "Reload" : "Restart"} anyway?`;
};

/**
 * The browser's own yes/no box: it also works where the app's dialogs can't
 * (an error page, the connection bar before anything loaded).
 */
export const confirmDropping = (message: string): boolean =>
  // biome-ignore lint/suspicious/noAlert: a blocking yes/no before losing work.
  window.confirm(message);

/**
 * Reloads, unless changes are still waiting to go out and the person would
 * rather keep them. True when it reloaded.
 */
export const reloadUnlessSending = (
  client: Client,
  reload: () => void = () => window.location.reload(),
  confirm: (message: string) => boolean = confirmDropping,
  queued: QueuedCount = queuedMessageCount
): boolean => {
  const count = pendingSendCount(client, queued);
  if (count > 0 && !confirm(pendingSendsWarning(count))) {
    return false;
  }
  reload();
  return true;
};

/** How often `waitForSends` looks again. */
const SEND_POLL_MS = 100;

/**
 * Resolves once nothing is waiting to go out (true), or after `timeoutMs`
 * with something still waiting (false). For restarts that can wait a moment.
 */
export const waitForSends = async (
  client: Client,
  timeoutMs: number,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
  queued: QueuedCount = queuedMessageCount
): Promise<boolean> => {
  let waited = 0;
  while (pendingSendCount(client, queued) > 0) {
    if (waited >= timeoutMs) {
      return false;
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling, one at a time.
    await sleep(SEND_POLL_MS);
    waited += SEND_POLL_MS;
  }
  return true;
};
