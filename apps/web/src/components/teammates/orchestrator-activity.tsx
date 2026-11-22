import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useMemo } from "react";
import { StatsPanel } from "#/components/teammates/stats-panel.tsx";
import type {
  NowItem,
  RecentItem,
} from "#/components/teammates/teammate-data.ts";
import {
  orchestratorActivityQuery,
  orchestratorStatsQuery,
  RECENT_LIMIT,
  roundToHour,
} from "#/components/teammates/teammate-data.ts";
import { TeammateLayout } from "#/components/teammates/teammate-header.tsx";
import {
  listState,
  NowPanel,
  RecentPanel,
} from "#/components/teammates/work-lists.tsx";
import { useNow } from "#/lib/signals.ts";
import type { OrchestratorId } from "#/lib/team-types.ts";
import type { LiveRow } from "#/lib/threads.ts";
import { workspaceLiveQuery } from "#/lib/threads.ts";

// Activity tab of an orchestrator's page: threads it is driving now (with its
// live phase from threads.liveForWorkspace), the threads it finished, and
// 7 / 30-day stats with this month's spend.

const EMPTY_LIVE: LiveRow[] = [];

/** Its own model calls on the threads it joined in the window. */
const ORCHESTRATOR_COST = {
  label: "Model cost",
  hint: "Own model calls",
} as const;

const liveLabels = (rows: readonly LiveRow[]) =>
  new Map(rows.map((row) => [`${row.threadId}:${row.agentKey}`, row.live]));

export const OrchestratorActivity = ({
  aside,
  orchestratorId,
}: {
  /** Extra panels under Stats (e.g. recent decisions). */
  aside?: ReactNode;
  orchestratorId: OrchestratorId;
}) => {
  const now = useNow();
  const statsNow = roundToHour(now);
  const activity = useQuery({
    ...orchestratorActivityQuery(orchestratorId),
    placeholderData: keepPreviousData,
  });
  const stats = useQuery({
    ...orchestratorStatsQuery(orchestratorId, statsNow),
    placeholderData: keepPreviousData,
  });
  const { data: liveRows = EMPTY_LIVE } = useQuery(workspaceLiveQuery);

  const nowItems = useMemo((): NowItem[] => {
    const live = liveLabels(liveRows);
    return (activity.data?.now ?? []).map((row) => {
      const step = live.get(`${row.threadId}:${row.agentKey}`);
      const needsYou =
        row.agentStatus === "needs-you" || row.attention === "needs-you";
      const fallback = needsYou ? "Waiting for you" : "Working";
      return {
        id: `${row.threadId}:${row.agentKey}`,
        threadKey: row.key,
        title: row.title,
        label: step?.label ?? row.activity ?? fallback,
        tone: row.agentStatus === "needs-you" ? "attention" : "working",
        needsYou,
        since: step?.at ?? row.since,
        costUsd: row.costUsd,
      };
    });
  }, [activity.data, liveRows]);

  const recentItems = useMemo(
    (): RecentItem[] =>
      (activity.data?.recent ?? []).map((row) => ({
        id: row.threadId,
        threadKey: row.key,
        title: row.title,
        outcome: row.outcome,
        endedAt: row.closedAt,
        durationMs: row.durationMs,
        costUsd: row.costUsd,
      })),
    [activity.data]
  );

  const state = listState(activity.isPending, activity.isError);

  return (
    <TeammateLayout
      aside={
        <>
          <StatsPanel
            cost={ORCHESTRATOR_COST}
            isError={stats.isError}
            monthSpendUsd={stats.data?.monthSpendUsd}
            stats={stats.data}
          />
          {aside}
        </>
      }
      main={
        <>
          <NowPanel
            idleText="Not driving any thread right now. Hand it work and its threads show up here."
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
    />
  );
};
