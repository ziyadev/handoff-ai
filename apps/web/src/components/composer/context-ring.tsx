import { cn } from "cn";
import type { PointerEvent, RefObject } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ContextDetail } from "#/components/composer/context-breakdown.tsx";
import { ContextBreakdown } from "#/components/composer/context-breakdown.tsx";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "#/components/ui/popover.tsx";
import { harnessCatalog } from "#/lib/models.ts";

// Context usage ring for in-thread / in-session composers (DESIGN.md 12
// Composer). Sessions show the context window; threads show the lead's
// lead's last model request by kind (orchestratorStats.contextUsage). Hover,
// focus or a click opens the card; Escape, blur or leaving closes it.

export interface ContextUsage {
  /** Split of `used`; rows at zero are hidden. */
  breakdown: {
    conversation: number;
    files: number;
    system: number;
  };
  /**
   * What the last request carried, by kind (orchestrator threads): the card
   * shows it in place of `breakdown` and `facts`.
   */
  detail?: ContextDetail;
  /** Extra facts under the breakdown ("Last turn input", "12.3k tokens"). */
  facts?: readonly { label: string; value: string }[];
  /** Tooltip heading; defaults to "Context". */
  heading?: string;
  /** The ring's full scale, in `unit`s. */
  limit: number;
  /** Model id from `lib/models.ts`, or a display name (orchestrator models). */
  model: string;
  /** What happens near the limit; defaults to the harness's auto-compaction. */
  note?: string;
  /** What `used` and `limit` count; defaults to tokens. */
  unit?: "chars" | "tokens";
  /** Defaults to the breakdown's sum. */
  used?: number;
}

const DEFAULT_NOTE = "Compacts automatically near the limit.";

/** Hover delays, so passing over the ring doesn't flash the card. */
const OPEN_DELAY_MS = 200;
const CLOSE_DELAY_MS = 160;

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

