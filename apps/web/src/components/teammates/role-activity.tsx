import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { StatsPanel } from "#/components/teammates/stats-panel.tsx";
import type {
  NowItem,
  RecentItem,
  WorkingAgent,
} from "#/components/teammates/teammate-data.ts";
import {
  RECENT_LIMIT,
  roleActivityQuery,
  roleStatsQuery,
  roundToHour,
} from "#/components/teammates/teammate-data.ts";
import { TeammateLayout } from "#/components/teammates/teammate-header.tsx";
import {
  listState,
  NowPanel,
  RecentPanel,
} from "#/components/teammates/work-lists.tsx";
import { isAwaitingPerson, sessionDisplay } from "#/lib/sessions.ts";
import { useNow } from "#/lib/signals.ts";
import type { AgentRoleId } from "#/lib/team-types.ts";

// Teammate page body of an agent role: its open worker sessions (with the
// worker's current step from teamActivity.workingNow), its ended sessions,
// and 7 / 30-day stats.

/** A role's open and ended sessions as Now / Recent rows, and its stats. */
export const useRoleWork = (
  roleId: AgentRoleId,
  working: readonly WorkingAgent[] | undefined,
  /** The peek shows no stats: skip their query. */
  withStats = true
) => {
  const now = useNow();
  const statsNow = roundToHour(now);
  const activity = useQuery({
    ...roleActivityQuery(roleId),
    placeholderData: keepPreviousData,
  });
  const stats = useQuery({
    ...roleStatsQuery(roleId, statsNow),
    enabled: withStats,
    placeholderData: keepPreviousData,
  });

  const nowItems = useMemo((): NowItem[] => {
    const steps = new Map(
      (working ?? []).map((agent) => [
        `${agent.threadId}:${agent.agentKey}`,
        agent.activity,
      ])
    );
    return (activity.data?.now ?? []).map((row) => {
      const display = {
        driver: { kind: row.humanDriven ? "human" : "agent" },
        state: row.state,
      } as const;
      const shown = sessionDisplay(display);
      const step = steps.get(`${row.threadId}:${row.agentKey}`);
      return {
        id: row.sessionId,
        threadKey: row.threadKey,
        title: row.threadTitle,
        label: step ? `${shown.label} · ${step}` : shown.label,
        tone: shown.tone,
        needsYou: isAwaitingPerson(display),
        since: row.startedAt,
        costUsd: row.costUsd,
        prUrl: row.prUrl,
        sessionId: row.sessionId,
      };
    });
  }, [activity.data, working]);

  const recentItems = useMemo(
    (): RecentItem[] =>
      (activity.data?.recent ?? []).map((row) => ({
        id: row.sessionId,
        threadKey: row.threadKey,
        title: row.threadTitle,
        outcome: row.outcome,
        error: row.error,
        endedAt: row.endedAt,
        durationMs: row.durationMs,
        costUsd: row.costUsd,
        prUrl: row.prUrl,
        prNumber: row.prNumber,
        sessionId: row.sessionId,
      })),
    [activity.data]
  );

  const state = listState(activity.isPending, activity.isError);
  return { now, nowItems, recentItems, state, stats };
};

/** The role's work: Now and Recent work, with the stats beside (or under) them. */
export const RoleActivity = ({
  layout = "split",
  roleId,
  working,
}: {
  /** `stack`: one column (a profile's side column). */
  layout?: "split" | "stack";
  roleId: AgentRoleId;
  /** This role's working agents (teamActivity.workingNow). */
  working: readonly WorkingAgent[] | undefined;
}) => {
  const { now, nowItems, recentItems, state, stats } = useRoleWork(
    roleId,
    working
  );
  const stack = layout === "stack";
  return (
    <TeammateLayout
      aside={<StatsPanel isError={stats.isError} stats={stats.data} />}
      main={
        <>
          <NowPanel
            idleText="No sessions running. Its orchestrator starts one when it delegates work to this role."
            items={nowItems}
            now={now}
            state={state}
          />
          <RecentPanel
            items={recentItems}
            limit={RECENT_LIMIT}
            now={now}
            state={state}
          />
        </>
      }
      stack={stack}
    />
  );
};
