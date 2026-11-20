// MOCK: types for the thread detail UI. A thread is a channel for one problem:
// humans, an orchestrator that plans and delegates, and worker agents that
// each run a real coding-agent session in a sandbox. The thread data lives in
// lib/mock-thread-details/ (one file per thread, registry in index.ts).
// Nothing here talks to Convex; the page keeps all changes in local state.

import type {
  EntityColor,
  HarnessName,
  ThreadStatus,
} from "#/lib/mock-data.ts";

export type AgentState = "working" | "needs-you" | "done" | "error" | "paused";

export interface HumanParticipant {
  color: EntityColor;
  handle: string;
  id: string;
  /** Profile picture; set for the signed-in viewer (see lib/viewer.ts). */
  image?: string | null;
  isYou?: boolean;
  kind: "human";
  name: string;
  /** Presence dot in the people list; the viewer is always online. */
  presence?: "online" | "away" | "offline";
}

export interface AgentParticipant {
  /** What the agent is doing right now, one line ("Opened draft PR #482"). */
  activity?: string;
  /** Seconds the current activity has been running; the panel keeps counting. */
  activityElapsed?: number;
  /** Running cost of this agent's session, in USD. */
  cost: number;
  /** Orchestrator that handed this agent its work, when it was delegated. */
  delegatedById?: string;
  handle: string;
  /** Absent for the orchestrator, which runs inside Handoff. */
  harness?: HarnessName;
  id: string;
  kind: "orchestrator" | "worker";
  lastActive: string;
  model: string;
  name: string;
  /** Own id for orchestrators; the owning orchestrator for workers. */
  orchestratorId: string;
  role: string;
  /** Sandbox VM the worker's session runs in. */
  sandbox?: string;
  /** The worker's session (`/sessions/$sessionId`); absent for the orchestrator. */
  sessionId?: string;
  status: AgentState;
}

export type Participant = HumanParticipant | AgentParticipant;

export interface Fact {
  label: string;
  mono?: boolean;
  /** `value` is a comma-separated list of repo paths (rendered as file links). */
  paths?: boolean;
  value: string;
}

interface ActivityBase {
  at: string;
  id: string;
}

/** Tools that can open a thread; each maps to an `IntegrationIcon` brand mark. */
export type SignalCardSource = "sentry" | "posthog" | "github" | "clickhouse";

export interface SignalStat {
  label: string;
  mono?: boolean;
  value: string;
}

/** The alert, check or advisory that opened the thread. */
export interface SignalActivity extends ActivityBase {
  /** Where it fired: route, job, table, check or package. */
  context: string;
  /** Badge at the top right ("production", "ci", "critical"). */
  environment: string;
  issueKey: string;
  /** Card heading ("Sentry alert", "Dependabot advisory", "CI failure"). */
  label: string;
  source: SignalCardSource;
  /** Four facts shown under the title, in the order they read best. */
  stats: SignalStat[];
  title: string;
  type: "signal";
}

export interface MessageActivity extends ActivityBase {
  authorId: string;
  /** Plain text; `@handle` tokens render as mentions. */
  body: string;
  type: "message";
}

export interface DelegationActivity extends ActivityBase {
  fromId: string;
  task: string;
  toId: string;
  type: "delegation";
}

export interface UpdateActivity extends ActivityBase {
  authorId: string;
  facts: Fact[];
  summary: string;
  type: "update";
}

export type ApprovalState = "pending" | "approved" | "denied";

export interface ApprovalActivity extends ActivityBase {
  authorId: string;
  detail: string;
  /** What the asking agent does once someone answers the approval. */
  outcome?: {
    /** The agent's activity line right after approval. */
    approvedWorking: string;
    approvedReply: string;
    deniedReply: string;
    /** Approving moves this draft PR (timeline `pr` activity) to open. */
    opensPrNumber?: number;
  };
  question: string;
  resolvedBy?: string;
  state: ApprovalState;
  type: "approval";
}

