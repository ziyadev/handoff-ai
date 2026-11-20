import { useCallback, useSyncExternalStore } from "react";
import type { ShellActivity } from "#/components/workspace/terminal/agent-replay.ts";
import { AgentReplayTransport } from "#/components/workspace/terminal/agent-replay.ts";
import type { PromptInfo } from "#/components/workspace/terminal/ansi.ts";
import { CLEAR_SCREEN, color } from "#/components/workspace/terminal/ansi.ts";
import { MockTransport } from "#/components/workspace/terminal/mock-shell.ts";
import type { TerminalTransport } from "#/components/workspace/terminal/transport.ts";
import { TypistTransport } from "#/components/workspace/terminal/typist-transport.ts";
import type { EntityColor } from "#/lib/mock-data.ts";
import type { WorkspaceData } from "#/lib/mock-workspace.ts";

// MOCK: the session's shells live here, outside React, so they keep running
// and keep their scrollback while the Terminal tab is unmounted (switching
// tabs, switching sessions and coming back). Each shell is a transport plus
// an output buffer an xterm view replays when it mounts. With a real sandbox
// the PTYs and their scrollback live server-side and this shrinks to the list
// of open shells.

/**
 * - `agent`: the agent's shell, always present, read-only for humans.
 * - `viewer`: the signed-in viewer's own shell, interactive while they drive.
 * - `teammate`: another human's shell while they drive, read-only for us.
 */
export type ShellKind = "agent" | "viewer" | "teammate";

export interface ShellEntry {
  activity: ShellActivity;
  id: string;
  kind: ShellKind;
  /** 1, 2, 3… among the viewer's shells ("Dana's shell 2"). */
  ordinal: number;
  ownerColor?: EntityColor;
  /** Teammate shells: who is driving. */
  ownerName?: string;
}

export interface SessionTerminals {
  activeId: string;
  shells: ShellEntry[];
}

interface ShellRuntime {
  buffer: string;
  listeners: Set<(data: string) => void>;
  transport: TerminalTransport;
}

/** Keep roughly the last 256k characters of output per shell. */
const MAX_BUFFER = 256_000;
const CLEAR_MARKER = "\u001B[3J";
export const MAX_VIEWER_SHELLS = 4;

const sessions = new Map<string, SessionTerminals>();
const runtimes = new Map<string, ShellRuntime>();
const listeners = new Set<() => void>();
let sequence = 0;

