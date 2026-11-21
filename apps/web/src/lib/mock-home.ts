// MOCK: everything Home (DESIGN.md 12) renders below the composer. One shared
// world with the thread fixtures (lib/mock-thread-details/): workspace Acme,
// repos acme/storefront, acme/api and acme/data-pipeline, the lead and its
// specialists, their workers, and the humans (the signed-in viewer, Maya
// Chen, Omar Haddad). Live threads and live sessions are derived from the
// fixtures; the hand-written rows below reference them by id. Nothing here
// talks to Convex.

import type { EntityColor, HarnessName } from "#/lib/mock-data.ts";
import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import { mockSessionList } from "#/lib/mock-sessions.ts";
import { threadCost, threadFixtures } from "#/lib/mock-thread-details/index.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import type { ThreadSource } from "#/lib/mock-threads.ts";
import { formatAgo } from "#/lib/mock-threads.ts";
import type { AgentState } from "#/lib/thread-types.ts";

export interface HomeHuman {
  color: EntityColor;
  /** Stable person key; `YOU_ID` marks the signed-in viewer. */
  id: string;
  name: string;
}

export interface HomeAgent {
  /** Absent for orchestrators, which run inside Handoff. */
  harness?: HarnessName;
  name: string;
  state: AgentState;
}

export type SignalSource = "Sentry" | "PostHog" | "ClickHouse" | "GitHub";

const signalSourceBy: Partial<Record<ThreadSource, SignalSource>> = {
  sentry: "Sentry",
  posthog: "PostHog",
  clickhouse: "ClickHouse",
  github: "GitHub",
};

const usd = (amount: number): string => `$${amount.toFixed(2)}`;

// --- Needs you ---------------------------------------------------------------

export type NeedsYouKind = "approval" | "mention" | "pr";

export interface NeedsYouItem {
  /** Who is asking: an agent (with harness) or a human. */
  from: { name: string; harness?: HarnessName; color?: EntityColor };
  id: string;
  kind: NeedsYouKind;
  pr?: { additions: number; deletions: number; number: number };
  text: string;
  threadId: string;
  threadKey: string;
  time: string;
}

/** Mirrors the pending approvals and open questions in the fixtures. */
export const needsYou: NeedsYouItem[] = [
  {
    id: "ny1",
    kind: "approval",
    threadId: "hnd-88",
    threadKey: "HND-88",
    from: { name: "Handoff" },
    text: "Mark PR #482 ready and request review from @maya?",
    time: "2m",
  },
  {
    id: "ny2",
    kind: "approval",
    threadId: "hnd-92",
    threadKey: "HND-92",
    from: { name: "Release" },
    text: "Promote api@2026.11.20-2 to 100%?",
    time: "6m",
  },
  {
    id: "ny3",
    kind: "pr",
    threadId: "hnd-87",
    threadKey: "HND-87",
    from: { name: "Fixer", harness: "Codex" },
    text: "feat(webhooks): token-bucket rate limit per workspace",
    pr: { number: 317, additions: 212, deletions: 18 },
    time: "26m",
  },
  {
    id: "ny4",
    kind: "mention",
    threadId: "hnd-86",
    threadKey: "HND-86",
    from: { name: "Fixer", harness: "Codex" },
    text: "@you should split shipments send one receipt per order or one per parcel?",
    time: "41m",
  },
];

// --- Live threads ------------------------------------------------------------

export interface LiveThread {
  agents: HomeAgent[];
  cost: string;
  humans: HomeHuman[];
  id: string;
  key: string;
  /** The orchestrator's latest one-line status. */
  orchestratorLine: string;
  repo: string;
  source?: SignalSource;
  title: string;
  updated: string;
}

const liveThreadFor = (fixture: ThreadFixture): LiveThread => {
  const { detail, list } = fixture;
  const agents: HomeAgent[] = [];
  const humans: HomeHuman[] = [];
  let orchestratorLine = list.lastUpdate.text;
  for (const participant of detail.participants) {
    if (participant.kind === "human") {
      humans.push({
        id: participant.id,
        name: participant.name,
        color: participant.color,
      });
      continue;
    }
    agents.push({
      name: participant.name,
      harness: participant.harness as HarnessName | undefined,
      state: participant.status,
    });
    if (participant.id === LEAD_ID && participant.activity) {
      orchestratorLine = participant.activity;
    }
  }
  return {
    id: detail.id,
    key: detail.key,
    title: detail.title,
    repo: detail.repo,
    source: signalSourceBy[list.source],
    orchestratorLine,
    agents,
    humans,
    cost: usd(threadCost(fixture)),
    updated: formatAgo(list.updatedMinutesAgo),
  };
};

const isLiveThread = (fixture: ThreadFixture): boolean =>
  fixture.list.status === "running" || fixture.list.status === "needs-you";

/** Running and needs-you threads, most recently updated first. */
export const liveThreads: LiveThread[] = Object.values(threadFixtures)
  .filter(isLiveThread)
  .sort((a, b) => a.list.updatedMinutesAgo - b.list.updatedMinutesAgo)
  .map(liveThreadFor);

// --- Live sessions -----------------------------------------------------------

export type SessionState = "running" | "sleeping";

export interface LiveSession {
  agent: string;
  cost: string;
  elapsed: string;
  harness: HarnessName;
  id: string;
  model: string;
  /** Why a sleeping session is waiting. */
  note?: string;
  sandbox: string;
  state: SessionState;
  threadId: string;
  threadKey: string;
}

const UPTIME_PART = /(?<value>\d+)\s*(?<unit>[hm])/gu;
const MINUTES_PER_HOUR = 60;

const pad2 = (part: number): string => String(part).padStart(2, "0");

