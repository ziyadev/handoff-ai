// How long stored things are kept, in one place for the cleanup code, the
// runtime's R2 lifecycle rules (packages/runtime/alchemy.run.ts, checked by
// a runtime test) and the web app's "expires in N days" hints. Pure module
// (no server imports): the web app imports it.

export const DAY_MS = 24 * 60 * 60 * 1000;

/** A suspended session's saved workspace (R2, from the suspend). */
export const SESSION_SNAPSHOT_DAYS = 30;
/** A worker's CLI conversation (R2, rewritten after every turn). */
export const SESSION_TRANSCRIPT_DAYS = 180;
/** Raw signal deliveries (`signalEvents`), from receipt. */
export const SIGNAL_EVENT_DAYS = 7;
/** Resolved / ignored signals, from when they were last seen. */
export const CLOSED_SIGNAL_DAYS = 90;
/** Audit log rows, from when they were written. */
export const AUDIT_LOG_DAYS = 90;
/** Routine run history rows, from when they fired. */
export const ROUTINE_RUN_RETENTION_DAYS = 90;

/**
 * When a suspended session's workspace snapshot expires: from when the
 * runtime wrote it; none while not suspended or when it saved none.
 */
export const sessionSnapshotExpiresAt = (session: {
  snapshotSavedAt?: number;
  state: string;
}): number | undefined =>
  session.state === "suspended" && session.snapshotSavedAt !== undefined
    ? session.snapshotSavedAt + SESSION_SNAPSHOT_DAYS * DAY_MS
    : undefined;

/** When a session's saved CLI conversation expires, if one was saved. */
export const sessionTranscriptExpiresAt = (session: {
  transcriptSavedAt?: number;
}): number | undefined =>
  session.transcriptSavedAt === undefined
    ? undefined
    : session.transcriptSavedAt + SESSION_TRANSCRIPT_DAYS * DAY_MS;

/** When a resolved / ignored signal is deleted (open ones never are). */
export const closedSignalDeletesAt = (signal: {
  lastSeenAt: number;
  status: string;
}): number | undefined =>
  signal.status === "resolved" || signal.status === "ignored"
    ? signal.lastSeenAt + CLOSED_SIGNAL_DAYS * DAY_MS
    : undefined;
