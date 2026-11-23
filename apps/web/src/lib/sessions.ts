import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { runErrorSummary } from "@handoff/backend/convex/harnessModels";
import { agentDisplayName } from "@handoff/backend/convex/threadModel";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import type { SessionDriverView } from "#/components/sessions/session-types.ts";
import type { PipTone } from "#/components/thread/thread-parts.tsx";
import { getModelsForHarness } from "#/lib/models.ts";
import type {
  RemoteControlTarget,
  RemoteControlView,
} from "#/lib/remote-control.ts";
import { CLAUDE_CODE_HARNESS_ID } from "#/lib/remote-control.ts";
import { useNow } from "#/lib/signals.ts";
import type { Participant } from "#/lib/thread-types.ts";
import type { SessionView } from "#/lib/threads.ts";
import {
  colorFor,
  formatAgoAt,
  harnessName,
  threadErrorMessage,
  threadParam,
} from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

// Harness sessions (one worker's run) from Convex (api.sessions.*), shaped for
// /sessions, the session sheet and the session workspace. Driving (take
// over, hand back, driver messages, stop) needs `thread:handoff`.

export type SessionState = SessionView["state"];
export type SessionId = Id<"sessions">;
/** Whose account a session runs on (null: it predates the field). */
export type RunAs = SessionView["runAs"];

/** "Runs on Sara's Claude", "Runs on your Claude", "Runs on the workspace key". */
export const runAsText = (
  runAs: NonNullable<RunAs>,
  viewerUserId?: string
): string => {
  if (runAs.kind === "workspace") {
    return "Runs on the workspace key";
  }
  if (runAs.userId === viewerUserId) {
    return "Runs on your Claude";
  }
  const first = runAs.name.split(" ")[0] || runAs.name;
  return `Runs on ${first}'s Claude`;
};

const sessionStateLabel: Record<SessionState, string> = {
  starting: "Starting",
  running: "Running",
  waiting: "Waiting",
  paused: "Paused",
  suspended: "Paused",
  finished: "Finished",
  failed: "Failed",
};

/** Session states on the shared pip / badge tones (thread-parts `PipTone`). */
const sessionPipTone: Record<SessionState, PipTone> = {
  starting: "working",
  running: "working",
  waiting: "attention",
  paused: "idle",
  suspended: "idle",
  finished: "done",
  failed: "error",
};

/** What a session needs to be shown: raw state plus how it ended / who drives. */
export interface SessionDisplayInput {
  driver: { kind: "agent" | "human" };
  endReason?: SessionView["endReason"];
  state: SessionState;
  suspendReason?: SessionView["suspendReason"];
}

/**
 * The label and tone a session shows everywhere. Derived from the raw state:
 * a stopped session reads "Stopped"; an agent-driven session that is waiting
 * has finished its turn and can take follow-ups, so it reads "Idle". Use this
 * for display only; `isLive` / `isEnded` stay on the raw state.
 */
export const sessionDisplay = (
  session: SessionDisplayInput
): { label: string; tone: PipTone } => {
  if (session.state === "finished" && session.endReason === "stopped") {
    return { label: "Stopped", tone: "idle" };
  }
  if (session.state === "waiting" && session.driver.kind === "agent") {
    return { label: "Idle", tone: "idle" };
  }
  if (session.state === "suspended" && session.suspendReason === "parked") {
    return { label: "Parked", tone: "idle" };
  }
  if (session.state === "suspended" && session.suspendReason === "idle") {
    return { label: "Asleep", tone: "idle" };
  }
  return {
    label: sessionStateLabel[session.state],
    tone: sessionPipTone[session.state],
  };
};

/** Waiting for a person (a human drives it), as opposed to idle. */
export const isAwaitingPerson = (session: SessionDisplayInput) =>
  session.state === "waiting" && session.driver.kind === "human";

/** Finished its turn under the agent; can take follow-ups. */
export const isIdle = (session: SessionDisplayInput) =>
  session.state === "waiting" && session.driver.kind === "agent";

export const isLive = (state: SessionState) =>
  state === "starting" ||
  state === "running" ||
  state === "waiting" ||
  state === "paused" ||
  state === "suspended";

/** What "Continue in Claude" needs to know about a session. */
export const remoteTargetOf = (view: {
  harnessId: string;
  remoteControl?: RemoteControlView;
  state: SessionState;
}): RemoteControlTarget => ({
  claude: view.harnessId === CLAUDE_CODE_HARNESS_ID,
  superseded: false,
  running: view.state === "running",
  remoteControl: view.remoteControl,
});

/** Worker power control a session offers: pause a live one, start a suspended or ended one. */
export type SessionControl = "pause" | "start";

export const sessionControl = (
  state: SessionState
): SessionControl | undefined => {
  // A finished or failed worker restarts where it left off (backend: only
  // the latest session of its agent; callers hide it on older runs).
  if (state === "suspended" || state === "finished" || state === "failed") {
    return "start";
  }
  if (state === "running" || state === "waiting" || state === "paused") {
    return "pause";
  }
  return undefined;
};

