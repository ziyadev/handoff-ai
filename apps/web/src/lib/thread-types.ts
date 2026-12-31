import type { FormAnswer, FormQuestion } from "#/lib/ask-form.ts";
import type { MessageMention } from "#/lib/entity-mentions.ts";
// UI types for threads: a thread is a channel for one problem, with humans, an
// orchestrator that plans and delegates, and worker agents that each run a
// coding-agent session in a sandbox. lib/threads.ts adapts the Convex rows
// (api.threads.*, api.sessions.*) into these shapes, so the components never
// see Convex documents. The remaining mock fixtures (home) use them too.

import type { ApprovalSource } from "@handoff/backend/convex/approvalPlain";
import type { ArtifactRef } from "@handoff/backend/convex/artifactModel";
import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import type { UiBlock } from "@handoff/backend/convex/uiBlockModel";
import type { OrchestratorIcon } from "#/lib/team-types.ts";

/** Participant id the UI uses for the signed-in viewer (see lib/viewer.ts). */
export const YOU_ID = "you";

/** Thread status (same values as the backend's `threads.status`). */
export type ThreadStatus =
  | "backlog"
  | "todo"
  | "progress"
  | "review"
  | "done"
  | "failed"
  | "cancelled";

export type AgentState = "working" | "needs-you" | "done" | "error" | "paused";

/** Entity colour keys (lib/mock-data.ts `entityColor`). */
export type ParticipantColor =
  | "indigo"
  | "blue"
  | "violet"
  | "teal"
  | "rose"
  | "amber"
  | "green"
  | "slate"
  | "orange";

export interface HumanParticipant {
  color: ParticipantColor;
  handle: string;
  id: string;
  /** Profile picture, when the person has one. */
  image?: string | null;
  isYou?: boolean;
  kind: "human";
  name: string;
  /** Presence dot in the people list; the viewer is always online. */
  presence?: "online" | "away" | "offline";
}

/** What an orchestrator is doing mid-turn, set while it runs and cleared when the turn ends. */
export type LivePhase = "thinking" | "tool" | "writing";

/** One step of an orchestrator turn (backend orchestratorProgress.ts). */
export interface WorkStep {
  /** Back-to-back calls of the same tool folded into this step (> 1 only). */
  count?: number;
  /** Absent while it runs. */
  endedAt?: number;
  failed?: boolean;
  /** "Thinking", "Designing the app", "Saving records". */
  label: string;
  phase: LivePhase;
  /** A finished turn's step had reasoning (read when its fold opens). */
  reasoned?: true;
  /** The model's own reasoning during the step; absent when it sent none. */
  reasoning?: string;
  startedAt: number;
}

/** A turn's steps: the newest few, and how many there were in all. */
export interface TurnWork {
  startedAt: number;
  steps: readonly WorkStep[];
  total: number;
}

export interface LiveState {
  /** When this step started (epoch ms). */
  at: number;
  /** The reply being written right now (thread view only), as it streams. */
  draft?: string;
  /** "Reading the thread", "Delegating to @fixer". */
  label: string;
  phase: LivePhase;
  /** Counts up with each step of the turn. */
  step: number;
  /** The turn's steps so far (thread view only). */
  work?: TurnWork;
}

