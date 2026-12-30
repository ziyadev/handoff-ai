import {
  ArrowRight01Icon,
  Cancel01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useEffect, useId, useState } from "react";
import { Collapse } from "#/components/ui/collapse.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { LivePhase, TurnWork, WorkStep } from "#/lib/thread-types.ts";

// What an orchestrator is doing, step by step (backend orchestratorProgress.ts):
// the live line's "N steps" list while it works, and "Worked for 1m 12s ·
// 6 steps" once its turn is over. Every step comes from a real event (the
// model thinking, a tool starting and ending), never from its own words.
// Both stay folded until someone opens them, like a thinking block: nothing
// ever opens on its own.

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

/**
 * The turns whose steps someone opened (by turnKey), for this page load: a
 * turn stays open while its live row briefly leaves and comes back, and when
 * it folds into "Worked for …" once it's over. Every other turn starts closed.
 */
export const openTurns = new Set<string>();

/** One turn of one agent: who ran it and when it started. */
export const turnKey = (agentKey: string, startedAt: number): string =>
  `${agentKey}:${startedAt}`;

/**
 * An open/closed flag and a stable function that flips it, kept in
 * `remembered` by `key`. It starts closed unless that key was opened before,
 * and follows a new key the same way (a new turn starts closed).
 */
export const useToggle = (
  remembered?: Set<string>,
  key?: string
): [boolean, () => void] => {
  const isRemembered = (at: string | undefined) =>
    at !== undefined && remembered?.has(at) === true;
  const [state, setState] = useState(() => ({
    key,
    open: isRemembered(key),
  }));
  if (state.key !== key) {
    setState({ key, open: isRemembered(key) });
  }
  const toggle = useCallback(() => {
    setState((current) => {
      if (current.key !== undefined) {
        if (current.open) {
          remembered?.delete(current.key);
        } else {
          remembered?.add(current.key);
        }
      }
      return { key: current.key, open: !current.open };
    });
  }, [remembered]);
  return [state.key === key ? state.open : isRemembered(key), toggle];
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

/** The chevron of a fold: points right, turns down when open. */
export const FoldChevron = ({ open }: { open: boolean }) => (
  <Icon
    aria-hidden
    className={cn(
      "ease-out-quint text-fg-4 size-3 shrink-0 transition-transform duration-200",
      open && "rotate-90"
    )}
    icon={ArrowRight01Icon}
  />
);

/** A quiet one-line button that opens a step list under it. */
export const StepsToggle = ({
  children,
  className,
  controls,
  onToggle,
  open,
}: {
  children: ReactNode;
  className?: string;
  controls: string;
  onToggle: () => void;
  open: boolean;
}) => (
  <button
    aria-controls={controls}
    aria-expanded={open}
    className={cn(
      "text-fg-3 hover:text-fg-2 focus-visible:text-fg-2 -mx-1 inline-flex min-w-0 items-center gap-1.5 rounded-md px-1 text-xs transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
      className
    )}
    data-slot="steps-toggle"
    onClick={onToggle}
    type="button"
  >
    {children}
    <FoldChevron open={open} />
  </button>
);

/**
 * A finished turn, folded: "Worked for 1m 12s · 6 steps" above the reply it
 * led to; a click opens its steps (and keeps them open for this turn only).
 */
export const WorkSummary = ({
  agentKey,
  endedAt,
  work,
}: {
  agentKey: string;
  endedAt: number;
  work: TurnWork;
}) => {
  const [open, toggle] = useToggle(
    openTurns,
    turnKey(agentKey, work.startedAt)
  );
  const listId = useId();
  return (
    <div className="pl-[34px]" data-open={open} data-slot="work-summary">
      <StepsToggle controls={listId} onToggle={toggle} open={open}>
        <span className="truncate tabular-nums">
          {workedFor(work, endedAt)}
        </span>
      </StepsToggle>
      <Collapse id={listId} open={open}>
        <WorkStepList now={endedAt} work={work} />
      </Collapse>
    </div>
  );
};