export type ChecksState = "passing" | "running" | "failing";

export interface PullRequestActivity extends ActivityBase {
  additions: number;
  authorId: string;
  branch: string;
  checks: { done: number; state: ChecksState; total: number };
  deletions: number;
  files: number;
  number: number;
  state: "draft" | "open";
  title: string;
  type: "pr";
}

export type EventKind =
  | "opened"
  | "status"
  | "routed"
  | "takeover"
  | "handback"
  | "joined"
  | "review"
  | "linked"
  | "recalled"
  | "escalated";

export interface EventActivity extends ActivityBase {
  actorId?: string;
  kind: EventKind;
  /** Rendered after the actor's name, e.g. "moved the thread to Running". */
  text: string;
  type: "event";
}

export interface HandoffActivity extends ActivityBase {
  budget: number;
  fromId: string;
  reason: string;
  scope: string[];
  task: string;
  toId: string;
  type: "handoff";
}

export type FindingSeverity = "critical" | "high" | "medium" | "low" | "info";

export interface Finding {
  detail?: string;
  id: string;
  ref?: string;
  severity: FindingSeverity;
  title: string;
}

export interface ReportActivity extends ActivityBase {
  authorId: string;
  cost: number;
  findings: Finding[];
  summary: string;
  toId: string;
  type: "report";
  verdict: "clear" | "action-needed" | "blocked";
}

export type Activity =
  | SignalActivity
  | MessageActivity
  | DelegationActivity
  | UpdateActivity
  | ApprovalActivity
  | PullRequestActivity
  | EventActivity
  | HandoffActivity
  | ReportActivity;

export type ReviewVerdict = "comment" | "request-changes" | "approve";

/** One inline comment as it appears in a submitted review. */
export interface ReviewItemComment {
  body: string;
  line: number;
  path: string;
}

export type SessionItem =
  | { id: string; text: string; type: "thought" }
  | { command: string; id: string; tool: string; type: "tool-call" }
  | { exitCode?: number; id: string; output: string; type: "tool-result" }
  | { authorId: string; id: string; text: string; type: "message" }
  | {
      authorId: string;
      comments: ReviewItemComment[];
      id: string;
      /** Optional summary typed with the review. */
      text?: string;
      type: "review";
      verdict: ReviewVerdict;
    };

/** Where a linked item lives; each maps to an `IntegrationIcon` brand mark. */
export type LinkProvider = "sentry" | "github" | "linear" | "vercel";

export type ThreadLinkKind =
  | "signal"
  | "pull-request"
  | "issue"
  | "ticket"
  | "release";

/** Something outside Handoff attached to the thread (alert, PR, ticket…). */
export interface ThreadLink {
  at: string;
  /** One extra provider fact for the meta line ("1,284 events"). */
  detail?: string;
  /** How it got here, after "Linked by <name> ·" ("opened the PR"). */
  how: string;
  id: string;
  kind: ThreadLinkKind;
  /** Participant id of whoever linked it; absent when Handoff itself did. */
  linkedById?: string;
  /** PRs: the timeline `pr` activity whose live state the row mirrors. */
  prNumber?: number;
  provider: LinkProvider;
  /** Short mono reference ("STOREFRONT-4F2", "#482", "PAY-214"). */
  ref: string;
  /** The alert that opened the thread; it can't be unlinked. */
  source?: boolean;
  /** Provider-side state, where it means something ("In progress", "Open"). */
  state?: string;
  title: string;
  url: string;
}

export interface MockThreadDetail {
  budget: { limit: number; used: number };
  id: string;
  key: string;
  opened: string;
  participants: Participant[];
  repo: string;
  source: {
    /** Brand mark in the header; matches the signal card. */
    icon: SignalCardSource;
    issueKey: string;
    label: string;
  };
  status: ThreadStatus;
  title: string;
}

export const YOU_ID = "you";
