import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { useCallback, useState } from "react";
import { RetentionText } from "#/components/retention-text.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { historyNote, workspaceNote } from "#/lib/retention.ts";
import type { SessionControl, SuspendedInfo } from "#/lib/sessions.ts";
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
  const glyph = control === "pause" ? PauseIcon : PlayIcon;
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
            <Icon icon={glyph} />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{disabledReason ?? hint}</TooltipContent>
    </Tooltip>
  );
};

/** Muted "Paused · workspace saved · 3m" line for a suspended session. */
export const SuspendedNote = ({ suspended }: { suspended: SuspendedInfo }) => {
  const now = useNow();
  const { snapshotExpiresAt } = suspended;
  const expiry =
    snapshotExpiresAt === undefined
      ? null
      : workspaceNote(snapshotExpiresAt, now);
  return (
    <div className="text-fg-3 shrink-0 border-b px-6 py-2 text-xs max-sm:px-4">
      <p>
        {suspendedNote(suspended, now)}
        {expiry ? (
          <>
            {" · "}
            <RetentionText note={expiry} />
          </>
        ) : null}
      </p>
      {suspended.reason === "parked" ? (
        <p className="mt-1">
          Paused because the thread was moved to Backlog. It resumes when the
          thread leaves Backlog.
        </p>
      ) : null}
      {expiry ? (
        <p className="mt-1">
          When it expires, resuming starts from the last pushed branch, so
          unpushed changes and installed dependencies are gone.
        </p>
      ) : null}
    </div>
  );
};

/** Conversation-history expiry; shown only when close or already past. */
export const HistoryExpiryNote = ({ expiresAt }: { expiresAt?: number }) => {
  const now = useNow();
  const note = expiresAt === undefined ? null : historyNote(expiresAt, now);
  if (!note) {
    return null;
  }
  return (
    <p className="shrink-0 border-b px-6 py-2 text-xs max-sm:px-4">
      <RetentionText note={note} />
    </p>
  );
};

export const powerLabel = (control: SessionControl) =>
  controlCopy[control].label;
