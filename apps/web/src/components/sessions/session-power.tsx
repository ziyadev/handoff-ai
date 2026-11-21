import { PauseIcon, PlayIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { SessionControl } from "#/lib/sessions.ts";
import { suspendedNote } from "#/lib/sessions.ts";
import { useNow } from "#/lib/signals.ts";

const controlCopy: Record<SessionControl, { label: string; hint: string }> = {
  pause: {
    label: "Pause",
    hint: "Pause and save the workspace",
  },
  start: {
    label: "Start worker",
    hint: "Restart this worker where it left off",
  },
};

/** Runs a toggle handler and reports whether it is still in flight. */
export const usePowerToggle = (run: () => Promise<boolean>) => {
  const [pending, setPending] = useState(false);
  const toggle = useCallback(async () => {
    setPending(true);
    try {
      await run();
    } finally {
      setPending(false);
    }
  }, [run]);
  return { pending, toggle };
};

interface SessionPowerButtonProps {
  control: SessionControl;
  /** Disables the button and shows why in the tooltip. */
  disabledReason?: string;
  /** Name for the accessible label ("Pause Fixer"). */
  name: string;
  onToggle: () => Promise<boolean>;
}

/** Small icon button: Pause a live worker, Start a suspended one. */
export const SessionPowerButton = ({
  control,
  disabledReason,
  name,
  onToggle,
}: SessionPowerButtonProps) => {
  const { pending, toggle } = usePowerToggle(onToggle);
  const { label, hint } = controlCopy[control];
  const Icon = control === "pause" ? PauseIcon : PlayIcon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A disabled button swallows hover; the span keeps the tooltip. */}
        <span className="inline-flex">
          <Button
            aria-label={`${label} ${name}`}
            disabled={pending || disabledReason !== undefined}
            onClick={toggle}
            size="icon-xs"
            variant="ghost"
          >
            <Icon />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{disabledReason ?? hint}</TooltipContent>
    </Tooltip>
  );
};

/** Muted "Paused · workspace saved · 3m" line for a suspended session. */
export const SuspendedNote = ({
  suspended,
}: {
  suspended: { at?: number; reason?: "manual" | "idle" };
}) => {
  const now = useNow();
  return (
    <p className="text-fg-3 shrink-0 border-b px-6 py-2 text-xs max-sm:px-4">
      {suspendedNote(suspended, now)}
    </p>
  );
};

export const powerLabel = (control: SessionControl) =>
  controlCopy[control].label;
