import { cn } from "cn";
import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { FRAME_INNER, FRAME_OUTER } from "#/components/site/mock-frame.tsx";
import { ROLES } from "#/components/site/mocks/fixtures.ts";
import { StatusIcon } from "#/components/status-icon.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { PriorityIcon } from "#/components/threads/priority.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { useMediaQuery } from "#/hooks/use-media-query.ts";

// A thread's cost as the app shows it: the thread header with its live
// cost chip (thread-header.tsx, thread-cost.tsx) and the chip's breakdown
// tooltip. While the mock is on screen the
// spend climbs a few cents at a time, as agents report it, then settles.

const PERCENT = 100;
const LEAD_USD = 0.31;
const TESTER_USD = 0.41;
const FIXER_START_USD = 1.12;

/** Spend in cents: $1.84 at rest, then these steps, never past $1.97. */
const START_CENTS = 184;
const MAX_CENTS = 197;
const STEP_CENTS = [2, 1, 3, 2, 1, 3, 2] as const;
const TICK_MS = 2400;

const motionReduced = () =>
  document.documentElement.dataset.motion === "reduce";

/**
 * The thread total in cents. Ticks only while `ref` is on screen and the
 * tab is visible; never with reduced motion (it then stays at rest).
 */
const useTickingCost = (ref: RefObject<HTMLElement | null>) => {
  const [step, setStep] = useState(0);
  const prefersReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const finished = step >= STEP_CENTS.length;

  useEffect(() => {
    const node = ref.current;
    if (prefersReduced || finished || !node || motionReduced()) {
      return;
    }
    let timer: ReturnType<typeof setInterval> | undefined;
    let onScreen = false;
    const stop = () => {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const sync = () => {
      if (onScreen && !document.hidden) {
        if (timer === undefined) {
          timer = setInterval(() => setStep((value) => value + 1), TICK_MS);
        }
        return;
      }
      stop();
    };
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? false;
      sync();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      stop();
    };
  }, [finished, prefersReduced, ref]);

  const added = STEP_CENTS.slice(0, step).reduce(
    (sum, cents) => sum + cents,
    0
  );
  return Math.min(START_CENTS + added, MAX_CENTS);
};

interface Spend {
  fixer: number;
  total: number;
}

const spendOf = (cents: number): Spend => {
  const total = cents / PERCENT;
  const delta = total - START_CENTS / PERCENT;
  return {
    total,
    fixer: FIXER_START_USD + delta,
  };
};

const Participants = () => (
  <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 max-sm:hidden">
    <OrchestratorAvatar isLead size={22} />
    <RoleAvatar role={ROLES.fixer} size={22} />
    <RoleAvatar role={ROLES.tester} size={22} />
  </span>
);

const ThreadHeaderMock = ({ spend }: { spend: Spend }) => (
  <div className={FRAME_OUTER}>
    <div
      className={cn(
        FRAME_INNER,
        "flex flex-col gap-2.5 px-6 pt-5 pb-3.5 max-sm:px-4"
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-fg-3 mb-1 font-mono text-[11px]">HND-244</p>
          <p className="text-xl leading-[1.3] font-semibold tracking-[-0.018em] text-balance">
            Fix OAuth refresh loop on Safari
          </p>
        </div>
        <Participants />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="bg-surface-2 text-fg-2 rounded-pill inline-flex h-5 items-center gap-[5px] border px-[7px] text-xs font-medium whitespace-nowrap">
          <StatusIcon className="size-3" status="progress" />
          In progress
        </span>
        <Badge>
          <PriorityIcon className="size-3" decorative priority="urgent" />
          Urgent
        </Badge>
        <Badge>
          <IntegrationIcon name="sentry" size={12} />
          Sentry
        </Badge>
        <span className="text-fg-2 flex items-center gap-1.5 text-xs">
          <IntegrationIcon name="github" size={12} />
          <span className="font-mono text-[11px]">acme/web</span>
        </span>
        <span className="text-fg-3 bg-surface-2 -mx-1 -my-0.5 flex items-center gap-2 rounded-md px-1 py-0.5 text-xs">
          <span className="tabular-nums">
            <span className="text-fg-2">{formatUsd(spend.total)}</span>
            {" spent"}
          </span>
        </span>
      </div>
    </div>
  </div>
);

interface CostRow {
  label: string;
  role: string;
  usd: number;
  worker: boolean;
}

const Breakdown = ({ spend }: { spend: Spend }) => {
  const rows: CostRow[] = [
    { label: "Handoff", role: "orchestrator", usd: LEAD_USD, worker: false },
    { label: "Fixer", role: "worker", usd: spend.fixer, worker: true },
    { label: "Tester", role: "worker", usd: TESTER_USD, worker: true },
  ];
  return (
    <div className="bg-popover shadow-pop relative z-[1] w-full rounded-xl p-3 text-sm leading-normal">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium">Thread cost</span>
        <span className="text-fg-2 font-mono text-xs tabular-nums">
          {`${formatUsd(spend.total)} spent`}
        </span>
      </div>
      <div className="mt-2 flex flex-col gap-1 text-xs">
        {rows.map((row) => (
          <div className="flex items-center gap-2" key={row.label}>
            <span
              className={cn("min-w-0 flex-1 truncate", row.worker && "pl-3")}
            >
              {row.label}
              <span className="text-fg-3"> · {row.role}</span>
            </span>
            <span className="font-mono tabular-nums">{formatUsd(row.usd)}</span>
            <span className="bg-surface-2 h-1 w-12 shrink-0 overflow-hidden rounded-full">
              <span
                className="bg-fg-3 block h-full rounded-full transition-[width] duration-300"
                style={{ width: `${(row.usd / spend.total) * PERCENT}%` }}
              />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const CostMock = () => {
  const ref = useRef<HTMLDivElement>(null);
  const spend = spendOf(useTickingCost(ref));
  return (
    <figure className="m-0 min-w-0">
      <figcaption className="sr-only">
        A thread header showing $1.84 spent, with the cost split between the
        Handoff orchestrator and its Fixer and Tester agents.
      </figcaption>
      <div
        aria-hidden="true"
        className="flex flex-col gap-3 select-none"
        inert
        ref={ref}
      >
        <ThreadHeaderMock spend={spend} />
        <div className="sm:-mt-7 sm:ml-auto sm:w-1/2 sm:pr-2">
          <Breakdown spend={spend} />
        </div>
      </div>
    </figure>
  );
};
