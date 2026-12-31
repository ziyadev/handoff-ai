import { Layers01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Icon } from "#/components/ui/icon.tsx";

// The context ring's card for an orchestrator's thread (DESIGN.md 12
// Composer): what the lead's last model request carried, by kind, as a
// share of the model's context window (orchestratorStats.contextUsage,
// packages/backend/convex/contextBreakdown.ts).

export interface ContextDetail {
  categories: readonly { key: string; tokens: number }[];
  compactAtTokens: number;
  contextWindow: number;
  /** The split (and the total, when true) are pi-ai estimates. */
  estimated: boolean;
  outputReserve: number;
  /** Earlier context was summarized (a compaction summary was sent). */
  summarized: boolean;
  toolGroups: readonly { count: number; group: string; tokens: number }[];
  topToolResults: readonly { label: string; tokens: number }[];
  totalTokens: number;
}

interface CategoryStyle {
  label: string;
  swatch: string;
}

/** Labels and the chart colours each kind is drawn in (DESIGN.md 2.1 hues). */
const CATEGORY_STYLES: Readonly<Record<string, CategoryStyle>> = {
  system: { label: "System instructions", swatch: "bg-chart-4" },
  tools: { label: "Tool definitions", swatch: "bg-violet" },
  state: { label: "Thread state", swatch: "bg-chart-5" },
  summary: { label: "Earlier context (summary)", swatch: "bg-rose" },
  messages: { label: "Messages", swatch: "bg-chart-2" },
  toolCalls: { label: "Tool calls", swatch: "bg-orange" },
  toolResults: { label: "Tool results", swatch: "bg-chart-3" },
  files: { label: "Files & images", swatch: "bg-chart-1" },
};

const GROUP_LABELS: Readonly<Record<string, string>> = {
  browser: "Browser",
  files: "Files",
  apps: "Apps & data",
  tasks: "Tasks & workers",
  integrations: "Integrations",
  other: "Other tools",
};

const RESERVE_STRIPES =
  "bg-[repeating-linear-gradient(135deg,var(--fg-4)_0_2px,transparent_2px_5px)]";
const THOUSAND = 1000;
const MILLION = 1_000_000;
const PERCENT = 100;
const TOP_RESULTS_SHOWN = 4;

export const formatTokenCount = (tokens: number) => {
  if (tokens >= MILLION) {
    return `${Number((tokens / MILLION).toFixed(1))}M`;
  }
  if (tokens >= THOUSAND) {
    return `${Number((tokens / THOUSAND).toFixed(1))}k`;
  }
  return String(Math.round(tokens));
};

const shareOf = (tokens: number, window: number) =>
  window > 0 ? (tokens / window) * PERCENT : 0;

const formatShare = (share: number) => {
  if (share > 0 && share < 1) {
    return "<1%";
  }
  return `${Math.round(share)}%`;
};

interface Row {
  key: string;
  label: string;
  swatch: string;
  tokens: number;
}

/** The kinds with tokens, largest first. */
export const breakdownRows = (detail: ContextDetail): Row[] =>
  detail.categories
    .filter((category) => category.tokens > 0)
    .map((category) => ({
      key: category.key,
      tokens: category.tokens,
      label: CATEGORY_STYLES[category.key]?.label ?? category.key,
      swatch: CATEGORY_STYLES[category.key]?.swatch ?? "bg-gray",
    }))
    .sort((a, b) => b.tokens - a.tokens);

interface StackedBarProps {
  detail: ContextDetail;
  rows: readonly Row[];
}

const StackedBar = ({ detail, rows }: StackedBarProps) => {
  const window = detail.contextWindow;
  const reserve = Math.min(
    shareOf(detail.outputReserve, window),
    PERCENT - Math.min(PERCENT, shareOf(detail.totalTokens, window))
  );
  const compactAt = Math.min(PERCENT, shareOf(detail.compactAtTokens, window));
  return (
    <div className="relative pt-1.5" data-slot="context-bar">
      <div className="bg-surface-3 flex h-2.5 overflow-hidden rounded-full">
        {rows.map((row) => (
          <span
            className={cn("h-full shrink-0", row.swatch)}
            key={row.key}
            style={{ width: `${shareOf(row.tokens, window)}%` }}
          />
        ))}
        <span className="flex-1" />
        <span
          className={cn("h-full shrink-0 opacity-60", RESERVE_STRIPES)}
          style={{ width: `${reserve}%` }}
        />
      </div>
      {detail.compactAtTokens > 0 ? (
        <span
          aria-hidden="true"
          className="bg-foreground absolute top-0 h-5.5 w-0.5 -translate-x-1/2 rounded-full"
          data-slot="compact-marker"
          style={{ left: `${compactAt}%` }}
        />
      ) : null}
    </div>
  );
};

