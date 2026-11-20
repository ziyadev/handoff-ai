// MOCK: shared building blocks for the per-thread fixtures in this folder.
// Each thread file (hnd-88.ts, ...) composes its participants from these
// humans and factories, so names, harnesses and models stay consistent with
// the agent roles and orchestrators pages. Nothing here talks to Convex.

import { agentRoles } from "#/lib/mock-agent-roles.ts";
import { LEAD_ID, orchestratorById } from "#/lib/mock-orchestrators.ts";
import type { MockSession } from "#/lib/mock-sessions.ts";
import type {
  Activity,
  AgentParticipant,
  AgentState,
  HumanParticipant,
  MockThreadDetail,
  Participant,
  SessionItem,
  ThreadLink,
} from "#/lib/mock-thread.ts";
import { YOU_ID } from "#/lib/mock-thread.ts";
import type { ThreadListStatus, ThreadSource } from "#/lib/mock-threads.ts";
import { harnessCatalog } from "#/lib/models.ts";

/** Everything one mock thread needs: detail page, list row, sessions. */
export interface ThreadFixture {
  activities: Activity[];
  detail: MockThreadDetail;
  links: ThreadLink[];
  list: {
    lastUpdate: { authorId: string; text: string };
    source: ThreadSource;
    sourceRef?: string;
    status: ThreadListStatus;
    unread: boolean;
    updatedMinutesAgo: number;
  };
  /** Canned replies when someone @mentions an agent, by agent id. */
  replies: Record<string, string>;
  /** Per-session tweaks for the derived worker sessions, by session id. */
  sessionOverrides?: Record<string, Partial<MockSession>>;
  /** Session transcripts by agent id (orchestrators included). */
  transcripts: Record<string, SessionItem[]>;
}

// ---------------------------------------------------------------------------
// Humans

/** The signed-in viewer; rendered with their real name (lib/viewer.ts). */
export const VIEWER: HumanParticipant = {
  kind: "human",
  id: YOU_ID,
  name: "You",
  handle: "you",
  color: "indigo",
  isYou: true,
};

/** Storefront owner. */
export const MAYA: HumanParticipant = {
  kind: "human",
  id: "maya",
  name: "Maya Chen",
  handle: "maya",
  color: "teal",
  presence: "online",
};

/** On-call engineer, owns the API. */
export const OMAR: HumanParticipant = {
  kind: "human",
  id: "omar",
  name: "Omar Haddad",
  handle: "omar",
  color: "amber",
  presence: "away",
};

// ---------------------------------------------------------------------------
// Agents

const LEAD_ROLE = "Leads the thread: plans, delegates and merges";

const modelLabel = (modelId: string): string => {
  for (const harness of harnessCatalog) {
    const model = harness.models.find((item) => item.id === modelId);
    if (model) {
      return model.name;
    }
  }
  return modelId;
};

/** Live state every agent participant carries. */
export interface AgentStateOptions {
  activity?: string;
  activityElapsed?: number;
  /** Own spend only, in USD (a specialist excludes its workers). */
  cost: number;
  lastActive: string;
  status: AgentState;
}

/** The workspace lead ("Handoff"); always on every thread. */
export const lead = (
  options: AgentStateOptions & { role?: string }
): AgentParticipant => {
  const { role = LEAD_ROLE, ...state } = options;
  const orchestrator = orchestratorById(LEAD_ID);
  return {
    kind: "orchestrator",
    id: LEAD_ID,
    orchestratorId: LEAD_ID,
    name: orchestrator?.name ?? "Handoff",
    handle: LEAD_ID,
    role,
    model: modelLabel(orchestrator?.modelId ?? "claude-opus-5-5"),
    ...state,
  };
};

/** A specialist orchestrator (Security, Release, QA) the lead handed work to. */
export const specialist = (
  id: string,
  options: AgentStateOptions & { delegatedById?: string; role: string }
): AgentParticipant => {
  const orchestrator = orchestratorById(id);
  if (!orchestrator) {
    throw new Error(`Unknown specialist orchestrator "${id}"`);
  }
  const { delegatedById = LEAD_ID, ...rest } = options;
  return {
    kind: "orchestrator",
    id,
    orchestratorId: id,
    delegatedById,
    name: orchestrator.name,
    handle: id,
    model: modelLabel(orchestrator.modelId),
    ...rest,
  };
};

export interface WorkerOptions extends AgentStateOptions {
  /** Delegating orchestrator; defaults to the owning orchestrator. */
  delegatedById?: string;
  /** Agent id in the thread; defaults to the role id. */
  id?: string;
  /** The task, one line ("Find the root cause"). */
  role: string;
  /** "vm-7f3a · us-east-1". */
  sandbox: string;
  /** Globally unique, `ses-<agent>-<n>`. */
  sessionId: string;
}

/**
 * A worker started from an agent role. Name, harness and model come from the
 * role; `orchestratorId` must own the role (its team).
 */
export const worker = (
  roleId: string,
  orchestratorId: string,
  options: WorkerOptions
): AgentParticipant => {
  const role = agentRoles.find((item) => item.id === roleId);
  if (!role) {
    throw new Error(`Unknown agent role "${roleId}"`);
  }
  const { delegatedById = orchestratorId, id = roleId, ...rest } = options;
  return {
    kind: "worker",
    id,
    orchestratorId,
    delegatedById,
    name: role.name,
    handle: id,
    harness: role.harness,
    model: modelLabel(role.modelId),
    ...rest,
  };
};

/** Sum of every agent's own spend, rounded to cents. */
export const sumAgentCost = (participants: readonly Participant[]): number => {
  let cents = 0;
  for (const participant of participants) {
    if (participant.kind !== "human") {
      cents += Math.round(participant.cost * 100);
    }
  }
  return cents / 100;
};
