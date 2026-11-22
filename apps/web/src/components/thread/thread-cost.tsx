import { cn } from "cn";
import { orderAgents } from "#/components/thread/agents-panel.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { isAgent } from "#/components/thread/use-thread-state.ts";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { Participant, ThreadDetail } from "#/lib/thread-types.ts";

// The thread's running cost in the header (DESIGN.md 8.6 run cost, 5.10
// progress): `$1.24`, or `$1.24 · 25% of $5.00` with a bar when the thread
// has a cap. Amber from the lead's warn-at percent, red at the cap. The
// tooltip (context-ring recipe) splits the spend by agent. Everything comes
// from threads.get, so it moves as sessions report cost.

const PERCENT = 100;
/** Spend under half a cent rounds to $0.00: not worth a row. */
const MIN_ROW_USD = 0.005;

type Tone = "danger" | "normal" | "warn";

const TEXT_TONE: Record<Tone, string> = {
  danger: "text-red",
  normal: "text-fg-2",
  warn: "text-amber",
};
const FILL_TONE: Record<Tone, string> = {
  danger: "bg-red",
  normal: "bg-primary",
  warn: "bg-amber",
};

const toneOf = (budget: ThreadDetail["budget"]): Tone => {
  const { limit, used, warnAtPercent } = budget;
  if (limit <= 0) {
    return "normal";
  }
  if (used >= limit) {
    return "danger";
  }
  if (
    warnAtPercent !== undefined &&
    used >= (limit * warnAtPercent) / PERCENT
  ) {
    return "warn";
  }
  return "normal";
};

/** What the tooltip says about the cap under the breakdown. */
const capNote = (budget: ThreadDetail["budget"], tone: Tone) => {
  if (budget.limit <= 0) {
    return "No budget cap on this thread.";
  }
  if (tone === "danger") {
    return "Over budget: the orchestrator stops until someone raises the budget or takes over.";
  }
  const warn =
    budget.warnAtPercent === undefined
      ? ""
      : `Warns at ${budget.warnAtPercent}%. `;
  return `${warn}The orchestrator stops at the cap.`;
};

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
  budget: ThreadDetail["budget"];
  participants: Participant[];
}

export const ThreadCost = ({ budget, participants }: ThreadCostProps) => {
  const { limit, used } = budget;
  const capped = limit > 0;
  const ratio = capped ? Math.min(used / limit, 1) : 0;
  const percent = capped ? Math.floor((used / limit) * PERCENT) : 0;
  const tone = toneOf(budget);
  const capText = capped ? `${percent}% of ${formatUsd(limit)}` : "";
  const summary = capped
    ? `${formatUsd(used)} · ${capText}`
    : `${formatUsd(used)} spent`;
  const rows = costRows(participants, used);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`Thread cost: ${summary}`}
          className="text-fg-3 hover:bg-surface-2 -mx-1 -my-0.5 flex items-center gap-2 rounded-md px-1 py-0.5 text-xs transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          type="button"
        >
          <span className="tabular-nums">
            <span className="text-fg-2">{formatUsd(used)}</span>
            {capped ? (
              <>
                {" · "}
                <span className={cn(tone !== "normal" && TEXT_TONE[tone])}>
                  {capText}
                </span>
              </>
            ) : null}
          </span>
          {capped ? (
            <span
              aria-hidden="true"
              className="bg-surface-3 h-1 w-14 overflow-hidden rounded-full"
            >
              <span
                className={cn(
                  "animate-grow-x block h-full origin-left rounded-full transition-transform duration-300",
                  FILL_TONE[tone]
                )}
                style={{ transform: `scaleX(${ratio})` }}
              />
            </span>
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent
        className="bg-popover text-popover-foreground shadow-pop w-72 rounded-xl p-3 text-left text-sm leading-normal font-normal text-pretty"
        side="bottom"
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium">Thread cost</span>
          <span
            className={cn("font-mono text-xs tabular-nums", TEXT_TONE[tone])}
          >
            {summary}
          </span>
        </div>
        {rows.length > 0 ? (
          <dl className="mt-2 flex flex-col gap-1 text-xs">
            {rows.map((row) => (
              <CostRowItem key={row.id} row={row} total={used} />
            ))}
          </dl>
        ) : (
          <p className="text-fg-3 mt-2 text-xs">No spend yet.</p>
        )}
        <p className="border-divider text-fg-3 mt-2.5 border-t pt-2 text-xs">
          {capNote(budget, tone)}
        </p>
      </TooltipContent>
    </Tooltip>
  );
};
