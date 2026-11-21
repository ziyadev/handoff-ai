// MOCK: every worker agent session across threads. Each session is a real
// coding-agent run (Claude Code / Codex) inside its own sandbox VM. Sessions
// are derived from the thread fixtures in lib/mock-thread-details/: one per
// worker, plus the fixture's per-session overrides. Nothing here talks to
// Convex; the Sessions page keeps changes in local state.

import type { EntityColor, HarnessName } from "#/lib/mock-data.ts";
import { threadFixtures } from "#/lib/mock-thread-details/index.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import type {
  AgentParticipant,
  AgentState,
  Participant,
  SessionItem,
} from "#/lib/thread-types.ts";

export type SessionState =
  | "running"
  | "waiting"
  | "paused"
  | "sleeping"
  | "finished"
  | "failed";

export type SessionDriver =
  | { kind: "agent" }
  | { color: EntityColor; kind: "human"; name: string; userId: string };

export interface SessionSandbox {
  region: string;
  /** e.g. "4 vCPU · 8 GB". */
  size: string;
  /** Uptime while alive, total runtime once stopped. */
  uptime: string;
  vm: string;
}

export interface MockSession {
  agent: string;
  /** Running cost of the session, in USD. */
  cost: number;
  driver: SessionDriver;
  harness: HarnessName;
  id: string;
  lastActive: string;
  /** One line describing what the session did most recently. */
  lastActivity: string;
  model: string;
  repo: string;
  role: string;
  sandbox: SessionSandbox;
  state: SessionState;
  thread: { id: string; key: string; title: string };
  transcript: SessionItem[];
}

export const sessionStateLabel: Record<SessionState, string> = {
  running: "Running",
  waiting: "Waiting for input",
  paused: "Paused",
  sleeping: "Sleeping",
  finished: "Finished",
  failed: "Failed",
};

/** People and agents that can author transcript messages (first thread wins). */
export const sessionAuthors: Participant[] = [
  ...new Map(
    Object.values(threadFixtures)
      .flatMap((fixture) => fixture.detail.participants)
      .reverse()
      .map((participant) => [participant.id, participant] as const)
  ).values(),
];

const stateByAgent: Record<AgentState, SessionState> = {
  working: "running",
  "needs-you": "waiting",
  paused: "paused",
  done: "finished",
  error: "failed",
};

const DEFAULT_SIZE = "4 vCPU · 8 GB";
/** Rough spend per sandbox minute, for sessions without an explicit uptime. */
const COST_PER_MINUTE = 0.06;
const MINUTES_PER_HOUR = 60;

const estimatedUptime = (cost: number, state: SessionState): string => {
  const minutes = Math.max(1, Math.round(cost / COST_PER_MINUTE));
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const rest = minutes % MINUTES_PER_HOUR;
  const span =
    hours > 0 ? `${hours}h ${String(rest).padStart(2, "0")}m` : `${rest}m`;
  return state === "finished" || state === "failed" ? `ran ${span}` : span;
};

const sandboxFor = (
  agent: AgentParticipant,
  state: SessionState
): SessionSandbox => {
  const [vm = "vm-0000", region = "us-east-1"] = (agent.sandbox ?? "")
    .split("·")
    .map((part) => part.trim());
  return {
    vm,
    region,
    size: DEFAULT_SIZE,
    uptime: estimatedUptime(agent.cost, state),
  };
};

const sessionsFor = (fixture: ThreadFixture): MockSession[] => {
  const { detail } = fixture;
  const sessions: MockSession[] = [];
  for (const agent of detail.participants) {
    if (agent.kind !== "worker" || !agent.sessionId || !agent.harness) {
      continue;
    }
    const state = stateByAgent[agent.status];
    sessions.push({
      id: agent.sessionId,
      agent: agent.name,
      role: agent.role,
      harness: agent.harness as HarnessName,
      model: agent.model,
      thread: { id: detail.id, key: detail.key, title: detail.title },
      repo: detail.repo,
      state,
      driver: { kind: "agent" },
      sandbox: sandboxFor(agent, state),
      cost: agent.cost,
      lastActive: agent.lastActive,
      lastActivity: agent.activity ?? agent.role,
      transcript: fixture.transcripts[agent.id] ?? [],
      ...fixture.sessionOverrides?.[agent.sessionId],
    });
  }
  return sessions;
};

export const mockSessionList: MockSession[] =
  Object.values(threadFixtures).flatMap(sessionsFor);

const sessionsById = new Map(
  mockSessionList.map((session) => [session.id, session])
);

/** The mock row for a session id. */
export const sessionById = (id: string): MockSession | undefined =>
  sessionsById.get(id);

/** Sessions that belong to the same thread, in list order. */
export const sessionsInThread = (threadId: string): MockSession[] =>
  mockSessionList.filter((session) => session.thread.id === threadId);
