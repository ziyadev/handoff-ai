import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

// Cost per person (docs/plans/team-launch.md 1.6). For subscription tokens
// the figure is the CLI's API-equivalent cost, not money charged.

export const USAGE_LABEL = "Usage (API-equivalent)";

const MONTH_LENGTH = "YYYY-MM".length;

/** Current month as `YYYY-MM` (UTC, as the backend keys it). */
export const currentMonth = (): string =>
  new Date().toISOString().slice(0, MONTH_LENGTH);

/** The month, fixed for the component's life (keeps the query stable). */
export const useCurrentMonth = (): string => {
  const [month] = useState(currentMonth);
  return month;
};

export const workspaceSpendQuery = (month: string) =>
  convexQuery(api.memberSpend.forWorkspace, { month });

export const mySpendQuery = (month: string) =>
  convexQuery(api.memberSpend.mine, { month });

export type SpendRow = FunctionReturnType<
  typeof api.memberSpend.forWorkspace
>[number];

export interface SpendTotal {
  costUsd: number;
  sessions: number;
}

/** Sums rows per user id (`workspace` for the workspace key). */
export const totalsByUser = (
  rows: readonly SpendRow[]
): Map<string, SpendTotal> => {
  const totals = new Map<string, SpendTotal>();
  for (const row of rows) {
    const current = totals.get(row.userId) ?? { costUsd: 0, sessions: 0 };
    totals.set(row.userId, {
      costUsd: current.costUsd + row.costUsd,
      sessions: current.sessions + row.sessions,
    });
  }
  return totals;
};

export const formatUsd = (costUsd: number): string => `$${costUsd.toFixed(2)}`;

export const sessionsText = (sessions: number): string =>
  `${sessions} ${sessions === 1 ? "run" : "runs"}`;