export interface AgentParticipant {
  /** What the agent is doing right now, one line ("Opened draft PR #482"). */
  activity?: string;
  /** Seconds the current activity had been running when it was read. */
  activityElapsed?: number;
  /** When the current activity started (epoch ms); the timer counts from it. */
  activityStartedAt?: number;
  /** Running cost of this agent's session, in USD. */
  cost: number;
  /** Orchestrator that handed this agent its work, when it was delegated. */
  delegatedById?: string;
  handle: string;
  /** Harness display name ("Claude Agent"); absent for orchestrators. */
  harness?: string;
  /** Orchestrator tile icon (specialists); the lead uses the app logo. */
  icon?: OrchestratorIcon;
  id: string;
  /** The thread's lead orchestrator. */
  isLead?: boolean;
  kind: "orchestrator" | "worker";
  lastActive: string;
  /**
   * It leads this thread without being the workspace's lead (a business
   * manager's task): first in the tree, with its own look.
   */
  leadsThread?: boolean;
  /** Orchestrators mid-turn: the step they are on right now. */
  live?: LiveState;
  /** Model display name. */
  model: string;
  name: string;
  /** Own id for orchestrators; the owning orchestrator's id for workers. */
  orchestratorId: string;
  role: string;
  /** Workers: the agent role they were started from, when it is known. */
  roleId?: string;
  /** Sandbox VM the worker's session runs in. */
  sandbox?: string;
  /** The worker's session (`/sessions/$sessionId`); absent for orchestrators. */
  sessionId?: string;
  /** Orchestrators: the URL slug of their page (`/orchestrators/$slug`). */
  slug?: string;
  status: AgentState;
}

export type Participant = HumanParticipant | AgentParticipant;

export type ThreadTodoStatus = "pending" | "in_progress" | "done" | "cancelled";

/** One step of a thread's plan, as the orchestrator keeps it (api.threadTodos.list). */
export interface ThreadTodo {
  /** Agent key of the assignee ("fixer-2"), when one is set. */
  assigneeKey?: string;
  /** Short id within the thread ("t3"). */
  id: string;
  roleId?: string;
  sessionId?: string;
  status: ThreadTodoStatus;
  title: string;
  updatedAt: number;
}

/** One item of an agent's own to-do list (its harness's TodoWrite & co.). */
export interface AgentTodo {
  /** Present-tense line while in progress ("Running tests"). */
  activeForm?: string;
  id: string;
  status: ThreadTodoStatus;
  title: string;
}

/** An agent run's own to-do list (api.sessionTodos.listForThread). */
export interface AgentTodoList {
  agentKey: string;
  items: AgentTodo[];
  sessionId: string;
  updatedAt: number;
}

export interface Fact {
  label: string;
  mono?: boolean;
  /** `value` is a comma-separated list of repo paths (rendered as file links). */
  paths?: boolean;
  value: string;
}

interface ActivityBase {
  /** Display time ("14:05", "Nov 20 14:05"). */
  at: string;
  /**
   * Stable React key when the row replaced an optimistic one, so the swap
   * from "sending" to the real activity doesn't remount it.
   */
  clientKey?: string;
  id: string;
  /** When it was posted (epoch ms). */
  time: number;
}

/** Tools that can open a thread; each maps to an `IntegrationIcon` brand mark. */
export type SignalCardSource =
  | "sentry"
  | "posthog"
  | "github"
  | "clickhouse"
  | "vercel"
  | "linear"
  | "grafana"
  | "webhook";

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
  /** Facts shown under the title, in the order they read best. */
  stats: SignalStat[];
  title: string;
  type: "signal";
}

/**
 * An agent's message that asks people for input: the "Needs your input"
 * card. The only agent message that pings anyone.
 */
export interface MessageAsk {
  /** The reply that answered it. */
  answer?: string;
  /** Participant id of who answered. */
  answeredById?: string;
  /** A form's answers once submitted (in question order). */
  answers?: FormAnswer[];
  /** Participant ids of the people asked. */
  askedIds: string[];
  /** Quick replies; a click posts the label as a reply. */
  choices: string[];
  /** A form: 1-6 questions answered in one go (lib/ask-form.ts). */
  questions?: FormQuestion[];
  state: "answered" | "closed" | "open" | "superseded";
}

