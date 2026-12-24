import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { SessionView } from "#/lib/threads.ts";

// "Continue in Claude" (Claude Code Remote Control): which sessions offer it
// and how a session's `remoteControl` state reads. The calls live in
// components/sessions/remote-control.tsx.

export type RemoteControlView = NonNullable<SessionView["remoteControl"]>;
export type RemoteControlStatus = RemoteControlView["status"];

/** What a view needs to know about a session to offer Remote Control. */
export interface RemoteControlTarget {
  /** A Claude Code worker (the only harness that supports it). */
  claude: boolean;
  remoteControl?: RemoteControlView;
  /** A turn is running right now. */
  running: boolean;
  /** A newer session of the same agent exists; only the latest can continue. */
  superseded: boolean;
}

export const CLAUDE_CODE_HARNESS_ID = "claude-code";

/** Remote Control holds the session (the driver box and pause are refused). */
export const isRemoteLive = (
  remote: Pick<RemoteControlView, "status"> | undefined
): boolean =>
  remote?.status === "starting" ||
  remote?.status === "active" ||
  remote?.status === "ending";

export const canOfferRemoteControl = (target: RemoteControlTarget): boolean =>
  // The desktop app runs on the Claude login on this computer, which never
  // goes into a sandbox, so there is no Remote Control there.
  !IS_DESKTOP && target.claude && !target.superseded;

export const BUSY_REASON =
  "Wait for the current turn to finish, then continue in Claude.";

export const REMOTE_LOCK_REASON =
  "This session is open in Claude. End the remote session to use this.";

const endReasonText: Record<
  NonNullable<RemoteControlView["endReason"]>,
  string
> = {
  exited: "Claude Code was closed",
  stopped: "The remote session was ended",
  timeout: "The remote session reached its time limit",
  error: "The remote session failed",
  "session-ended": "The remote session ended with the worker's session",
};

export const endReasonLabel = (
  reason: RemoteControlView["endReason"]
): string => (reason ? endReasonText[reason] : "The remote session ended");

/** Error code of a thrown Convex error (`REMOTE_CONTROL_LOGIN_REQUIRED`, ...). */
export const convexErrorCode = (error: unknown): string | undefined => {
  const data = (error as { data?: unknown } | null)?.data;
  if (data && typeof data === "object" && "code" in data) {
    const { code } = data as { code?: unknown };
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
};