/** Sandbox uptime ("1h 39m") as a clock ("01:39:00"). */
const clockFromUptime = (uptime: string): string => {
  let minutes = 0;
  for (const match of uptime.matchAll(UPTIME_PART)) {
    const value = Number(match.groups?.value ?? 0);
    minutes += match.groups?.unit === "h" ? value * MINUTES_PER_HOUR : value;
  }
  return `${pad2(Math.floor(minutes / MINUTES_PER_HOUR))}:${pad2(minutes % MINUTES_PER_HOUR)}:00`;
};

const isLiveState = (state: string): state is SessionState =>
  state === "running" || state === "sleeping";

/** Running and sleeping worker sessions across every thread. */
export const liveSessions: LiveSession[] = mockSessionList.flatMap(
  (session): LiveSession[] => {
    const { state } = session;
    if (!isLiveState(state)) {
      return [];
    }
    return [
      {
        id: session.id,
        agent: session.agent,
        harness: session.harness,
        model: session.model,
        threadId: session.thread.id,
        threadKey: session.thread.key,
        sandbox: session.sandbox.vm,
        state,
        note: state === "sleeping" ? session.lastActivity : undefined,
        elapsed: clockFromUptime(session.sandbox.uptime),
        cost: usd(session.cost),
      },
    ];
  }
);

// --- Signals today -----------------------------------------------------------

export type SignalOutcome = "opened" | "grouped" | "ignored";

export interface HomeSignal {
  /** What the orchestrator did, in a few words. */
  action: string;
  id: string;
  outcome: SignalOutcome;
  source: SignalSource;
  /** The thread it opened or joined (`/threads/$threadId`). */
  threadId?: string;
  threadKey?: string;
  time: string;
  title: string;
}

export const signalsToday: HomeSignal[] = [
  {
    id: "sg1",
    source: "PostHog",
    title: "Checkout conversion down 31% vs the previous hour",
    time: "10:44",
    outcome: "grouped",
    threadId: "hnd-88",
    threadKey: "HND-88",
    action: "Grouped into HND-88",
  },
  {
    id: "sg2",
    source: "Sentry",
    title: "TypeError in formatAmount on POST /api/checkout",
    time: "10:41",
    outcome: "opened",
    threadId: "hnd-88",
    threadKey: "HND-88",
    action: "Opened HND-88",
  },
  {
    id: "sg3",
    source: "Sentry",
    title: "ReceiptSentTwice on shipment.fulfilled",
    time: "10:04",
    outcome: "opened",
    threadId: "hnd-86",
    threadKey: "HND-86",
    action: "Opened HND-86",
  },
  {
    id: "sg4",
    source: "PostHog",
    title: "Signup step 2 conversion −18% on Mobile Safari",
    time: "09:12",
    outcome: "opened",
    threadId: "hnd-91",
    threadKey: "HND-91",
    action: "Opened HND-91",
  },
  {
    id: "sg5",
    source: "GitHub",
    title: "Dependabot: critical advisory in jsonwebtoken",
    time: "09:02",
    outcome: "opened",
    threadId: "hnd-92",
    threadKey: "HND-92",
    action: "Opened HND-92 and handed it to Security",
  },
  {
    id: "sg6",
    source: "ClickHouse",
    title: "events_backfill failed on partition 2026-10",
    time: "08:55",
    outcome: "opened",
    threadId: "hnd-85",
    threadKey: "HND-85",
    action: "Opened HND-85",
  },
  {
    id: "sg7",
    source: "GitHub",
    title: "CI failing on main: cart.spec.ts › badge count",
    time: "08:40",
    outcome: "opened",
    threadId: "hnd-83",
    threadKey: "HND-83",
    action: "Opened HND-83 and handed it to QA",
  },
  {
    id: "sg8",
    source: "Sentry",
    title: "Timeout on GET /health (1 event)",
    time: "08:02",
    outcome: "ignored",
    action: "Ignored: single event, below threshold",
  },
  {
    id: "sg9",
    source: "PostHog",
    title: "Pageviews +6% on /pricing",
    time: "06:55",
    outcome: "ignored",
    action: "Ignored: positive change, no action",
  },
  {
    id: "sg10",
    source: "Sentry",
    title: "p95 regression on GET /v2/search after a deploy",
    time: "04:30",
    outcome: "opened",
    threadId: "hnd-84",
    threadKey: "HND-84",
    action: "Opened HND-84 and handed it to Release",
  },
];

// --- This week ---------------------------------------------------------------

export interface WeekStat {
  delta: string;
  label: string;
  tone: "good" | "bad" | "neutral";
  value: string;
}

export interface WeekPulse {
  budget: { limit: number; used: number };
  /** True while these numbers are not computed from real threads. */
  sample: boolean;
  stats: WeekStat[];
}

export const weekPulse: WeekPulse = {
  sample: true,
  stats: [
    {
      label: "Threads resolved",
      value: "14",
      delta: "+3 vs last week",
      tone: "good",
    },
    {
      label: "PRs merged",
      value: "15",
      delta: "of 19 opened",
      tone: "neutral",
    },
    {
      label: "Avg time to fix",
      value: "42m",
      delta: "−11m vs last week",
      tone: "good",
    },
    {
      label: "Spend",
      value: "$86.40",
      delta: "+$12.10 vs last week",
      tone: "neutral",
    },
  ],
  budget: { used: 86.4, limit: 150 },
};

// --- Get started -------------------------------------------------------------

export interface SetupSteps {
  autonomySet: boolean;
  harnessConnected: boolean;
  sentryConnected: boolean;
}

export const setupSteps: SetupSteps = {
  harnessConnected: true,
  sentryConnected: true,
  autonomySet: false,
};