export interface MessageActivity extends ActivityBase {
  /** A person's message that answered a form (its answers sit on the form's card). */
  answersAskId?: string;
  /** Artifacts made with it (chips that open the artifact panel). */
  artifacts?: ArtifactRef[];
  /** Set when the message asks people for input. */
  ask?: MessageAsk;
  /** Files the author presents with it (a report, a video, a folder). */
  attachments?: PresentedFile[];
  authorId: string;
  /** Buttons, a summary... under its text (components/ui-blocks). */
  blocks?: UiBlock[];
  /** Plain text; `@handle` tokens render as mentions. */
  body: string;
  /** What a person's message @mentions (apps), by id: chips that open them. */
  mentions?: MessageMention[];
  /** Sent by the viewer and not yet in the timeline (optimistic). */
  pending?: boolean;
  type: "message";
}

export interface DelegationActivity extends ActivityBase {
  fromId: string;
  /** One plain sentence (<= 140 chars) by the orchestrator; old rows lack it. */
  summary?: string;
  /** The full worker brief (up to 16,000 chars). */
  task: string;
  toId: string;
  type: "delegation";
}

export interface UpdateActivity extends ActivityBase {
  /** Artifacts made with it (chips that open the artifact panel). */
  artifacts?: ArtifactRef[];
  /** Files the agent presents with it (what it made). */
  attachments?: PresentedFile[];
  authorId: string;
  /** Buttons, a summary... under its text (components/ui-blocks). */
  blocks?: UiBlock[];
  facts: Fact[];
  /** The worker session the update came from. */
  sessionId?: string;
  summary: string;
  type: "update";
}

/**
 * `superseded`: the asker filed a newer request before anyone answered,
 * (`supersededReason: "bypass"`) the thread switched to Never ask mode, or
 * (`"interrupted"`) the asker stopped when the app closed.
 */
export type ApprovalState = "pending" | "approved" | "denied" | "superseded";

/** A person's answer to a pending approval. */

export interface ApprovalChange {
  /** The permission an approver must hold (e.g. "integration:manage"). */
  capability: string;
  rows: { after: string; before: string; field: string }[];
  /** What it changes, e.g. "acme/web". */
  target: string;
}

export interface ApprovalActivity extends ActivityBase {
  authorId: string;
  /**
   * A workspace change (server-computed): what it touches, field-by-field
   * before -> after, and the capability an approver needs. Applied on yes.
   */
  change?: ApprovalChange;
  detail: string;
  /** What the asking agent does once someone answers (mock fixtures only). */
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
  /** Someone pressed Try again on an `interrupted` request. */
  retried?: boolean;
  /** The stored ask, structured: the plain card is built from it (approval-summary.ts). */
  source?: ApprovalSource;
  state: ApprovalState;
  /**
   * Why it was superseded without a newer request: Never ask mode
   * (`bypass`), or the asker stopped when the app closed (`interrupted`,
   * Try again on the card).
   */
  supersededReason?: "bypass" | "interrupted";
  type: "approval";
  /** A gated action already used this approval (one yes, one action). */
  used?: boolean;
}

export type ChecksState = "passing" | "running" | "failing";

export type PullRequestState = "draft" | "open" | "merged" | "closed";

export interface PullRequestActivity extends ActivityBase {
  additions: number;
  authorId: string;
  branch: string;
  checks: { done: number; state: ChecksState; total: number };
  /** The opening session's repo has no CI configured (session `ci.state` "none"). */
  ciNone?: boolean;
  deletions: number;
  files: number;
  /** How the author got it open, a lowercase phrase ("opened the PR from @fixer's branch"). */
  how?: string;
  number: number;
  /** The session whose branch it is. */
  sessionId?: string;
  state: PullRequestState;
  title: string;
  type: "pr";
  /** The PR on GitHub. */
  url?: string;
}

