import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import { useMemo } from "react";
import type { PipTone } from "#/components/thread/thread-parts.tsx";
import type { AgentRoleId, OrchestratorId } from "#/lib/team-types.ts";

// Teammate pages (docs/plans/multica-learnings.md 1.3) and live counts (1.4):
// the api.teamActivity queries, the shapes both teammate kinds share, and the
// small formatters the page and the nav use.

export type WorkingNow = FunctionReturnType<typeof api.teamActivity.workingNow>;
export type WorkingAgent = WorkingNow["agents"][number];
export type OrchestratorStats = NonNullable<
  FunctionReturnType<typeof api.teamActivity.orchestratorStats>
>;
export type TeammateStats = NonNullable<
  FunctionReturnType<typeof api.teamActivity.roleStats>
>;
export type WindowStats = TeammateStats["last7"];
export type DailyStat = TeammateStats["daily"][number];

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const SECONDS_PER_MINUTE = 60;
const PERCENT = 100;
export const WEEK_MS = 7 * HOURS_PER_DAY * MINUTES_PER_HOUR * MINUTE_MS;

/** Recent runs fetched per page (also the cap on "N this week"). */
export const RECENT_LIMIT = 50;

// ---- Queries ------------------------------------------------------------------------

/** Agents working right now in the workspace (sidebar, list pages, pages). */
export const workingNowQuery = convexQuery(api.teamActivity.workingNow, {});

export const orchestratorActivityQuery = (orchestratorId: OrchestratorId) =>
  convexQuery(api.teamActivity.orchestratorActivity, {
    orchestratorId,
    recentLimit: RECENT_LIMIT,
  });

/** `now` must be rounded (see roundToHour) so the subscription is stable. */
export const orchestratorStatsQuery = (
  orchestratorId: OrchestratorId,
  now: number
) => convexQuery(api.teamActivity.orchestratorStats, { orchestratorId, now });

export const roleActivityQuery = (roleId: AgentRoleId) =>
  convexQuery(api.teamActivity.roleActivity, {
    roleId,
    recentLimit: RECENT_LIMIT,
  });

/** `now` must be rounded (see roundToHour) so the subscription is stable. */
export const roleStatsQuery = (roleId: AgentRoleId, now: number) =>
  convexQuery(api.teamActivity.roleStats, { roleId, now });

// ---- Working now ----------------------------------------------------------------------

const EMPTY_AGENTS: WorkingAgent[] = [];

/** Who is working right now, grouped for team cards and nav badges. */
export const useWorkingNow = () => {
  const { data, isPending } = useQuery(workingNowQuery);
  const agents = data?.agents ?? EMPTY_AGENTS;
  return useMemo(() => {
    const byOrchestrator = new Map<string, WorkingAgent[]>();
    const byRole = new Map<string, WorkingAgent[]>();
    for (const agent of agents) {
      const [map, id] =
        agent.kind === "orchestrator"
          ? [byOrchestrator, agent.orchestratorId]
          : [byRole, agent.roleId];
      if (id !== undefined) {
        map.set(id, [...(map.get(id) ?? []), agent]);
      }
    }
    return {
      agents,
      byOrchestrator,
      byRole,
      isPending,
      threadCount: data?.threadIds.length ?? 0,
    };
  }, [agents, data?.threadIds.length, isPending]);
};

const distinctThreads = (agents: readonly WorkingAgent[]) => {
  const keys = new Map<string, string>();
  for (const agent of agents) {
    keys.set(agent.threadId, agent.threadKey);
  }
  return [...keys.values()];
};

/** "Working on HND-42", "Working on 3 threads", or "Idle". */
export const workingSummary = (agents: readonly WorkingAgent[] | undefined) => {
  const keys = distinctThreads(agents ?? []);
  if (keys.length === 0) {
    return "Idle";
  }
  if (keys.length === 1) {
    return `Working on ${keys[0]}`;
  }
  return `Working on ${keys.length} threads`;
};

// ---- Shared row shapes ------------------------------------------------------------------

/** One row of a teammate's Now list. */
export interface NowItem {
  costUsd: number;
  id: string;
  /** Live phase or activity ("Planning the fix", "Waiting on @fixer"). */
  label: string;
  needsYou: boolean;
  prUrl?: string;
  /** Worker session behind the row (roles). */
  sessionId?: string;
  /** When the current activity (orchestrators) or the session (roles) started. */
  since: number;
  threadKey: string;
  title: string;
  tone: PipTone;
}

export type Outcome = "done" | "failed" | "cancelled" | "completed" | "stopped";

/** One row of a teammate's Recent work list. */
export interface RecentItem {
  costUsd: number;
  durationMs: number;
  endedAt: number;
  error?: string;
  id: string;
  outcome: Outcome;
  prNumber?: number;
  prUrl?: string;
  sessionId?: string;
  threadKey: string;
  title: string;
}

// ---- Formatting ----------------------------------------------------------------------

const HOUR_MS = MINUTES_PER_HOUR * MINUTE_MS;

/**
 * Rounds a timestamp down to the hour: stats query args then change once an
 * hour, not on every `useNow` tick (each change re-reads up to ~500 rows).
 */
export const roundToHour = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS;

/** 45s, 12m, 3h 10m, 2d 4h. */
export const formatDuration = (ms: number): string => {
  const seconds = Math.round(ms / 1000);
  if (seconds < SECONDS_PER_MINUTE) {
    return `${seconds}s`;
  }
  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) {
    const rest = minutes % MINUTES_PER_HOUR;
    return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
  }
  const days = Math.floor(hours / HOURS_PER_DAY);
  const rest = hours % HOURS_PER_DAY;
  return rest > 0 ? `${days}d ${rest}h` : `${days}d`;
};

/** 0.873 -> "87%"; null -> "–". */
export const formatRate = (rate: number | null) =>
  rate === null ? "–" : `${Math.round(rate * PERCENT)}%`;

export const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;