const suspendedHead = {
  manual: "Paused",
  idle: "Asleep",
  parked: "Parked",
} as const;

/** "Paused · workspace saved" (manual) or "Asleep · workspace saved" (idle), with age. */
export const suspendedNote = (
  suspended: { at?: number; reason?: "manual" | "idle" | "parked" },
  now: number
) => {
  const head = suspendedHead[suspended.reason ?? "manual"];
  const ago =
    suspended.at === undefined ? "" : ` · ${formatAgoAt(suspended.at, now)}`;
  return `${head} · workspace saved${ago}`;
};

export const isEnded = (state: SessionState) =>
  state === "finished" || state === "failed";

/** A paused session: when, why, and when its saved workspace expires. */
export interface SuspendedInfo {
  at?: number;
  reason?: "manual" | "idle" | "parked";
  snapshotExpiresAt?: number;
}

/** One session as the session views render it. */
export interface SessionSummary {
  /** Agent display name ("Fixer"). */
  agent: string;
  /** The agent's key in its thread (`?session=` on the thread page). */
  agentKey: string;
  branch?: string;
  cost: number;
  driver: SessionDriverView;
  endReason?: SessionView["endReason"];
  error?: string;
  harness: string;
  harnessId: string;
  id: SessionId;
  /** "4m", "now". */
  lastActive: string;
  /** The agent's current activity line, else the task. */
  lastActivity: string;
  model: string;
  pr?: { number: number; url: string };
  /** "Continue in Claude" state; absent when it was never started. */
  remoteControl?: RemoteControlView;
  role: string;
  roleId: string;
  /** Whose account it runs on. */
  runAs: RunAs;
  state: SessionState;
  suspended?: SuspendedInfo;
  task: string;
  thread: { id: string; key: string; title: string };
  /** When the conversation history is deleted; absent when not tracked. */
  transcriptExpiresAt?: number;
  updatedAt: number;
}

type Members = FunctionReturnType<typeof api.workspaces.members>;

const ONE_LINE = /\s+/gu;

const toDriver = (
  driver: SessionView["driver"],
  members: Members | null | undefined
): SessionDriverView => {
  if (driver.kind !== "human") {
    return { kind: "agent" };
  }
  const member = members?.members.find((item) => item.userId === driver.userId);
  return {
    kind: "human",
    name: member?.name ?? "A teammate",
    image: member?.image ?? null,
    self: member?.isViewer ?? false,
  };
};

export const toSessionSummary = (
  view: SessionView,
  members: Members | null | undefined,
  now: number
): SessionSummary => ({
  id: view._id,
  roleId: view.roleId,
  runAs: view.runAs,
  agent: agentDisplayName(view.agent?.name ?? view.agentKey, view.agentKey),
  agentKey: view.agentKey,
  role: view.agent?.roleLabel ?? "Worker",
  harness: harnessName(view.harnessId),
  harnessId: view.harnessId,
  model:
    getModelsForHarness(view.harnessId).find(
      (model) => model.id === view.modelId
    )?.name ?? view.modelId,
  cost: view.costUsd,
  branch: view.branch,
  pr:
    view.prUrl && view.prNumber !== undefined
      ? { number: view.prNumber, url: view.prUrl }
      : undefined,
  state: view.state,
  remoteControl: view.remoteControl,
  suspended:
    view.state === "suspended"
      ? {
          at: view.suspendedAt,
          reason: view.suspendReason,
          snapshotExpiresAt: view.snapshotExpiresAt,
        }
      : undefined,
  transcriptExpiresAt: view.transcriptExpiresAt,
  driver: toDriver(view.driver, members),
  endReason: view.endReason,
  error: view.error
    ? runErrorSummary({ ...view, error: view.error })
    : undefined,
  task: view.task,
  lastActive: formatAgoAt(view.updatedAt, now),
  lastActivity: (
    (view.agent?.current ? view.agent.activity : undefined) ?? view.task
  ).replace(ONE_LINE, " "),
  thread: {
    id: threadParam(view.thread.key),
    key: view.thread.key,
    title: view.thread.title,
  },
  updatedAt: view.updatedAt,
});

const EMPTY: SessionView[] = [];

/** Sessions of the workspace, most recently updated first (live). */
export const useWorkspaceSessions = () => {
  const now = useNow();
  const { data, isError } = useQuery(
    convexQuery(api.sessions.listForWorkspace, {})
  );
  const { data: members } = useQuery(membersQuery);
  const sessions = useMemo(
    () => (data ?? EMPTY).map((view) => toSessionSummary(view, members, now)),
    [data, members, now]
  );
  return { sessions, isPending: data === undefined && !isError, isError };
};

