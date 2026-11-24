import { Badge } from "#/components/ui/badge.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type {
  RoutinePauseReason,
  RoutineRunViewStatus,
  RoutineStatus,
} from "#/lib/routines.ts";
import {
  pauseReasonText,
  routineStatusLabel,
  runStatusLabel,
} from "#/lib/routines.ts";

type BadgeTone = "default" | "green" | "amber" | "red";

const statusTone: Record<RoutineStatus, BadgeTone> = {
  active: "green",
  paused: "default",
  error: "red",
};

const runTone: Record<RoutineRunViewStatus, BadgeTone> = {
  running: "amber",
  succeeded: "green",
  failed: "red",
  cancelled: "default",
  skipped: "default",
};

/** Active / Paused / Error pill (DESIGN.md 5.9); the pause reason in a tooltip. */
export const RoutineStatusBadge = ({
  status,
  pauseReason,
}: {
  pauseReason?: RoutinePauseReason;
  status: RoutineStatus;
}) => {
  const badge = (
    <Badge variant={statusTone[status]}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {routineStatusLabel[status]}
    </Badge>
  );
  if (!pauseReason || status === "active") {
    return badge;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`${routineStatusLabel[status]}: ${pauseReasonText[pauseReason]}`}
          className="rounded-pill outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          type="button"
        >
          {badge}
        </button>
      </TooltipTrigger>
      <TooltipContent>{pauseReasonText[pauseReason]}</TooltipContent>
    </Tooltip>
  );
};

/** A run's status pill: Running / Succeeded / Failed / Cancelled / Skipped. */
export const RunStatusBadge = ({
  status,
}: {
  status: RoutineRunViewStatus;
}) => (
  <Badge variant={runTone[status]}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
    {runStatusLabel[status]}
  </Badge>
);
