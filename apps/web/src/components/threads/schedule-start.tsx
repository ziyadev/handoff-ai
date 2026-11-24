import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { Clock01Icon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import {
  formatDateTimeValue,
  formatDateValue,
  formatTimeValue,
  useDateFormatKey,
} from "#/lib/format-date.ts";
import { useScheduleThreadStart, useSetThreadStatus } from "./thread-writes.ts";

// Scheduled start: a backlog thread moves to todo by itself at a chosen time.
// The backend accepts a time between a minute and a year from now.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MAX_AHEAD_DAYS = 365;
const MORNING_HOUR = 9;
const MONDAY = 1;
const DAYS_PER_WEEK = 7;
const TWO_DIGITS = 2;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const pad = (value: number) => String(value).padStart(TWO_DIGITS, "0");

/** The `datetime-local` value ("2026-11-24T09:00") for an epoch, in local time. */
const toLocalInput = (epoch: number): string => {
  const date = new Date(epoch);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const atMorning = (from: number, daysAhead: number): number => {
  const date = new Date(from);
  date.setDate(date.getDate() + daysAhead);
  date.setHours(MORNING_HOUR, 0, 0, 0);
  return date.getTime();
};

const daysUntilMonday = (from: number): number => {
  const day = new Date(from).getDay();
  const ahead = (MONDAY - day + DAYS_PER_WEEK) % DAYS_PER_WEEK;
  return ahead === 0 ? DAYS_PER_WEEK : ahead;
};

const startOfDay = (epoch: number): number => {
  const date = new Date(epoch);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

/** "today 09:00", "tomorrow 09:00", "Tue 09:00" within the week, else "Dec 3, 09:00". */
export const formatScheduledStart = (
  at: number,
  now: number = Date.now()
): string => {
  const time = formatTimeValue(at);
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY_MS);
  if (days === 0) {
    return `today ${time}`;
  }
  if (days === 1) {
    return `tomorrow ${time}`;
  }
  if (days > 1 && days < DAYS_PER_WEEK) {
    return `${WEEKDAYS[new Date(at).getDay()]} ${time}`;
  }
  const withYear = new Date(at).getFullYear() !== new Date(now).getFullYear();
  return `${formatDateValue(at, { withYear })}, ${time}`;
};

/** Re-renders (and recomputes the label) when the date or time style changes. */
const useScheduledLabel = (at: number): string => {
  const key = useDateFormatKey();
  // biome-ignore lint/correctness/useExhaustiveDependencies: key is the trigger
  return useMemo(() => formatScheduledStart(at), [at, key]);
};

const timeZoneName = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "your local time";
  }
};

/** Why `at` can't be scheduled, or undefined when it can. */
const validate = (at: number, now: number): string | undefined => {
  if (Number.isNaN(at)) {
    return "Pick a date and time.";
  }
  if (at < now + MINUTE_MS) {
    return "Pick a time at least a minute from now.";
  }
  if (at > now + MAX_AHEAD_DAYS * DAY_MS) {
    return "Pick a time within the next year.";
  }
};

/** Clock icon and "Starts Tue 09:00"; the tooltip has the full date and time. */
export const ScheduledStartBadge = ({
  at,
  className = "",
}: {
  at: number;
  className?: string;
}) => {
  const label = useScheduledLabel(at);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={`text-fg-2 inline-flex items-center gap-1 text-xs whitespace-nowrap ${className}`}
        >
          <Icon aria-hidden="true" className="size-3" icon={Clock01Icon} />
          Starts {label}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        Starts {formatDateTimeValue(at, { withYear: true })}
      </TooltipContent>
    </Tooltip>
  );
};

const QUICK_PILL_CLASS =
  "bg-surface-2 text-fg-2 hover:bg-surface-3 hover:text-foreground rounded-pill inline-flex h-6 items-center px-[9px] text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]";

const QuickPick = ({
  at,
  label,
  onPick,
}: {
  at: number;
  label: string;
  onPick: (at: number) => void;
}) => {
  const pick = useCallback(() => onPick(at), [at, onPick]);
  return (
    <button className={QUICK_PILL_CLASS} onClick={pick} type="button">
      {label}
    </button>
  );
};

