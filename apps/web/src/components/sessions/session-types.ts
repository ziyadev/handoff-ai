import type { PipTone } from "#/components/thread/thread-parts.tsx";
import type { RemoteControlTarget } from "#/lib/remote-control.ts";
import type { RunAs, SessionControl, SuspendedInfo } from "#/lib/sessions.ts";
import type {
  Participant,
  ParticipantColor,
  SessionItem,
} from "#/lib/thread-types.ts";

// The shape every session view renders (sheet, workspace conversation). Each
// page adapts its own data into `SessionSheetData`, so the views never know
// which mock it came from.

export type SessionDriverView =
  | { kind: "agent" }
  | {
      color?: ParticipantColor;
      image?: string | null;
      kind: "human";
      name: string;
      /** The signed-in viewer is driving. */
      self: boolean;
    };

export interface SessionSheetData {
  agent: string;
  /** Authors of transcript messages (people and agents), by participant id. */
  authors?: ReadonlyMap<string, Participant>;
  /** The session's work branch, once it exists. */
  branch?: string;
  /** The agent's session can be taken over (a worker that is still alive). */
  canDrive: boolean;
  /** Pause (live) or Start (suspended); absent when the session ended or has no runner yet. */
  control?: SessionControl;
  cost: number;
  driver: SessionDriverView;
  ended: boolean;
  /** Why the session failed, one short sentence. */
  error?: string;
  /** The CLI's raw output when it differs from `error`. */
  errorDetail?: string;
  /** The agent's @handle (`fixer-2`), shown next to its name. */
  handle?: string;
  /** Harness display name; absent for the orchestrator. */
  harness?: string;
  /** The id the page's actions take (an agent id on the thread page). */
  id: string;
  /** Show an in-progress marker on a trailing tool call. */
  live: boolean;
  model: string;
  /** The pull request opened from the session's branch. */
  pr?: { number: number; url: string };
  /** "Continue in Claude" (Remote Control) state; absent for the orchestrator. */
  remote?: RemoteControlTarget;
  repo?: string;
  role: string;
  /** Whose account the run uses (null/absent: unknown). */
  runAs?: RunAs;
  /** The worker's runs on this thread, oldest first (shown when there are several). */
  runs?: SessionRunOption[];
  sandbox?: {
    region?: string;
    size?: string;
    uptime?: string;
    vm: string;
  };
  /** Session id for `/sessions/$sessionId`; absent when there's no workspace (orchestrator). */
  sessionId?: string;
  state: { label: string; tone: PipTone };
  /** Set while the session is suspended (workspace saved). */
  suspended?: SuspendedInfo;
  /** What the worker was asked to do. */
  task?: string;
  /** Present when the sheet is opened outside its thread. */
  thread?: { id: string; key: string; title: string };
  transcript: SessionItem[];
  /** When the conversation history is deleted; absent when not tracked. */
  transcriptExpiresAt?: number;
}

/** One run of a worker, for the sheet's run switcher. */
export interface SessionRunOption {
  /** "Cursor · Harness default". */
  detail: string;
  /** Session id. */
  id: string;
  /** "Run 2". */
  label: string;
  selected: boolean;
  state: { label: string; tone: PipTone };
}

export interface SessionSheetActions {
  onHandBack: (id: string) => void;
  onResume: (id: string) => Promise<boolean>;
  onSend: (id: string, text: string) => Promise<boolean>;
  onStop: (id: string) => void;
  onSuspend: (id: string) => Promise<boolean>;
  onTakeOver: (id: string) => void;
}
