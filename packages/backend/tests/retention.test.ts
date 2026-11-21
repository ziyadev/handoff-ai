import { describe, expect, test } from "bun:test";
import { AUDIT_RETENTION_MS } from "../convex/auditModel";
import {
  AUDIT_LOG_DAYS,
  CLOSED_SIGNAL_DAYS,
  closedSignalDeletesAt,
  DAY_MS,
  SESSION_SNAPSHOT_DAYS,
  SESSION_TRANSCRIPT_DAYS,
  SIGNAL_EVENT_DAYS,
  sessionSnapshotExpiresAt,
  sessionTranscriptExpiresAt,
} from "../convex/retention";
import { parseRunEvent } from "../convex/runProtocol";
import { CLOSED_SIGNAL_TTL_MS, EVENT_TTL_MS } from "../convex/signalModel";

const AT = 1_700_000_000_000;

describe("retention", () => {
  test("cleanup windows come from retention.ts", () => {
    expect(AUDIT_RETENTION_MS).toBe(AUDIT_LOG_DAYS * DAY_MS);
    expect(EVENT_TTL_MS).toBe(SIGNAL_EVENT_DAYS * DAY_MS);
    expect(CLOSED_SIGNAL_TTL_MS).toBe(CLOSED_SIGNAL_DAYS * DAY_MS);
  });

  test("a snapshot expires only while the session is suspended", () => {
    expect(
      sessionSnapshotExpiresAt({ state: "suspended", snapshotSavedAt: AT })
    ).toBe(AT + SESSION_SNAPSHOT_DAYS * DAY_MS);
    expect(
      sessionSnapshotExpiresAt({ state: "running", snapshotSavedAt: AT })
    ).toBeUndefined();
    expect(sessionSnapshotExpiresAt({ state: "suspended" })).toBeUndefined();
  });

  test("a transcript expires from its last save", () => {
    expect(sessionTranscriptExpiresAt({ transcriptSavedAt: AT })).toBe(
      AT + SESSION_TRANSCRIPT_DAYS * DAY_MS
    );
    expect(sessionTranscriptExpiresAt({})).toBeUndefined();
  });

  test("only closed signals are deleted", () => {
    expect(closedSignalDeletesAt({ status: "resolved", lastSeenAt: AT })).toBe(
      AT + CLOSED_SIGNAL_DAYS * DAY_MS
    );
    expect(closedSignalDeletesAt({ status: "ignored", lastSeenAt: AT })).toBe(
      AT + CLOSED_SIGNAL_DAYS * DAY_MS
    );
    expect(
      closedSignalDeletesAt({ status: "open", lastSeenAt: AT })
    ).toBeUndefined();
  });

  test("a suspended callback carries when its snapshot was written", () => {
    const base = {
      kind: "run",
      organizationId: "org_1",
      userId: "user_1",
      sessionId: "sess_1",
      event: "suspended",
      reason: "idle",
    };
    expect(
      parseRunEvent({ ...base, snapshotSavedAt: AT })?.snapshotSavedAt
    ).toBe(AT);
    expect(parseRunEvent(base)?.snapshotSavedAt).toBeUndefined();
    expect(
      parseRunEvent({ ...base, snapshotSavedAt: "soon" })?.snapshotSavedAt
    ).toBeUndefined();
    expect(
      parseRunEvent({ ...base, event: "resumed", snapshotSavedAt: AT })
        ?.snapshotSavedAt
    ).toBeUndefined();
  });
});
