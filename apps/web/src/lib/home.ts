import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

// Home dashboard reads (api.home.*), any member can run them. View types
// come from homeModel.ts.

export type { Pulse } from "@handoff/backend/convex/homeModel";

const DAY_MS = 24 * 60 * 60 * 1000;
/** "Last 7 days" = today plus the six days before it. */
const PULSE_DAYS = 7;

/**
 * Local midnight six days ago. Rounded to the day so the Convex
 * subscription keeps the same args until the page is reloaded.
 */
export const pulseWindowStart = (now: number = Date.now()): number => {
  const start = new Date(now - (PULSE_DAYS - 1) * DAY_MS);
  start.setHours(0, 0, 0, 0);
  return start.getTime();
};

/** This UTC month, `YYYY-MM` (the orchestrators' monthly caps reset with it). */
export const currentMonth = (now: number = Date.now()): string =>
  new Date(now).toISOString().slice(0, 7);

export const pulseQuery = (since: number, month?: string) =>
  convexQuery(api.home.pulse, month ? { since, month } : { since });

/** The "This week" numbers (and this month's budget) for the active workspace. */
export const usePulse = () => {
  const [since] = useState(pulseWindowStart);
  const [month] = useState(currentMonth);
  return useQuery(pulseQuery(since, month));
};
