import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

// Member profiles (docs/plans/team-launch.md 2.2): query helpers for the
// ownership sheet, Settings > Members and Settings > Profile. The queries
// take `now`, so it is pinned to the minute to keep them cache-stable.

const MINUTE_MS = 60_000;

/** `Date.now()` rounded down to the minute, fixed for the component's life. */
export const useNowMinute = (): number => {
  const [now] = useState(() => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS);
  return now;
};

export const memberProfilesQuery = (now: number) =>
  convexQuery(api.memberProfiles.list, { now });

export const memberProfileQuery = (userId: string | undefined, now: number) =>
  convexQuery(api.memberProfiles.get, userId ? { userId, now } : { now });

export type MemberProfile = NonNullable<
  FunctionReturnType<typeof api.memberProfiles.get>
>;

export type AvailabilityState = MemberProfile["availability"];

export const availabilityLabel: Record<AvailabilityState, string> = {
  available: "Available",
  limited: "Limited",
  away: "Away",
};

/** Away-until as the `YYYY-MM-DD` an `<input type="date">` expects (local). */
export const toDateInput = (epoch: number | undefined): string => {
  if (epoch === undefined) {
    return "";
  }
  const date = new Date(epoch);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
};

const DATE_INPUT = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;

/** Local midnight at the start of the picked day, or null when empty/invalid. */
export const fromDateInput = (value: string): number | null => {
  const parts = DATE_INPUT.exec(value)?.groups;
  if (!parts) {
    return null;
  }
  return new Date(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day)
  ).getTime();
};

const WHITESPACE = /\s+/gu;
const NOT_SLUG = /[^a-z0-9._/-]/gu;

/** Lower-case slug for an area tag ("Billing Core" becomes "billing-core"). */
export const toAreaSlug = (value: string): string =>
  value.trim().toLowerCase().replace(WHITESPACE, "-").replace(NOT_SLUG, "");

export const isValidTimezone = (value: string): boolean => {
  try {
    return Boolean(new Intl.DateTimeFormat(undefined, { timeZone: value }));
  } catch {
    return false;
  }
};
