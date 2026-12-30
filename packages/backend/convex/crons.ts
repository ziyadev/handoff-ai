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

// Activity timeline rows older than 90 days (activity.ts).
crons.interval("activity retention", { hours: 6 }, internal.activity.sweep, {});

// Routines and scheduled thread starts whose job is overdue, plus routine
// run retention (routines.ts sweep).
crons.interval("schedule sweep", { minutes: 10 }, internal.routines.sweep, {});

// Sessions whose run went quiet or unreachable (sessionWatchdog.ts).
crons.interval(
  "session watchdog",
  { minutes: 2 },
  internal.sessionWatchdog.sweep,
  {}
);

// Open threads that stopped making progress (threadStall.ts).
crons.interval(
  "thread stall sweep",
  { minutes: 15 },
  internal.threadStall.sweep,
  {}
);

// Queued sessions waiting for a run slot (sessionCapacity.ts).
crons.interval(
  "capacity drain",
  { minutes: 1 },
  internal.sessionCapacity.drain,
  {}
);

// Watched PRs polled for review feedback (prFeedback.ts).
crons.interval(
  "pr feedback sweep",
  { minutes: 1 },
  internal.prFeedback.sweep,
  {}
);

// Customer inbox accounts that are due a poll for new messages, at most
// 25 per run, each backing off on failures (customerInbox.ts sweep).
crons.interval(
  "customer inbox sync",
  { minutes: 1 },
  internal.customerInbox.sweep,
  {}
);

// Daily inbox digest email for users who turned it on (inboxDigest.ts).
crons.cron("inbox digest", DIGEST_CRON, internal.inboxDigest.sendDigests, {});

export default crons;
