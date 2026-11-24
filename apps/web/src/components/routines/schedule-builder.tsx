import type { RoutineScheduleKind } from "@handoff/backend/convex/routineSchedule";
import {
  nextRuns,
  ROUTINE_SCHEDULE_KINDS,
  scheduleError,
  WEEKDAY_LABELS,
} from "@handoff/backend/convex/routineSchedule";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import type { ChangeEvent } from "react";
import { useCallback, useId, useMemo } from "react";
import { FormField } from "#/components/agent-roles/edit-sheet.tsx";
import { NextRunsList } from "#/components/routines/next-runs.tsx";
import { TimezoneCombobox } from "#/components/routines/timezone-combobox.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { ScheduleDraft } from "#/lib/routines.ts";
import { PREVIEW_RUNS, scheduleKindLabel, toSchedule } from "#/lib/routines.ts";

// Schedule builder (docs/plans/routines.md 6): a preset kind or a custom
// cron, a timezone, and a client-side "Next runs" preview. Validation is the
// backend's own `scheduleError`, so what passes here passes on save.

/** Monday-first display order of the day toggles. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const MINUTE_STEP = 5;
const MINUTES_PER_HOUR = 60;
const MINUTE_OPTIONS = Array.from(
  { length: MINUTES_PER_HOUR / MINUTE_STEP },
  (_, index) => index * MINUTE_STEP
);
const TWO_DIGITS = 2;

const isKind = (value: string): value is RoutineScheduleKind =>
  ROUTINE_SCHEDULE_KINDS.some((kind) => kind === value);

const minuteLabel = (minute: number) =>
  `:${String(minute).padStart(TWO_DIGITS, "0")}`;

/** The error (null when valid) and next runs of a draft, as of `now`. */
export const useSchedulePreview = (
  draft: ScheduleDraft,
  timezone: string,
  now: number
) =>
  useMemo(() => {
    const schedule = toSchedule(draft);
    const error = scheduleError(schedule, timezone, now);
    return {
      error,
      runs: error ? [] : nextRuns(schedule, timezone, now, PREVIEW_RUNS),
      schedule,
    };
  }, [draft, timezone, now]);

interface ScheduleBuilderProps {
  error: string | null;
  now: number;
  onChange: (draft: ScheduleDraft) => void;
  onTimezoneChange: (timezone: string) => void;
  runs: readonly number[];
  timezone: string;
  value: ScheduleDraft;
}

export const ScheduleBuilder = ({
  value,
  onChange,
  timezone,
  onTimezoneChange,
  error,
  runs,
  now,
}: ScheduleBuilderProps) => {
  const id = useId();
  const update = useCallback(
    (patch: Partial<ScheduleDraft>) => onChange({ ...value, ...patch }),
    [onChange, value]
  );
  const onKind = useCallback(
    (next: string) => {
      if (isKind(next)) {
        update({ kind: next });
      }
    },
    [update]
  );
  const onMinute = useCallback(
    (next: string) => update({ minute: Number(next) }),
    [update]
  );
  const onTime = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      update({ time: event.target.value }),
    [update]
  );
  const onDays = useCallback(
    (next: string[]) => update({ days: next.map(Number) }),
    [update]
  );
  const onCron = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      update({ cron: event.target.value }),
    [update]
  );

  const minutes = MINUTE_OPTIONS.includes(value.minute)
    ? MINUTE_OPTIONS
    : [...MINUTE_OPTIONS, value.minute].sort((a, b) => a - b);
  const hasTime = value.kind !== "hourly" && value.kind !== "custom";
  const errorId = `${id}-error`;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <FormField htmlFor={`${id}-kind`} label="Repeats">
          <Select onValueChange={onKind} value={value.kind}>
            <SelectTrigger className="w-full" id={`${id}-kind`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {ROUTINE_SCHEDULE_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {scheduleKindLabel[kind]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        {value.kind === "hourly" ? (
          <FormField htmlFor={`${id}-minute`} label="At minute">
            <Select onValueChange={onMinute} value={String(value.minute)}>
              <SelectTrigger className="w-full" id={`${id}-minute`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {minutes.map((minute) => (
                  <SelectItem key={minute} value={String(minute)}>
                    {minuteLabel(minute)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        ) : null}
        {hasTime ? (
          <FormField htmlFor={`${id}-time`} label="At">
            <Input
              aria-describedby={error ? errorId : undefined}
              className="tabular-nums"
              id={`${id}-time`}
              onChange={onTime}
              required
              step={60}
              type="time"
              value={value.time}
            />
          </FormField>
        ) : null}
      </div>

      {value.kind === "weekly" ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium" id={`${id}-days`}>
            On
          </p>
          <ToggleGroup
            aria-labelledby={`${id}-days`}
            className="flex-wrap"
            onValueChange={onDays}
            type="multiple"
            value={value.days.map(String)}
          >
            {WEEK_ORDER.map((day) => (
              <ToggleGroupItem key={day} value={String(day)}>
                {WEEKDAY_LABELS[day]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ) : null}

      {value.kind === "custom" ? (
        <FormField
          hint="Minute, hour, day of month, month, day of week. Minimum interval is 1 hour."
          htmlFor={`${id}-cron`}
          label="Cron expression"
        >
          <Input
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            autoComplete="off"
            className="font-mono text-sm"
            id={`${id}-cron`}
            onChange={onCron}
            placeholder="0 9 * * 1-5"
            spellCheck={false}
            value={value.cron}
          />
        </FormField>
      ) : null}

      <FormField htmlFor={`${id}-zone`} label="Timezone">
        <TimezoneCombobox
          id={`${id}-zone`}
          onChange={onTimezoneChange}
          value={timezone}
        />
      </FormField>

      {error ? (
        <p
          className="text-red flex items-center gap-1 text-xs"
          id={errorId}
          role="alert"
        >
          <Icon className="size-3 shrink-0" icon={AlertCircleIcon} />
          {error}
        </p>
      ) : null}

      {runs.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">
            Next runs{" "}
            <span className="text-fg-3 text-xs font-normal">
              in your local time
            </span>
          </p>
          <NextRunsList now={now} runs={runs} timezone={timezone} />
        </div>
      ) : null}
    </div>
  );
};
