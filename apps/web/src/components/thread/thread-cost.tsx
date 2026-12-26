import { cn } from "cn";
import { orderAgents } from "#/components/thread/agents-panel.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { isAgent } from "#/components/thread/use-thread-state.ts";
import type { Participant } from "#/lib/thread-types.ts";

// The thread's running cost (DESIGN.md 8.6 run cost), in the header's
// details: `$1.24 spent`, split by agent. Informational only: there are no
// budgets or caps. Everything comes from threads.get, so it moves as
// sessions report cost.

const PERCENT = 100;
/** Spend under half a cent rounds to $0.00: not worth a row. */
const MIN_ROW_USD = 0.005;

interface CostRow {
  cost: number;
  id: string;
  label: string;
  role?: string;
  worker: boolean;
}

/** Orchestrators then their workers, with spend; the rest as "Other". */
const costRows = (participants: Participant[], total: number): CostRow[] => {
  const agents = orderAgents(participants.filter(isAgent));
  const rows: CostRow[] = agents
    .filter((agent) => agent.cost >= MIN_ROW_USD)
    .map((agent) => ({
      cost: agent.cost,
      id: agent.id,
      label: agent.name,
      role: agent.kind === "orchestrator" ? "orchestrator" : agent.role,
      worker: agent.kind === "worker",
    }));
  const attributed = agents.reduce((sum, agent) => sum + agent.cost, 0);
  const other = total - attributed;
  if (other >= MIN_ROW_USD) {
    rows.push({ cost: other, id: "other", label: "Other", worker: false });
  }
  return rows;
};

const CostRowItem = ({ row, total }: { row: CostRow; total: number }) => (
  <div className="flex items-center gap-2">
    <dt className={cn("min-w-0 flex-1 truncate", row.worker && "pl-3")}>
      <span className="text-foreground">{row.label}</span>
      {row.role ? <span className="text-fg-3"> · {row.role}</span> : null}
    </dt>
    <dd className="text-foreground font-mono tabular-nums">
      {formatUsd(row.cost)}
    </dd>
    <dd className="bg-surface-2 h-1 w-12 shrink-0 overflow-hidden rounded-full">
      <span
        className="bg-fg-3 block h-full rounded-full"
        style={{
          width: `${total > 0 ? Math.min(PERCENT, (row.cost / total) * PERCENT) : 0}%`,
        }}
      />
    </dd>
  </div>
);

interface ThreadCostProps {
  costUsd: number;
  participants: Participant[];
}

/** The thread's spend, by agent. */
export const ThreadCost = ({ costUsd, participants }: ThreadCostProps) => {
  const rows = costRows(participants, costUsd);
  return (
    <section aria-label="Task cost">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <h3 className="font-medium">Cost</h3>
        <span className="text-fg-2 text-xs tabular-nums">
          {formatUsd(costUsd)} spent
        </span>
      </div>
      {rows.length > 0 ? (
        <dl className="mt-2 flex flex-col gap-1 text-xs">
          {rows.map((row) => (
            <CostRowItem key={row.id} row={row} total={costUsd} />
          ))}
        </dl>
      ) : null}
    </section>
  );
};
