import { DAY_MS } from "@handoff/backend/convex/retention";

// How long stored things live, as the quiet notes the UI shows. The backend
// sets the deadlines (packages/backend/convex/retention.ts); this only turns
// a deadline into a count of days and a tone.

/** Under this many days left a note turns into a warning. */
export const WARN_DAYS = 7;
/** Conversation history is only mentioned when this close to expiring. */
export const HISTORY_NOTICE_DAYS = 30;

/** Whole days left, rounded up so "1 day" shows until the deadline; 0 once past. */
export const daysLeft = (expiresAt: number, now: number): number =>
  Math.max(0, Math.ceil((expiresAt - now) / DAY_MS));

export const isWarning = (days: number): boolean => days < WARN_DAYS;

const dayCount = (days: number): string =>
  days === 1 ? "1 day" : `${days} days`;

/** A note's words and whether it should read as a warning. */
export interface RetentionNote {
  text: string;
  warn: boolean;
}

/** "Workspace kept 23 more days" for a paused session's saved workspace. */
export const workspaceNote = (
  expiresAt: number,
  now: number
): RetentionNote => {
  const days = daysLeft(expiresAt, now);
  if (days === 0) {
    return {
      text: "Workspace expired · resumes from the pushed branch",
      warn: true,
    };
  }
  return {
    text: `Workspace kept ${days === 1 ? "1 more day" : `${days} more days`}`,
    warn: isWarning(days),
  };
};

/** Conversation history note; null while there is plenty of time left. */
export const historyNote = (
  expiresAt: number,
  now: number
): RetentionNote | null => {
  const days = daysLeft(expiresAt, now);
  if (days === 0) {
    return {
      text: "Conversation history expired · resumes with a summary of the thread",
      warn: true,
    };
  }
  if (days > HISTORY_NOTICE_DAYS) {
    return null;
  }
  return {
    text: `Conversation history expires in ${dayCount(days)}`,
    warn: isWarning(days),
  };
};

/** "Deleted in 12 days" for a closed signal. */
export const deletionNote = (deletesAt: number, now: number): RetentionNote => {
  const days = daysLeft(deletesAt, now);
  return {
    text: days === 0 ? "Deleted soon" : `Deleted in ${dayCount(days)}`,
    warn: isWarning(days),
  };
};
