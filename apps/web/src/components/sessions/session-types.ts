import type { PipTone } from "#/components/thread/thread-parts.tsx";
import type { EntityColor } from "#/lib/mock-data.ts";
import type { SessionItem } from "#/lib/mock-thread.ts";

// The shape every session view renders (sheet, workspace conversation). Each
// page adapts its own data into `SessionSheetData`, so the views never know
// which mock it came from.

export type SessionDriverView =
  | { kind: "agent" }
  | {
      color?: EntityColor;
      image?: string | null;
      kind: "human";
      name: string;
      /** The signed-in viewer is driving. */
      self: boolean;
    };

export interface SessionSheetData {
  agent: string;
  /** The agent's session can be taken over (a worker that is still alive). */
  canDrive: boolean;
  cost: number;
  driver: SessionDriverView;
  ended: boolean;
  /** Harness display name; absent for the orchestrator. */
  harness?: string;
  /** The id the page's actions take (an agent id on the thread page). */
  id: string;
  /** Show an in-progress marker on a trailing tool call. */
  live: boolean;
  model: string;
  repo?: string;
  role: string;
  sandbox?: {
    region?: string;
    size?: string;
    uptime?: string;
    vm: string;
  };
  /** Session id for `/sessions/$sessionId`; absent when there's no workspace (orchestrator). */
  sessionId?: string;
  state: { label: string; tone: PipTone };
  /** Present when the sheet is opened outside its thread. */
  thread?: { id: string; key: string; title: string };
  transcript: SessionItem[];
}

export interface SessionSheetActions {
  onHandBack: (id: string) => void;
  onSend: (id: string, text: string) => void;
  onStop: (id: string) => void;
  onTakeOver: (id: string) => void;
}
