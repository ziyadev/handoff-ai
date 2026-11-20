// MOCK: the thread list for /threads, /my-threads and the inbox. Every row is
// derived from the per-thread fixtures in lib/mock-thread-details/, so the
// list, the detail page and the sessions always agree. No Convex involved.

import type { ThreadStatus } from "#/lib/mock-data.ts";
import type {
  AgentParticipant,
  HumanParticipant,
  Participant,
} from "#/lib/mock-thread.ts";
import { YOU_ID } from "#/lib/mock-thread.ts";
import { threadCost, threadFixtures } from "#/lib/mock-thread-details/index.ts";

export type ThreadSource =
  | "sentry"
  | "posthog"
  | "clickhouse"
  | "github"
  | "manual";

/** List-level state; "needs-you" is running work blocked on a human. */
export type ThreadListStatus =
  | "running"
  | "needs-you"
  | "review"
  | "done"
  | "failed"
  | "queued";

export interface ThreadSummary {
  agents: AgentParticipant[];
  cost: number;
  humans: HumanParticipant[];
  id: string;
  key: string;
  lastUpdate: { authorId: string; text: string };
  repo: string;
  source: ThreadSource;
  /** e.g. the Sentry issue key or PostHog insight the thread came from. */
  sourceRef?: string;
  status: ThreadListStatus;
  title: string;
  unread: boolean;
  /** Minutes since the last update; drives sorting and the time label. */
  updatedMinutesAgo: number;
}

export const REPOS = [
  "acme/storefront",
  "acme/api",
  "acme/data-pipeline",
] as const;

export const sourceLabel: Record<ThreadSource, string> = {
  sentry: "Sentry",
  posthog: "PostHog",
  clickhouse: "ClickHouse",
  github: "GitHub",
  manual: "Manual",
};

export const listStatusLabel: Record<ThreadListStatus, string> = {
  running: "Running",
  "needs-you": "Needs you",
  review: "In review",
  done: "Done",
  failed: "Failed",
  queued: "Queued",
};

/** Glyph for the DESIGN.md 2.3 status icon. */
export const listStatusGlyph: Record<ThreadListStatus, ThreadStatus> = {
  running: "progress",
  "needs-you": "progress",
  review: "review",
  done: "done",
  failed: "failed",
  queued: "todo",
};

const isHuman = (participant: Participant): participant is HumanParticipant =>
  participant.kind === "human";

const isAgent = (participant: Participant): participant is AgentParticipant =>
  participant.kind !== "human";

export const mockThreads: ThreadSummary[] = Object.values(threadFixtures).map(
  (fixture): ThreadSummary => {
    const { detail, list } = fixture;
    return {
      id: detail.id,
      key: detail.key,
      title: detail.title,
      repo: detail.repo,
      agents: detail.participants.filter(isAgent),
      humans: detail.participants.filter(isHuman),
      cost: threadCost(fixture),
      ...list,
    };
  }
);

/** Every participant id across the fixtures; the first thread wins. */
const roster = new Map<string, Participant>();
for (const fixture of Object.values(threadFixtures)) {
  for (const participant of fixture.detail.participants) {
    if (!roster.has(participant.id)) {
      roster.set(participant.id, participant);
    }
  }
}

export const participantById = (id: string): Participant | undefined =>
  roster.get(id);

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
const DAYS_PER_WEEK = 7;

/** Compact relative time: "now", "12m", "3h", "Yesterday", "4d". */
export const formatAgo = (minutes: number): string => {
  if (minutes < 1) {
    return "now";
  }
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes}m`;
  }
  if (minutes < MINUTES_PER_DAY) {
    return `${Math.round(minutes / MINUTES_PER_HOUR)}h`;
  }
  const days = Math.round(minutes / MINUTES_PER_DAY);
  if (days === 1) {
    return "Yesterday";
  }
  if (days < DAYS_PER_WEEK) {
    return `${days}d`;
  }
  return `${Math.round(days / DAYS_PER_WEEK)}w`;
};

export const isYours = (thread: ThreadSummary) =>
  thread.humans.some((human) => human.id === YOU_ID);
