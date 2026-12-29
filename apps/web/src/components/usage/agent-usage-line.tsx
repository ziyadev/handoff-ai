import { ChartBarLineIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Icon } from "#/components/ui/icon.tsx";
import {
  formatTokens,
  limitStateNow,
  runsLabel,
  todayKey,
  usageOverviewQuery,
} from "#/lib/usage.ts";

// An agent card's usage (DESIGN.md 5.6 card footer): this week's tokens and
// runs, and "Limit reached" in red while its login is past its plan's
// limit. Nothing until it has run this week.

export const AgentUsageLine = ({
  harnessId,
  roleId,
}: {
  harnessId: string;
  roleId: string;
}) => {
  const now = Date.now();
  const { data } = useQuery(usageOverviewQuery(todayKey(now)));
  const usage = data?.agents.find(
    (agent) => agent.agentKey === `role:${roleId}`
  );
  const limited = data?.logins.some(
    (limit) =>
      limit.kind === "agents" &&
      limit.login === harnessId &&
      limitStateNow(limit, now) === "limited"
  );
  if (!(usage || limited)) {
    return null;
  }
  const week = usage
    ? `${formatTokens(usage.week.tokens)} tokens · ${runsLabel(usage.week.runs)} this week`
    : "";
  return (
    <span
      className={cn(
        "tabular inline-flex min-w-0 items-center gap-1",
        limited && "text-red"
      )}
      data-agent-usage=""
      title={week}
    >
      <Icon aria-hidden="true" className="size-3" icon={ChartBarLineIcon} />
      <span className="truncate">
        {limited
          ? "Limit reached"
          : `${formatTokens(usage?.week.tokens ?? 0)} this week`}
      </span>
    </span>
  );
};
