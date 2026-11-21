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

export const pulseQuery = (since: number) =>
  convexQuery(api.home.pulse, { since });

/** The "This week" numbers for the active workspace. */
export const usePulse = () => {
  const [since] = useState(pulseWindowStart);
  return useQuery(pulseQuery(since));
};
