import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Signal retention: events after 7 days, closed signals after 90 (signalCleanup.ts).
crons.interval(
  "signal retention",
  { hours: 1 },
  internal.signalCleanup.sweep,
  {}
);

export default crons;