/** Another thread a message mentions by key, resolved live (api.threads.refs). */
export interface ThreadRef {
  attention: "none" | "needs-you";
  key: string;
  status: ThreadStatus;
  title: string;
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
  | "escalated"
  | "plan-started"
  | "plan-finished"
  | "stopped"
  /** An agent changed its own (or a teammate's) files: AGENT.md, skills… */
  | "self-update"
  /** An agent remembered, corrected or forgot a fact (agentMemories.ts). */
  | "memory"
  | "team-created"
  /** An agent's browser reached a sign-in: the person signs in (a card). */
  | "browser-signin"
  /** An agent's browser call found the Browser not connected (a card). */
  | "browser-connect";

/** Mirrors SigninCard in convex/browserSigninModel.ts. */
export interface SigninCard {
  detected?: boolean;
  id: string;
  reason: string;
  resolvedAt?: number;
  sessionId: string;
  site: string;
  state: "waiting" | "signed-in" | "declined" | "timed-out" | "cancelled";
}

/** The team a `team-created` event shows, with the agents just added. */
export interface TeamCard {
  agents: { name: string; purpose: string; slug: string }[];
  isNew: boolean;
  name: string;
  slug: string;
}

export interface EventActivity extends ActivityBase {
  actorId?: string;
  kind: EventKind;
  /** Counts on plan-started / plan-finished events. */
  plan?: { cancelled: number; done: number; total: number };
  /** browser-signin: the agent waits for the person to sign in (a card). */
  signin?: SigninCard;
  /** team-created: the team and the agents just added (a result card). */
  team?: TeamCard;
  /** Rendered after the actor's name, e.g. "moved the thread to In progress". */
  text: string;
  type: "event";
}

export interface HandoffActivity extends ActivityBase {
  fromId: string;
  reason: string;
  scope: string[];
  /** One plain sentence (<= 140 chars) by the orchestrator; old rows lack it. */
  summary?: string;
  /** The full brief for the specialist. */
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
  /** Artifacts made with it (chips that open the artifact panel). */
  artifacts?: ArtifactRef[];
  /** Files the agent presents with it (what it made). */
  attachments?: PresentedFile[];
  authorId: string;
  /** Buttons, a summary... under its text (components/ui-blocks). */
  blocks?: UiBlock[];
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
  | {
      /** When it was recorded (ms), for a group's duration. */
      at?: number;
      command: string;
      id: string;
      tool: string;
      type: "tool-call";
    }
  | {
      at?: number;
      exitCode?: number;
      id: string;
      output: string;
      type: "tool-result";
    }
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
export type LinkProvider =
  | "sentry"
  | "github"
  | "linear"
  | "vercel"
  | "posthog"
  | "grafana"
  | "webhook"
  | "handoff";

export type ThreadLinkKind =
  | "signal"
  | "pull-request"
  | "issue"
  | "ticket"
  | "release"
  | "task";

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

export interface ThreadDetail {
  /** The thread is blocked on a person; wins over `status` while open. */
  attention?: "none" | "needs-you";
  /** Spend so far in USD, informational (there are no budgets). */
  costUsd: number;
  /** Works in a folder or repository; false = research (thread-kind.ts). */
  hasFolder: boolean;
  /** Route param (lowercased key, "hnd-12"). */
  id: string;
  key: string;
  opened: string;
  participants: Participant[];
  /** Linear-style priority (`none` = not triaged). */
  priority: "urgent" | "high" | "medium" | "low" | "none";
  repo: string;
  /** Epoch ms a backlog thread is set to start on its own. */
  scheduledStartAt?: number;
  source: {
    /** Brand mark in the header; matches the signal card. */
    icon: SignalCardSource | "manual" | "routine";
    issueKey: string;
    label: string;
    /** The routine that opened the thread (`routine` source). */
    routineId?: string;
    url?: string;
  };
  status: ThreadStatus;
  title: string;
}

const MENTION = /@(?<handle>[\w-]+)/gu;

/** Agents mentioned in `text`, in order, without duplicates. */
export const mentionedAgents = (
  text: string,
  agents: AgentParticipant[]
): AgentParticipant[] => {
  const found: AgentParticipant[] = [];
  for (const match of text.matchAll(MENTION)) {
    const handle = match.groups?.handle?.toLowerCase();
    const agent = agents.find((item) => item.handle === handle);
    if (agent && !found.includes(agent)) {
      found.push(agent);
    }
  }
  return found;
};