interface SchedulePanelProps {
  confirmLabel?: string;
  /** Prefilled time (reschedule). */
  initial?: number;
  onCancel: () => void;
  /** Resolves true when the time was accepted (the panel then stays closed). */
  onConfirm: (at: number) => Promise<boolean | undefined>;
}

/** The picker body: quick picks, a datetime-local input, validation, confirm. */
export const SchedulePanel = ({
  confirmLabel = "Schedule",
  initial,
  onCancel,
  onConfirm,
}: SchedulePanelProps) => {
  const [value, setValue] = useState(() =>
    toLocalInput(initial ?? atMorning(Date.now(), 1))
  );
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [now] = useState(() => Date.now());
  const zone = useMemo(timeZoneName, []);
  const at = new Date(value).getTime();
  const error = validate(at, Date.now());
  const quick = useMemo(
    () => [
      { label: "In 1 hour", at: now + HOUR_MS },
      {
        label: `Tomorrow ${formatTimeValue(atMorning(now, 1))}`,
        at: atMorning(now, 1),
      },
      {
        label: `Monday ${formatTimeValue(atMorning(now, daysUntilMonday(now)))}`,
        at: atMorning(now, daysUntilMonday(now)),
      },
    ],
    [now]
  );
  const pick = useCallback((epoch: number) => {
    setValue(toLocalInput(epoch));
    setTouched(true);
  }, []);
  const change = useCallback((event: { target: { value: string } }) => {
    setValue(event.target.value);
    setTouched(true);
  }, []);
  const confirm = useCallback(async () => {
    setTouched(true);
    if (busy || validate(new Date(value).getTime(), Date.now())) {
      return;
    }
    setBusy(true);
    try {
      await onConfirm(new Date(value).getTime());
    } finally {
      setBusy(false);
    }
  }, [busy, onConfirm, value]);
  const confirmText = busy ? "Saving…" : confirmLabel;
  const submit = useCallback(() => {
    confirm().catch(() => undefined);
  }, [confirm]);
  const onKeyDown = useCallback(
    (event: { key: string; preventDefault: () => void }) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      }
    },
    [submit]
  );
  return (
    <div className="flex flex-col gap-2.5 p-2.5">
      <p className="text-sm font-medium">Start this thread at</p>
      <div className="flex flex-wrap gap-1.5">
        {quick.map((item) => (
          <QuickPick
            at={item.at}
            key={item.label}
            label={item.label}
            onPick={pick}
          />
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <Input
          aria-invalid={touched && error ? true : undefined}
          aria-label="Start date and time"
          onChange={change}
          onKeyDown={onKeyDown}
          type="datetime-local"
          value={value}
        />
        {touched && error ? (
          <p className="text-red text-xs" role="alert">
            {error}
          </p>
        ) : (
          <p className="text-fg-3 text-xs">Times are in {zone}.</p>
        )}
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button onClick={onCancel} size="sm" type="button" variant="ghost">
          Cancel
        </Button>
        <Button
          disabled={busy || error !== undefined}
          onClick={submit}
          size="sm"
          type="button"
        >
          {confirmText}
        </Button>
      </div>
    </div>
  );
};

/** A button that opens the picker in a popover; `onConfirm` gets epoch ms. */
export const ScheduleStartPicker = ({
  children,
  confirmLabel,
  disabled,
  initial,
  onConfirm,
}: {
  children: ReactNode;
  confirmLabel?: string;
  disabled?: boolean;
  initial?: number;
  onConfirm: (at: number) => Promise<boolean | undefined>;
}) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const confirm = useCallback(
    async (at: number) => {
      const ok = await onConfirm(at);
      if (ok !== false) {
        setOpen(false);
      }
      return ok;
    },
    [onConfirm]
  );
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild disabled={disabled}>
        {children}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[280px]">
        <SchedulePanel
          confirmLabel={confirmLabel}
          initial={initial}
          onCancel={close}
          onConfirm={confirm}
        />
      </PopoverContent>
    </Popover>
  );
};

/** Focus moving elsewhere (a closing menu, the datetime picker) isn't a dismissal. */
const keepOpenOnFocusLoss = (event: Event) => event.preventDefault();

