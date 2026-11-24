import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { DIGEST_CRON } from "./inboxModel";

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

// Routines and scheduled thread starts whose job is overdue, plus routine
// run retention (routines.ts sweep).
crons.interval("schedule sweep", { minutes: 10 }, internal.routines.sweep, {});

// Daily inbox digest email for users who turned it on (inboxDigest.ts).
crons.cron("inbox digest", DIGEST_CRON, internal.inboxDigest.sendDigests, {});

export default crons;
