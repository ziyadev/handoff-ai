import { cn } from "cn";
import { formatDateTimeValue, useFormatDate } from "#/lib/format-date.ts";
import { usePreferences } from "#/lib/preferences.ts";
import {
  browserTimeZone,
  formatIn,
  formatInZone,
  weekdayOf,
} from "#/lib/routines.ts";

/**
 * Upcoming run times: the viewer's local time (their date and time format),
 * the routine's own zone when it differs, and how far off each one is.
 */
export const NextRunsList = ({
  runs,
  timezone,
  now,
  className,
  label = "Upcoming runs",
}: {
  className?: string;
  /** Accessible name of the list. */
  label?: string;
  now: number;
  runs: readonly number[];
  timezone: string;
}) => {
  // Re-renders when the date / time format preference changes.
  useFormatDate();
  const { preferences } = usePreferences();
  const hour12 = preferences.timeFormat === "12";
  const showZone = timezone !== browserTimeZone();
  return (
    <ol
      aria-label={label}
      className={cn("overflow-hidden rounded-lg border", className)}
    >
      {runs.map((run) => (
        <li
          className="border-divider flex min-h-8 items-center gap-2 border-t px-3 py-1.5 text-sm first:border-t-0"
          key={run}
        >
          <span className="min-w-0 flex-1 truncate tabular-nums">
            {weekdayOf(run)}, {formatDateTimeValue(run)}
            {showZone ? (
              <span className="text-fg-3 ml-2 text-xs max-sm:hidden">
                {formatInZone(run, timezone, hour12)} {timezone}
              </span>
            ) : null}
          </span>
          <span className="text-fg-3 shrink-0 text-xs tabular-nums">
            {formatIn(run, now)}
          </span>
        </li>
      ))}
    </ol>
  );
};
