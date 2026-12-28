import { useEffect, useMemo, useSyncExternalStore } from "react";
import { baseLanguage, useLanguageSync } from "#/lib/language.ts";
import type { DateFormat, TimeFormat } from "#/lib/preferences.ts";
import { defaultPreferences, usePreferences } from "#/lib/preferences.ts";

// One place that turns timestamps into the user's chosen date and time style
// (Settings > Preferences > Date & time). Relative labels ("3m ago") stay
// relative; this is for absolute dates and clock times.
//
// The chosen style lives in a tiny module store so plain helpers (timeline
// rows, list view-models) can format without being components. `useDateFormatSync`
// (mounted once in the app shell) feeds it from the saved preferences, and
// `useDateFormatKey` lets memoised view-models recompute when it changes.
// In another app language than English (lib/language.ts), month names and
// clock times are that language's ("1 أكتوبر", "14:30"); numeric date
// styles stay as picked.

interface DateTimeStyle {
  dateFormat: DateFormat;
  /** The app language; English when absent. */
  language?: string;
  timeFormat: TimeFormat;
}

let current: DateTimeStyle = {
  dateFormat: defaultPreferences.dateFormat,
  timeFormat: defaultPreferences.timeFormat,
};

const ENGLISH = "en";
const formatters = new Map<string, Intl.DateTimeFormat>();

/** A cached formatter for a language other than English; none for English. */
const localFormat = (
  language: string | undefined,
  key: string,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat | undefined => {
  if (!language || baseLanguage(language) === ENGLISH) {
    return;
  }
  const id = `${language}|${key}`;
  let format = formatters.get(id);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat(language, options);
    } catch {
      return;
    }
    formatters.set(id, format);
  }
  return format;
};
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const setStyle = (next: DateTimeStyle) => {
  if (
    next.dateFormat === current.dateFormat &&
    next.timeFormat === current.timeFormat &&
    next.language === current.language
  ) {
    return;
  }
  current = next;
  for (const listener of listeners) {
    listener();
  }
};

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const NOON = 12;
const TWO_DIGITS = 2;

const pad = (value: number) => String(value).padStart(TWO_DIGITS, "0");

/** "Oct 1", "1/10", "10/1" or "2026-10-01"; `withYear` adds the year. */
export const formatDateValue = (
  epoch: number,
  { withYear = false }: { withYear?: boolean } = {},
  style: DateTimeStyle = current
): string => {
  const date = new Date(epoch);
  const day = date.getDate();
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  switch (style.dateFormat) {
    case "yyyy-MM-dd":
      return `${year}-${pad(month)}-${pad(day)}`;
    case "d/M":
      return withYear ? `${day}/${month}/${year}` : `${day}/${month}`;
    case "M/d":
      return withYear ? `${month}/${day}/${year}` : `${month}/${day}`;
    default: {
      const local = localFormat(
        style.language,
        withYear ? "date-year" : "date",
        withYear
          ? { month: "short", day: "numeric", year: "numeric" }
          : { month: "short", day: "numeric" }
      );
      if (local) {
        return local.format(date);
      }
      return withYear
        ? `${MONTHS[month - 1]} ${day}, ${year}`
        : `${MONTHS[month - 1]} ${day}`;
    }
  }
};

/** "2:30 PM" or "14:30". */
export const formatTimeValue = (
  epoch: number,
  style: DateTimeStyle = current
): string => {
  const date = new Date(epoch);
  const local = localFormat(style.language, `time-${style.timeFormat}`, {
    hour: "numeric",
    minute: "2-digit",
    hour12: style.timeFormat === "12",
  });
  if (local) {
    return local.format(date);
  }
  const hours = date.getHours();
  const minutes = pad(date.getMinutes());
  if (style.timeFormat === "24") {
    return `${pad(hours)}:${minutes}`;
  }
  const hour12 = hours % NOON === 0 ? NOON : hours % NOON;
  return `${hour12}:${minutes} ${hours < NOON ? "AM" : "PM"}`;
};

/** "Nov 21, 2:30 PM". */
export const formatDateTimeValue = (
  epoch: number,
  options: { withYear?: boolean } = {}
): string => `${formatDateValue(epoch, options)}, ${formatTimeValue(epoch)}`;

/** Mirrors the saved preferences into the store. Mount once, in the shell. */
export const useDateFormatSync = () => {
  const { preferences } = usePreferences();
  const { dateFormat, timeFormat } = preferences;
  const language = useLanguageSync();
  useEffect(() => {
    setStyle({ dateFormat, language, timeFormat });
  }, [dateFormat, language, timeFormat]);
};

const getStyle = () => current;

/** Changes whenever the style does; add it to the deps of memoised labels. */
export const useDateFormatKey = (): string => {
  const style = useSyncExternalStore(subscribe, getStyle, getStyle);
  return `${style.dateFormat}|${style.timeFormat}|${style.language ?? ""}`;
};

/** Date and time formatters bound to the user's preferences. */
export const useFormatDate = () => {
  const key = useDateFormatKey();
  // `key` re-creates the formatters (and so re-renders memoised consumers).
  // biome-ignore lint/correctness/useExhaustiveDependencies: key is the trigger
  return useMemo(
    () => ({
      date: formatDateValue,
      dateTime: formatDateTimeValue,
      time: (epoch: number) => formatTimeValue(epoch),
    }),
    [key]
  );
};
