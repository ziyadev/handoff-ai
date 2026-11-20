import { cn } from "cn";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { harnessCatalog } from "#/lib/models.ts";

// Context-window usage ring for in-thread / in-session composers (DESIGN.md 12
// Composer). Numbers come in through props so a backend can supply them.

export interface ContextUsage {
  breakdown: {
    conversation: number;
    files: number;
    system: number;
  };
  /** Context window size in tokens. */
  limit: number;
  /** Model id from `lib/models.ts` (or a display name for unknown models). */
  model: string;
}

/** Amber from 70%, red from 90%. */
const WARN_RATIO = 0.7;
const DANGER_RATIO = 0.9;
const RING_SIZE = 16;
const STROKE = 2;
const RADIUS = (RING_SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const THOUSAND = 1000;
const MILLION = 1_000_000;

const modelNames = new Map(
  harnessCatalog.flatMap((harness) =>
    harness.models.map((model) => [model.id, model.name] as const)
  )
);

const formatTokens = (tokens: number) => {
  if (tokens >= MILLION) {
    return `${Number((tokens / MILLION).toFixed(1))}M`;
  }
  if (tokens >= THOUSAND) {
    return `${Number((tokens / THOUSAND).toFixed(1))}k`;
  }
  return String(tokens);
};

const toneFor = (ratio: number) => {
  if (ratio >= DANGER_RATIO) {
    return "text-red";
  }
  if (ratio >= WARN_RATIO) {
    return "text-amber";
  }
  return "text-fg-2";
};

interface BreakdownRowProps {
  label: string;
  limit: number;
  tokens: number;
}

const BreakdownRow = ({ label, limit, tokens }: BreakdownRowProps) => (
  <div className="flex items-center gap-2">
    <dt className="text-fg-2 flex-1">{label}</dt>
    <dd className="text-foreground font-mono tabular-nums">
      {formatTokens(tokens)}
    </dd>
    <dd className="bg-surface-2 h-1 w-12 overflow-hidden rounded-full">
      <span
        className="bg-fg-3 block h-full rounded-full"
        style={{ width: `${Math.min(100, (tokens / limit) * 100)}%` }}
      />
    </dd>
  </div>
);

interface ContextRingProps {
  className?: string;
  usage: ContextUsage;
}

export const ContextRing = ({ className, usage }: ContextRingProps) => {
  const { breakdown, limit, model } = usage;
  const used = breakdown.system + breakdown.conversation + breakdown.files;
  const ratio = limit > 0 ? Math.min(1, used / limit) : 0;
  const percent = Math.round(ratio * 100);
  const summary = `${formatTokens(used)} / ${formatTokens(limit)} · ${percent}%`;
  const modelName = modelNames.get(model) ?? model;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`Context used: ${summary}`}
          className={cn(
            "hover:bg-surface-3 grid size-6.5 shrink-0 place-items-center rounded-full outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
            toneFor(ratio),
            className
          )}
          data-slot="context-ring"
          type="button"
        >
          <svg
            aria-hidden="true"
            className="-rotate-90"
            height={RING_SIZE}
            viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
            width={RING_SIZE}
          >
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              fill="none"
              r={RADIUS}
              stroke="var(--border-strong)"
              strokeWidth={STROKE}
            />
            <circle
              className="transition-[stroke-dashoffset] duration-300"
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              fill="none"
              r={RADIUS}
              stroke="currentColor"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={CIRCUMFERENCE * (1 - ratio)}
              strokeLinecap="round"
              strokeWidth={STROKE}
            />
          </svg>
        </button>
      </TooltipTrigger>
      <TooltipContent
        className="bg-popover text-popover-foreground shadow-pop w-64 rounded-xl p-3 text-left text-sm leading-normal font-normal text-pretty"
        side="top"
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium">Context</span>
          <span
            className={cn("font-mono text-xs tabular-nums", toneFor(ratio))}
          >
            {summary}
          </span>
        </div>
        <dl className="mt-2 flex flex-col gap-1 text-xs">
          <BreakdownRow
            label="System & tools"
            limit={limit}
            tokens={breakdown.system}
          />
          <BreakdownRow
            label="Conversation"
            limit={limit}
            tokens={breakdown.conversation}
          />
          <BreakdownRow
            label="Files & attachments"
            limit={limit}
            tokens={breakdown.files}
          />
        </dl>
        <div className="border-divider mt-2.5 flex flex-col gap-0.5 border-t pt-2 text-xs">
          <span className="text-fg-2">
            Model <span className="text-foreground">{modelName}</span>
          </span>
          <span className="text-fg-3">
            Compacts automatically near the limit.
          </span>
        </div>
      </TooltipContent>
    </Tooltip>
  );
};

/** Sample numbers until threads and sessions report real usage. */
export const MOCK_CONTEXT_USAGE: ContextUsage = {
  limit: 200_000,
  model: "claude-opus-5-5",
  breakdown: { system: 18_400, conversation: 52_600, files: 13_200 },
};
