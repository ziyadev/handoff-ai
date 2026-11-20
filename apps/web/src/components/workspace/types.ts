import type { WorkspaceData } from "#/lib/mock-workspace.ts";
import type { LiveSession, SessionRuntime } from "#/lib/session-store.ts";

// The contract between the Session Workspace shell (session-workspace.tsx)
// and its tabs. Each tab is its own file and receives `WorkspaceTabProps`;
// tabs read/write review state through lib/session-store.ts
// (addComment, updateComment, deleteComment, setFileViewed, submitReview,
// pendingComments, useSessionRuntime) and put their tab-row tools in
// <WorkspaceToolbar> (workspace-toolbar.tsx).

/** Tabs of the main column, in order (⌘1–4). */
export const WORKSPACE_TABS = [
  "changes",
  "files",
  "terminal",
  "preview",
] as const;
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

/** Below 640px the conversation becomes a first "Chat" tab. */
export type WorkspaceView = WorkspaceTab | "chat";

/** A 1-based line or inclusive range, from the `?line=12` / `?line=12-18` param. */
export interface LineRange {
  end: number;
  start: number;
}

const LINE_PARAM = /^(?<start>\d+)(?:-(?<end>\d+))?$/u;

/** Parses `?line=` ("12" or "12-18"); undefined when missing or malformed. */
export const parseLineRange = (
  value: string | undefined
): LineRange | undefined => {
  const match = value ? LINE_PARAM.exec(value) : null;
  if (!match?.groups?.start) {
    return;
  }
  const start = Number(match.groups.start);
  const end = match.groups.end ? Number(match.groups.end) : start;
  return start > 0
    ? { start: Math.min(start, end), end: Math.max(start, end) }
    : undefined;
};

/** Formats a range back to the `?line=` param. */
export const formatLineRange = (range: LineRange | undefined) => {
  if (!range) {
    return;
  }
  return range.start === range.end
    ? String(range.start)
    : `${range.start}-${range.end}`;
};

export interface WorkspaceTabProps {
  /**
   * The main column is narrow (< 900px or mobile): Changes forces unified,
   * Files shows tree and viewer one at a time.
   */
  compact: boolean;
  /** The session's sandbox: diff, repo tree, file contents, terminal script, preview. */
  data: WorkspaceData;
  /** The signed-in viewer is driving this session (owns the shell, comments queue for hand-back). */
  driving: boolean;
  /** `?file=`: repo-relative path selected in this tab. */
  file: string | undefined;
  /** `?line=`: line or range in `file`. */
  line: LineRange | undefined;
  /** Prefills the drive composer and focuses it (takes over first when not driving). */
  onAskAgent: (text: string) => void;
  /** Switches tab (pushes history), optionally opening a file there ("Open in Changes"). */
  onOpenTab: (
    tab: WorkspaceTab,
    target?: { file?: string; line?: LineRange }
  ) => void;
  /** Selects a file (and line) in the current tab; replaces history. `undefined` clears both. */
  onSelectFile: (path: string | undefined, line?: LineRange) => void;
  /** Takes over the session as the viewer (Terminal's "Take over to open a shell"). */
  onTakeOver: () => void;
  /** Live store state: comments (seeded + viewer drafts), viewed files, queued review. */
  runtime: SessionRuntime;
  /** The session with live driver/state/transcript merged in. */
  session: LiveSession;
}

export type ChangesTabProps = WorkspaceTabProps;
export type FilesTabProps = WorkspaceTabProps;
export type TerminalTabProps = WorkspaceTabProps;
export type PreviewTabProps = WorkspaceTabProps;

/** The route's validated search params (`/sessions/$sessionId`). */
export interface WorkspaceSearch {
  file?: string;
  line?: string;
  tab?: WorkspaceView;
}
