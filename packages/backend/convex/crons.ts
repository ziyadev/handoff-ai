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

// Typing presence rows nobody touched for 10 minutes (threadPresence.ts).
crons.interval(
  "typing presence sweep",
  { minutes: 30 },
  internal.threadPresence.sweep,
  {}
);

// Audit log rows older than 90 days (auditLog.ts).
crons.interval(
  "audit log retention",
  { hours: 6 },
  internal.auditLog.sweep,
  {}
);

export default crons;
