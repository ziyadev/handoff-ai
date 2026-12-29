import {
  ArrowRight01Icon,
  Cancel01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useEffect, useId, useState } from "react";
import { Icon } from "#/components/ui/icon.tsx";
import type { LivePhase, TurnWork, WorkStep } from "#/lib/thread-types.ts";

// What an orchestrator is doing, step by step (backend orchestratorProgress.ts):
// the live line's "N steps" list while it works, and "Worked for 1m 12s ·
// 6 steps" once its turn is over. Every step comes from a real event (the
// model thinking, a tool starting and ending), never from its own words.

const SECOND_MS = 1000;
const MINUTE_S = 60;
const HOUR_S = 3600;
/** The elapsed clock ticks this often while a turn runs. */
const TICK_MS = 1000;

/** "8s", "1m 12s", "1h 3m". */
export const formatElapsed = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / SECOND_MS));
  if (seconds < MINUTE_S) {
    return `${seconds}s`;
  }
  if (seconds < HOUR_S) {
    const rest = seconds % MINUTE_S;
    const minutes = Math.floor(seconds / MINUTE_S);
    return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
  }
  const minutes = Math.floor((seconds % HOUR_S) / MINUTE_S);
  const hours = Math.floor(seconds / HOUR_S);
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
};

/** "Saving records (3)". */
export const stepText = (step: Pick<WorkStep, "count" | "label">): string =>
  step.count && step.count > 1 ? `${step.label} (${step.count})` : step.label;

/** "1 step", "6 steps". */
export const stepCount = (total: number): string =>
  `${total} ${total === 1 ? "step" : "steps"}`;

/** "Worked for 1m 12s · 6 steps". */
export const workedFor = (work: TurnWork, endedAt: number): string =>
  `Worked for ${formatElapsed(endedAt - work.startedAt)} · ${stepCount(work.total)}`;

/** An open/closed flag and a stable function that flips it (kept in `remembered` by `key`). */
export const useToggle = (
  remembered?: Set<string>,
  key?: string
): [boolean, () => void] => {
  const [open, setOpen] = useState(
    () => key !== undefined && remembered?.has(key) === true
  );
  const toggle = useCallback(() => {
    setOpen((value) => {
      if (key !== undefined) {
        if (value) {
          remembered?.delete(key);
        } else {
          remembered?.add(key);
        }
      }
      return !value;
    });
  }, [key, remembered]);
  return [open, toggle];
};

/** The current time, ticking every TICK_MS while `active`. */
export const useNow = (active: boolean): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) {
      return;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
};

const RunningMark = ({ phase }: { phase: LivePhase }) => (
  <span
    aria-hidden="true"
    className={cn(
      "live-dot size-1.5 shrink-0 rounded-full",
      phase === "tool" ? "bg-brand" : "bg-st-progress"
    )}
  />
);

const StepMark = ({ step }: { step: WorkStep }) => {
  if (step.endedAt === undefined) {
    return <RunningMark phase={step.phase} />;
  }
  if (step.failed) {
    return <Icon aria-hidden className="text-red size-3" icon={Cancel01Icon} />;
  }
  return <Icon aria-hidden className="text-fg-4 size-3" icon={Tick02Icon} />;
};

/** The steps, oldest first; a running one has a pulsing dot and no time yet. */
export const WorkStepList = ({
  now,
  work,
}: {
  now: number;
  work: TurnWork;
}) => {
  const earlier = work.total - work.steps.length;
  return (
    <ol
      className="text-fg-2 flex flex-col gap-0.5 py-1 text-sm"
      data-slot="work-steps"
    >
      {earlier > 0 ? (
        <li className="text-fg-3 pl-5 text-xs">
          {stepCount(earlier)} before these
        </li>
      ) : null}
      {work.steps.map((step) => (
        <li
          className="flex min-h-6 items-center gap-2"
          data-running={step.endedAt === undefined || undefined}
          data-slot="work-step"
          key={`${step.startedAt}:${step.label}`}
        >
          <span className="grid w-3 shrink-0 place-items-center">
            <StepMark step={step} />
          </span>
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              step.endedAt === undefined && "text-foreground"
            )}
          >
            {stepText(step)}
          </span>
          <span className="text-fg-4 shrink-0 text-xs tabular-nums">
            {formatElapsed((step.endedAt ?? now) - step.startedAt)}
          </span>
        </li>
      ))}
    </ol>
  );
};

/** A small toggle that opens a step list under it. */
export const StepsToggle = ({
  children,
  controls,
  onToggle,
  open,
}: {
  children: string;
  controls: string;
  onToggle: () => void;
  open: boolean;
}) => (
  <button
    aria-controls={controls}
    aria-expanded={open}
    className="text-fg-3 hover:text-fg-2 focus-visible:text-fg-2 inline-flex min-w-0 items-center gap-1 rounded-md text-xs transition-colors"
    data-slot="steps-toggle"
    onClick={onToggle}
    type="button"
  >
    <span className="truncate tabular-nums">{children}</span>
    <Icon
      aria-hidden
      className={cn(
        "size-3 shrink-0 transition-transform duration-150",
        open && "rotate-90"
      )}
      icon={ArrowRight01Icon}
    />
  </button>
);

/**
 * A finished turn, folded: "Worked for 1m 12s · 6 steps" above the reply it
 * led to; a click opens its steps.
 */
export const WorkSummary = ({
  endedAt,
  work,
}: {
  endedAt: number;
  work: TurnWork;
}) => {
  const [open, toggle] = useToggle();
  const listId = useId();
  return (
    <div className="pl-[34px]" data-slot="work-summary">
      <StepsToggle controls={listId} onToggle={toggle} open={open}>
        {workedFor(work, endedAt)}
      </StepsToggle>
      {open ? (
        <div id={listId}>
          <WorkStepList now={endedAt} work={work} />
        </div>
      ) : null}
    </div>
  );
};
