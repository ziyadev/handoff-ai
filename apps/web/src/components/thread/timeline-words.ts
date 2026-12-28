import type { Activity } from "#/lib/thread-types.ts";

// Plain words for the timeline's quiet lines: a model turn that failed and
// is retried ("…; retrying in 20 seconds.") or ended stuck ("Blocked: …")
// shows as one line, "hit a problem and is retrying…", and only while
// nothing has happened since. Stored events say "thread"; a task page says
// "task".

const RETRY_NOTICE = /; retrying in [^.]+\.$/u;
const BLOCKED_PREFIX = "Blocked: ";

/** The plain line a hiccup shows after the actor's name. */
export const HICCUP_TEXT = "hit a problem and is retrying…";

/** A failed or stuck model turn the backend noted for the record. */
export const isHiccup = (item: Activity): boolean =>
  item.type === "event" &&
  item.kind === "status" &&
  (RETRY_NOTICE.test(item.text) || item.text.startsWith(BLOCKED_PREFIX));

/**
 * The timeline without its hiccups, except the latest one while it is still
 * the last thing that happened (it goes away once the work moves on).
 */
export const hideHiccups = (activities: Activity[]): Activity[] => {
  const last = activities.at(-1);
  const shown = activities.filter((item) => !isHiccup(item));
  if (last && isHiccup(last)) {
    shown.push(last);
  }
  return shown.length === activities.length ? activities : shown;
};

const THREAD_WORD = /\b(?<article>the|this|a) thread\b/gu;

/** "moved the thread to Done" → "moved the task to Done" (task pages only). */
export const taskWords = (text: string): string =>
  text.replace(THREAD_WORD, "$<article> task");