/** Thread header popover state: the pill's menu, or the picker. */
export type ScheduleMode = "closed" | "menu" | "pick";

const MENU_ITEM_CLASS =
  "hover:bg-surface-2 focus-visible:bg-surface-2 flex h-7.5 w-full items-center rounded-md px-2 text-left text-base outline-none transition-colors";

const ScheduleMenu = ({
  onCancelSchedule,
  onReschedule,
  onStartNow,
}: {
  onCancelSchedule: () => void;
  onReschedule: () => void;
  onStartNow: () => void;
}) => (
  <div className="flex flex-col">
    <button className={MENU_ITEM_CLASS} onClick={onReschedule} type="button">
      Reschedule…
    </button>
    <button className={MENU_ITEM_CLASS} onClick={onStartNow} type="button">
      Start now
    </button>
    <button
      className={MENU_ITEM_CLASS}
      onClick={onCancelSchedule}
      type="button"
    >
      Cancel schedule
    </button>
  </div>
);

interface ScheduledStartControlProps {
  /** Epoch ms of the scheduled start, when there is one. */
  at: number | undefined;
  /** Anchor content (the status pill); the popover opens under it. */
  children: ReactNode;
  mode: ScheduleMode;
  onModeChange: (mode: ScheduleMode) => void;
  threadId: Id<"threads"> | undefined;
}

/**
 * The header's "Starts Tue 09:00" pill with Reschedule, Start now and Cancel
 * schedule, plus the picker that the status menu's "Schedule start…" opens.
 */
export const ScheduledStartControl = ({
  at,
  children,
  mode,
  onModeChange,
  threadId,
}: ScheduledStartControlProps) => {
  const { schedule, clear } = useScheduleThreadStart();
  const setStatus = useSetThreadStatus();
  const label = useScheduledLabel(at ?? 0);
  const openChange = useCallback(
    (next: boolean) => onModeChange(next ? "menu" : "closed"),
    [onModeChange]
  );
  const togglePill = useCallback(
    () => onModeChange(mode === "closed" ? "menu" : "closed"),
    [mode, onModeChange]
  );
  const reschedule = useCallback(() => onModeChange("pick"), [onModeChange]);
  const close = useCallback(() => onModeChange("closed"), [onModeChange]);
  const confirm = useCallback(
    async (next: number) => {
      if (!threadId) {
        return false;
      }
      const ok = await schedule(threadId, next);
      if (ok) {
        onModeChange("closed");
      }
      return ok;
    },
    [onModeChange, schedule, threadId]
  );
  const startNow = useCallback(() => {
    onModeChange("closed");
    if (threadId) {
      setStatus(threadId, "todo").catch(() => undefined);
    }
  }, [onModeChange, setStatus, threadId]);
  const cancelSchedule = useCallback(() => {
    onModeChange("closed");
    if (threadId) {
      clear(threadId).catch(() => undefined);
    }
  }, [clear, onModeChange, threadId]);
  return (
    <Popover onOpenChange={openChange} open={mode !== "closed"}>
      <PopoverAnchor asChild>
        <span className="flex items-center gap-3">
          {children}
          {at === undefined ? null : (
            <button
              aria-label={`Starts ${label}. Change or cancel`}
              className="bg-surface-2 text-fg-2 hover:bg-surface-3 rounded-pill inline-flex h-5 items-center gap-[5px] border px-[7px] text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
              onClick={togglePill}
              type="button"
            >
              <Icon aria-hidden="true" className="size-3" icon={Clock01Icon} />
              Starts {label}
            </button>
          )}
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-[280px]"
        onFocusOutside={keepOpenOnFocusLoss}
      >
        {mode === "pick" ? (
          <SchedulePanel
            confirmLabel={at === undefined ? "Schedule" : "Reschedule"}
            initial={at}
            onCancel={close}
            onConfirm={confirm}
          />
        ) : (
          <ScheduleMenu
            onCancelSchedule={cancelSchedule}
            onReschedule={reschedule}
            onStartNow={startNow}
          />
        )}
      </PopoverContent>
    </Popover>
  );
};