export const formatTokens = (tokens: number) => {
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

interface LegacyBreakdownProps {
  limit: number;
  usage: ContextUsage;
}

/** The plain split (sessions): system, conversation, files and facts. */
const LegacyBreakdown = ({ limit, usage }: LegacyBreakdownProps) => {
  const { breakdown, facts } = usage;
  return (
    <dl className="mt-2 flex flex-col gap-1 text-xs">
      {breakdown.system > 0 ? (
        <BreakdownRow
          label="System & tools"
          limit={limit}
          tokens={breakdown.system}
        />
      ) : null}
      {breakdown.conversation > 0 ? (
        <BreakdownRow
          label="Conversation"
          limit={limit}
          tokens={breakdown.conversation}
        />
      ) : null}
      {breakdown.files > 0 ? (
        <BreakdownRow
          label="Files & attachments"
          limit={limit}
          tokens={breakdown.files}
        />
      ) : null}
      {facts?.map((fact) => (
        <div className="flex items-center gap-2" key={fact.label}>
          <dt className="text-fg-2 flex-1">{fact.label}</dt>
          <dd className="text-foreground font-mono tabular-nums">
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
};

const isMouse = (event: PointerEvent<HTMLElement>) =>
  event.pointerType === "mouse";

/** Keeps focus where it is when the card opens or closes. */
const keepFocus = (event: Event) => event.preventDefault();

/**
 * Open on hover (after a beat), focus and click; close on leave (unless the
 * pointer moves into the card), blur and Escape.
 */
const useHoverCard = (triggerRef: RefObject<HTMLButtonElement | null>) => {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return useMemo(() => {
    const clear = () => window.clearTimeout(timer.current);
    const later = (next: boolean, delay: number) => {
      clear();
      timer.current = window.setTimeout(() => setOpen(next), delay);
    };
    const now = (next: boolean) => {
      clear();
      setOpen(next);
    };
    return {
      open,
      onOpenChange: now,
      trigger: {
        onBlur: () => later(false, CLOSE_DELAY_MS),
        onClick: () => now(true),
        onFocus: () => now(true),
        onPointerEnter: (event: PointerEvent<HTMLElement>) => {
          if (isMouse(event)) {
            later(true, OPEN_DELAY_MS);
          }
        },
        onPointerLeave: (event: PointerEvent<HTMLElement>) => {
          if (isMouse(event)) {
            later(false, CLOSE_DELAY_MS);
          }
        },
      },
      content: {
        onPointerEnter: clear,
        onPointerLeave: (event: PointerEvent<HTMLElement>) => {
          if (isMouse(event)) {
            later(false, CLOSE_DELAY_MS);
          }
        },
        // A click on the ring itself keeps it open (the ring opens it).
        onInteractOutside: (event: Event) => {
          if (
            event.target instanceof Node &&
            triggerRef.current?.contains(event.target)
          ) {
            event.preventDefault();
          }
        },
      },
    };
  }, [open, triggerRef]);
};

interface ContextRingProps {
  className?: string;
  usage: ContextUsage;
}

const ringRatio = (usage: ContextUsage): { limit: number; used: number } => {
  const { breakdown, detail } = usage;
  if (detail) {
    return { limit: detail.contextWindow, used: detail.totalTokens };
  }
  return {
    limit: usage.limit,
    used:
      usage.used ?? breakdown.system + breakdown.conversation + breakdown.files,
  };
};

export const ContextRing = ({ className, usage }: ContextRingProps) => {
  const { detail, model } = usage;
  const heading = usage.heading ?? "Context";
  const { limit, used } = ringRatio(usage);
  const ratio = limit > 0 ? Math.min(1, used / limit) : 0;
  const percent = Math.round(ratio * 100);
  const unit = usage.unit === "chars" && !detail ? " chars" : "";
  const approx = detail?.estimated ? "≈" : "";
  const summary = `${approx}${formatTokens(used)} / ${formatTokens(limit)}${unit} · ${percent}%`;
  const modelName = modelNames.get(model) ?? model;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const card = useHoverCard(triggerRef);
  const contentId = useId();
  const note = detail
    ? `Last request${detail.estimated ? ", estimated with pi-ai" : "; split estimated with pi-ai, total from the provider"}.`
    : (usage.note ?? DEFAULT_NOTE);

  return (
    <Popover onOpenChange={card.onOpenChange} open={card.open}>
      <PopoverAnchor asChild>
        <button
          aria-controls={card.open ? contentId : undefined}
          aria-expanded={card.open}
          aria-haspopup="dialog"
          aria-label={`${heading} used: ${summary}`}
          className={cn(
            "hover:bg-surface-3 grid size-6.5 shrink-0 place-items-center rounded-full outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
            toneFor(ratio),
            className
          )}
          data-slot="context-ring"
          ref={triggerRef}
          type="button"
          {...card.trigger}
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
      </PopoverAnchor>
      <PopoverContent
        align="end"
        aria-label={`${heading} usage`}
        className={cn(
          "max-h-[min(560px,80vh)] rounded-xl p-3 text-left text-sm leading-normal font-normal text-pretty",
          detail ? "w-80" : "w-64"
        )}
        data-slot="context-card"
        id={contentId}
        // Focus stays on the ring: the card reads along, Escape closes it.
        onCloseAutoFocus={keepFocus}
        onOpenAutoFocus={keepFocus}
        side="top"
        {...card.content}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium">{heading}</span>
          <span
            className={cn("font-mono text-xs tabular-nums", toneFor(ratio))}
            data-slot="context-total"
          >
            {summary}
          </span>
        </div>
        {detail ? (
          <div className="mt-2">
            <ContextBreakdown detail={detail} />
          </div>
        ) : (
          <LegacyBreakdown limit={limit} usage={usage} />
        )}
        <div className="border-divider mt-2.5 flex flex-col gap-0.5 border-t pt-2 text-xs">
          <span className="text-fg-2">
            Model <span className="text-foreground">{modelName}</span>
          </span>
          <span className="text-fg-3">{note}</span>
        </div>
      </PopoverContent>
    </Popover>
  );
};