const notify = () => {
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const patchSession = (
  sessionId: string,
  patch: (state: SessionTerminals) => SessionTerminals
) => {
  const state = sessions.get(sessionId);
  if (state) {
    sessions.set(sessionId, patch(state));
    notify();
  }
};

const appendOutput = (runtime: ShellRuntime, data: string) => {
  const cleared = data.lastIndexOf(CLEAR_MARKER);
  const next =
    cleared >= 0
      ? data.slice(cleared + CLEAR_MARKER.length)
      : `${runtime.buffer}${data}`;
  if (next.length > MAX_BUFFER) {
    const cut = next.indexOf("\n", next.length - MAX_BUFFER);
    runtime.buffer = next.slice(cut >= 0 ? cut + 1 : next.length - MAX_BUFFER);
  } else {
    runtime.buffer = next;
  }
  for (const listener of runtime.listeners) {
    listener(data);
  }
};

const setActivity = (
  sessionId: string,
  shellId: string,
  activity: ShellActivity
) =>
  patchSession(sessionId, (state) => ({
    ...state,
    shells: state.shells.map((shell) =>
      shell.id === shellId ? { ...shell, activity } : shell
    ),
  }));

const register = (
  sessionId: string,
  entry: Omit<ShellEntry, "id" | "activity">,
  transport: TerminalTransport & {
    activity?: ShellActivity;
    onActivity?: (listener: (activity: ShellActivity) => void) => () => void;
  }
): ShellEntry => {
  sequence += 1;
  const id = `${sessionId}:${entry.kind}:${sequence}`;
  const runtime: ShellRuntime = { buffer: "", listeners: new Set(), transport };
  runtimes.set(id, runtime);
  transport.onData((data) => appendOutput(runtime, data));
  transport.onActivity?.((activity) => setActivity(sessionId, id, activity));
  return { ...entry, id, activity: transport.activity ?? "idle" };
};

const promptFor = (data: WorkspaceData): PromptInfo => ({
  user: data.terminal.user,
  host: data.terminal.host,
  cwd: data.terminal.cwd,
  branch: data.branch,
});

/** The agent shell's transport, for pausing it while a human drives. */
const agentTransport = (state: SessionTerminals | undefined) => {
  const agent = state?.shells.find((shell) => shell.kind === "agent");
  const transport = agent && runtimes.get(agent.id)?.transport;
  return transport instanceof AgentReplayTransport ? transport : undefined;
};

/**
 * The session's shells, created on first use with the agent's shell. `live`
 * streams the agent's script; otherwise it is printed at once (it already ran).
 */
const ensureSession = (
  sessionId: string,
  data: WorkspaceData,
  live: boolean
): SessionTerminals => {
  const existing = sessions.get(sessionId);
  if (existing) {
    return existing;
  }
  const agent = register(
    sessionId,
    { kind: "agent", ordinal: 1 },
    new AgentReplayTransport({
      live,
      prompt: promptFor(data),
      steps: data.terminal.steps,
    })
  );
  const state = { activeId: agent.id, shells: [agent] };
  sessions.set(sessionId, state);
  return state;
};

const EMPTY: SessionTerminals = { activeId: "", shells: [] };

/** Subscribes to a session's shells (client only; the server renders none). */
export const useSessionTerminals = (
  sessionId: string,
  data: WorkspaceData,
  live: boolean
): SessionTerminals => {
  const getSnapshot = useCallback(
    () => ensureSession(sessionId, data, live),
    [data, live, sessionId]
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
};

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export const setActiveShell = (sessionId: string, shellId: string) =>
  patchSession(sessionId, (state) =>
    state.activeId === shellId ? state : { ...state, activeId: shellId }
  );

/** Opens one more shell for the viewer (only while they drive). */
export const openViewerShell = (sessionId: string, data: WorkspaceData) => {
  const state = sessions.get(sessionId);
  const own = state?.shells.filter((shell) => shell.kind === "viewer") ?? [];
  if (!state || own.length >= MAX_VIEWER_SHELLS) {
    return;
  }
  const ordinal = Math.max(0, ...own.map((shell) => shell.ordinal)) + 1;
  const { host } = data.terminal;
  const banner = [
    color.dim(`# Your shell in ${host}, next to the agent's.`),
    color.dim("# Type help to see what works here."),
    "",
  ];
  const entry = register(
    sessionId,
    { kind: "viewer", ordinal },
    new MockTransport({ banner, data, prompt: promptFor(data) })
  );
  patchSession(sessionId, (current) => ({
    activeId: entry.id,
    shells: [...current.shells, entry],
  }));
};

const disposeShell = (shellId: string) => {
  const runtime = runtimes.get(shellId);
  runtime?.transport.dispose();
  runtime?.listeners.clear();
  runtimes.delete(shellId);
};

export const closeShell = (sessionId: string, shellId: string) => {
  const state = sessions.get(sessionId);
  const shell = state?.shells.find((candidate) => candidate.id === shellId);
  if (!(state && shell) || shell.kind === "agent") {
    return;
  }
  disposeShell(shellId);
  const index = state.shells.indexOf(shell);
  const shells = state.shells.filter((candidate) => candidate.id !== shellId);
  const neighbour = shells[Math.max(0, index - 1)] ?? shells[0];
  patchSession(sessionId, () => ({
    shells,
    activeId:
      state.activeId === shellId ? (neighbour?.id ?? "") : state.activeId,
  }));
};

/**
 * Keeps the teammate shell in step with the driver: shown while another human
 * drives, removed when they hand back (their PTY isn't ours to keep).
 */
export const syncTeammateShell = (
  sessionId: string,
  data: WorkspaceData,
  teammate: { color: EntityColor; name: string } | undefined
) => {
  const state = sessions.get(sessionId);
  if (!state) {
    return;
  }
  const current = state.shells.find((shell) => shell.kind === "teammate");
  if (current && current.ownerName === teammate?.name) {
    return;
  }
  if (current) {
    closeShell(sessionId, current.id);
  }
  if (!teammate) {
    return;
  }
  const entry = register(
    sessionId,
    {
      kind: "teammate",
      ordinal: 1,
      ownerColor: teammate.color,
      ownerName: teammate.name,
    },
    new TypistTransport({ data, prompt: promptFor(data) })
  );
  patchSession(sessionId, (latest) => ({
    activeId: entry.id,
    shells: [...latest.shells, entry],
  }));
};

/** Pauses the agent's replay while it isn't the one driving. */
export const setAgentPaused = (sessionId: string, paused: boolean) =>
  agentTransport(sessions.get(sessionId))?.setPaused(paused);

/** Clears what this viewer sees (scrollback included) of one shell. */
export const clearShell = (shellId: string, interactive: boolean) => {
  const runtime = runtimes.get(shellId);
  if (!runtime) {
    return;
  }
  appendOutput(runtime, CLEAR_SCREEN);
  if (interactive) {
    // Ctrl+L: the shell redraws its prompt and the line being edited.
    runtime.transport.write("\u000C");
  }
};

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

/** Output so far, for a view that just mounted. */
export const shellBuffer = (shellId: string): string =>
  runtimes.get(shellId)?.buffer ?? "";

/** Live output after `shellBuffer`; returns an unsubscribe. */
export const subscribeShell = (
  shellId: string,
  listener: (data: string) => void
) => {
  const runtime = runtimes.get(shellId);
  runtime?.listeners.add(listener);
  return () => {
    runtime?.listeners.delete(listener);
  };
};

export const shellTransport = (shellId: string) =>
  runtimes.get(shellId)?.transport;