/** Sessions of one thread (the workspace's session switcher). */
export const useThreadSessionList = (threadId: Id<"threads"> | undefined) => {
  const now = useNow();
  const { data } = useQuery(
    convexQuery(api.sessions.listForThread, threadId ? { threadId } : "skip")
  );
  const { data: members } = useQuery(membersQuery);
  return useMemo(
    () => (data ?? EMPTY).map((view) => toSessionSummary(view, members, now)),
    [data, members, now]
  );
};

/** Normalizes a route param into a session id (Convex ids are opaque strings). */
export const asSessionId = (value: string) => value as SessionId;

/** One session with its live transcript: `undefined` while loading, null if missing. */
export const useSessionDetail = (sessionId: string | undefined) => {
  const now = useNow();
  const { data, isError } = useQuery(
    convexQuery(
      api.sessions.get,
      sessionId ? { sessionId: asSessionId(sessionId) } : "skip"
    )
  );
  const { data: members } = useQuery(membersQuery);
  const summary = useMemo(
    () => (data ? toSessionSummary(data.session, members, now) : undefined),
    [data, members, now]
  );
  return {
    /** `undefined` while loading, `null` when there's no such session. */
    session: data === undefined && !isError ? undefined : (summary ?? null),
    threadId: data?.session.thread._id,
    items: data?.items,
    isPending: sessionId !== undefined && data === undefined && !isError,
  };
};

const firstName = (name: string) => name.split(" ")[0] ?? name;

/** Take over / hand back / stop / drive, by session id, with toasts. */
export const useSessionActions = (
  nameOf: (id: string) => string | undefined
) => {
  const takeOverMutation = useMutation(api.sessions.takeOver);
  const handBackMutation = useMutation(api.sessions.handBack);
  const stopMutation = useMutation(api.sessions.stop);
  const suspendMutation = useMutation(api.sessions.suspend);
  const resumeMutation = useMutation(api.sessions.resume);
  const sendMutation = useMutation(api.sessions.sendAsDriver);
  const { data: members } = useQuery(membersQuery);
  const viewerName = firstName(
    members?.members.find((member) => member.isViewer)?.name ?? "You"
  );

  const run = useCallback(
    async (
      action: () => Promise<null>,
      success: string,
      fallback: string
    ): Promise<boolean> => {
      try {
        await action();
        if (success) {
          toast(success);
        }
        return true;
      } catch (error) {
        toast.error(threadErrorMessage(error, fallback));
        return false;
      }
    },
    []
  );

  return useMemo(() => {
    const agentOf = (id: string) => nameOf(id) ?? "The agent";
    return {
      takeOver: (id: string) =>
        run(
          () => takeOverMutation({ sessionId: asSessionId(id) }),
          `${viewerName} is driving. ${agentOf(id)} is paused until you hand back.`,
          "Couldn't take over the session."
        ),
      handBack: (id: string) =>
        run(
          () => handBackMutation({ sessionId: asSessionId(id) }),
          `Handed back. ${agentOf(id)} picks up from here.`,
          "Couldn't hand the session back."
        ),
      stop: (id: string) =>
        run(
          () => stopMutation({ sessionId: asSessionId(id) }),
          `Stopped ${agentOf(id)}'s session. Its sandbox is shutting down.`,
          "Couldn't stop the session."
        ),
      suspend: (id: string) =>
        run(
          () => suspendMutation({ sessionId: asSessionId(id) }),
          `Pausing ${agentOf(id)}. Its workspace is being saved.`,
          "Couldn't pause the session."
        ),
      resume: (id: string) =>
        run(
          () => resumeMutation({ sessionId: asSessionId(id) }),
          `Starting ${agentOf(id)}'s workspace.`,
          "Couldn't start the session."
        ),
      send: (id: string, text: string) =>
        run(
          () => sendMutation({ sessionId: asSessionId(id), text }),
          "",
          "Couldn't send that to the session."
        ),
    };
  }, [
    handBackMutation,
    nameOf,
    resumeMutation,
    run,
    sendMutation,
    stopMutation,
    suspendMutation,
    takeOverMutation,
    viewerName,
  ]);
};

const USER_PREFIX = "user:";

/**
 * Authors of a session's transcript outside a thread page: its agent (by
 * key) and the workspace's members (`user:<id>`).
 */
export const useSessionAuthors = (session: SessionSummary | undefined) => {
  const { data: members } = useQuery(membersQuery);
  return useMemo(() => {
    const authors = new Map<string, Participant>();
    for (const member of members?.members ?? []) {
      const id = `${USER_PREFIX}${member.userId}`;
      authors.set(id, {
        kind: "human",
        id,
        name: member.name,
        handle: "",
        image: member.image,
        color: colorFor(member.userId),
      });
    }
    if (session) {
      authors.set(session.agentKey, {
        kind: "worker",
        id: session.agentKey,
        handle: session.agentKey,
        name: session.agent,
        harness: session.harness,
        isLead: false,
        role: session.role,
        roleId: session.roleId,
        model: session.model,
        cost: session.cost,
        lastActive: session.lastActive,
        orchestratorId: session.agentKey,
        status: "working",
      });
    }
    return authors;
  }, [members, session]);
};