interface LegendRowProps {
  label: string;
  muted?: boolean;
  share: number;
  swatch: string;
  tokens: number;
}

const LegendRow = ({ label, muted, share, swatch, tokens }: LegendRowProps) => (
  <li className="flex items-center gap-2">
    <span
      aria-hidden="true"
      className={cn("size-2 shrink-0 rounded-[3px]", swatch)}
    />
    <span
      className={cn(
        "min-w-0 flex-1 truncate",
        muted ? "text-fg-3" : "text-fg-2"
      )}
    >
      {label}
    </span>
    <span className="text-foreground font-mono tabular-nums">
      {formatTokenCount(tokens)}
    </span>
    <span className="text-fg-3 w-9 text-right font-mono tabular-nums">
      {formatShare(share)}
    </span>
  </li>
);

interface ContextBreakdownProps {
  detail: ContextDetail;
}

/** The kinds, free space and reserve, compaction point and largest tool results. */
export const ContextBreakdown = ({ detail }: ContextBreakdownProps) => {
  const rows = breakdownRows(detail);
  const window = detail.contextWindow;
  const free = Math.max(0, window - detail.totalTokens - detail.outputReserve);
  const groups = detail.toolGroups.filter((group) => group.tokens > 0);
  const results = detail.topToolResults.slice(0, TOP_RESULTS_SHOWN);
  return (
    <div
      className="flex flex-col gap-2.5 text-xs"
      data-slot="context-breakdown"
    >
      <StackedBar detail={detail} rows={rows} />
      <ul aria-label="Context by kind" className="flex flex-col gap-1">
        {rows.map((row) => (
          <LegendRow
            key={row.key}
            label={row.label}
            share={shareOf(row.tokens, window)}
            swatch={row.swatch}
            tokens={row.tokens}
          />
        ))}
        {groups.length > 1
          ? groups.map((group) => (
              <li
                className="text-fg-3 flex items-center gap-2 pl-4"
                key={group.group}
              >
                <span className="min-w-0 flex-1 truncate">
                  {GROUP_LABELS[group.group] ?? group.group}
                  <span className="text-fg-4"> · {group.count}</span>
                </span>
                <span className="font-mono tabular-nums">
                  {formatTokenCount(group.tokens)}
                </span>
                <span className="w-9" />
              </li>
            ))
          : null}
        <li aria-hidden="true" className="border-divider my-0.5 border-t" />
        <LegendRow
          label="Free space"
          muted
          share={shareOf(free, window)}
          swatch="bg-surface-3 ring-1 ring-border-strong ring-inset"
          tokens={free}
        />
        <LegendRow
          label="Reserved for the reply"
          muted
          share={shareOf(detail.outputReserve, window)}
          swatch={RESERVE_STRIPES}
          tokens={detail.outputReserve}
        />
      </ul>
      <p className="text-fg-3 flex items-start gap-2">
        <span
          aria-hidden="true"
          className="bg-foreground mt-0.5 h-3 w-0.5 shrink-0 rounded-full"
        />
        <span>
          Earlier history is summarized once the context passes{" "}
          <span className="text-fg-2 font-mono tabular-nums">
            {formatTokenCount(detail.compactAtTokens)}
          </span>
          .
        </span>
      </p>
      {detail.summarized ? (
        <p
          className="bg-surface-2 text-fg-2 flex items-center gap-1.5 rounded-md px-2 py-1"
          data-slot="context-summarized"
        >
          <Icon className="text-fg-3 size-3.5" icon={Layers01Icon} />
          Summarized earlier context
        </p>
      ) : null}
      {results.length > 0 ? (
        <section
          aria-label="Largest tool results"
          className="flex flex-col gap-1"
        >
          <h3 className="text-fg-3 text-2xs font-semibold tracking-[0.06em] uppercase">
            Largest tool results
          </h3>
          <ul className="flex flex-col gap-0.5" data-slot="top-tool-results">
            {results.map((result, index) => (
              <li
                className="flex items-center gap-2"
                // Labels can repeat (two snapshots of one page).
                key={`${result.label}-${index.toString()}`}
              >
                <span className="text-fg-2 min-w-0 flex-1 truncate">
                  {result.label}
                </span>
                <span className="text-foreground font-mono tabular-nums">
                  {formatTokenCount(result.tokens)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
};
