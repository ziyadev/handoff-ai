# Routines and scheduled thread start

Two features:

1. **Routines**: saved, scheduled agent runs. A routine fires on a schedule or through "Run now". Each fire opens a new thread whose source is `routine`. The thread runs on the owner's Claude subscription.
2. **Scheduled start**: a backlog thread can be given a time. At that time it moves from backlog to todo through the normal `moveThreadStatus` path.

## 1. Schedule library and shared module

- `croner@^11`, added to `packages/backend` only. It is pure JS and does timezones through `Intl`, which Convex V8 already uses.
  - Usage: `new Cron(expr, { timezone, mode: "5-part" })` with no callback, then `.nextRuns(n, from)`.
  - Leave `domAndDow` at its default, which is classic OR semantics.
- `packages/backend/convex/routineSchedule.ts` is pure and imports only `croner` and `convex/values`. The web imports it as `@handoff/backend/convex/routineSchedule`, the way it already imports `containerSizes`.
- Descriptions are hand-rolled: "Every hour at :15", "Daily at 09:00", "Weekdays at 09:00", "Mon, Wed, Fri at 09:00", "Custom: `0 9 1 * *`", each followed by the timezone in parentheses, e.g. "Weekdays at 09:00 (Europe/Paris)". Weekly days list Monday first; all 7 days reads "Daily", Mon-Fri reads "Weekdays".
- The 1-hour minimum gap is checked for custom crons only (presets can't go below it; DST repeats are fine).
- Also exported: `RoutineScheduleKind`, `ROUTINE_SCHEDULE_KINDS`, `WEEKDAY_LABELS` (0=Sun), `CUSTOM_CRON_MAX = 100`.

```ts
export type RoutineSchedule =
  | { kind: "hourly"; minute: number }
  | { kind: "daily"; hour: number; minute: number }
  | { kind: "weekdays"; hour: number; minute: number }
  | { kind: "weekly"; days: number[]; hour: number; minute: number } // 0=Sun..6; 1-7 unique days
  | { kind: "custom"; cron: string };
export const routineScheduleValidator; // v.union(...)
export const MIN_INTERVAL_MS = 3_600_000;
export const toCron: (s: RoutineSchedule) => string;
export const isTimeZone: (tz: string) => boolean;
/** null when valid. Custom: exactly 5 fields, only [0-9*,/-] (no names, no @nicknames, no L/W/#/?).
 *  It must produce a next run, and the smallest gap over the next 50 runs must be >= 1h. */
export const scheduleError: (s: RoutineSchedule, timezone: string, now: number) => string | null;
export const nextRuns: (s: RoutineSchedule, timezone: string, from: number, count: number) => number[];
export const describeSchedule: (s: RoutineSchedule, timezone: string) => string;
```

## 2. Schema

```ts
// routineModel.ts (validators, constants) -> schema.ts
routines: {
  organizationId: string, name: string /*<=80*/, prompt: string /*<=BRIEF_MAX*/,
  repositoryId?: Id<"repositories">, orchestratorId?: Id<"orchestrators">,
  priority?: storedPriority, permissionMode?: PermissionMode,
  ownerUserId: string, schedule: RoutineSchedule, timezone: string,
  status: "active" | "paused" | "error",
  pauseReason?: "manual" | "owner_removed" | "owner_lost_permission" | "failures" | "schedule_invalid",
  overlap: "skip" | "allow",
  nextRunAt?: number, nextRunJobId?: Id<"_scheduled_functions">,
  lastRunAt?: number, consecutiveFailures: number,
  failuresResetAt?: number, // last resume: failed runs fired before it (or before the newest success) don't count
  runCount: number,
  createdAt: number, updatedAt: number }
  .index("by_organizationId_and_createdAt").index("by_organizationId_and_ownerUserId")
  .index("by_status_and_nextRunAt", ["status", "nextRunAt"])

routineRuns: {
  routineId, organizationId, trigger: "schedule" | "manual", scheduledFor?: number, firedAt: number,
  status: "started" | "succeeded" | "failed" | "cancelled" | "skipped",
  threadId?: Id<"threads">, // for a skipped run, the thread that blocked it
  reason?: "previous_run_open" | "too_many_open" | "over_budget" | "start_error", error?: string /*<=300*/,
  triggeredBy?: string, endedAt?: number }
  .index("by_routineId_and_firedAt").index("by_routineId_and_status").index("by_firedAt")

// new threadFields, all optional (no migration needed)
scheduledStartAt?: number, scheduledStartBy?: string, scheduledStartJobId?: Id<"_scheduled_functions">
// threads.index("by_scheduledStartAt", ["scheduledStartAt"])
// threadSourceKindValidator gains v.literal("routine"); the thread source validator gains routineId?: Id<"routines">
// list row and board card validators gain scheduledStartAt?: number
```

Constants: `MAX_ROUTINES = 50` per workspace, `FAILURE_LIMIT = 3`, and `ROUTINE_RUN_RETENTION_DAYS = 90` in `retention.ts`.

## 3. API contract

**Auth.** No new capability is added.

- Read: any member.
- Create: needs `thread:create`, and the creator becomes the owner.
- `update`, `runNow` and resume: owner only, because the run uses the owner's subscription.
- Pause and remove: the owner, or anyone with `agent:manage`.
- `takeOver`: needs `agent:manage` and `thread:create`, and the caller becomes the owner.
- Setting `bypassPermissions` also needs `requirePermissionModeSetter`.

**Rate limits.**

- `routineWrite`: 60 per hour, capacity 20, per user and workspace.
- `routineRunNow`: 10 per hour, capacity 3, per routine.
- Thread schedule mutations use the existing `threadWrite` bucket.

```ts
// convex/routines.ts — public
type RoutineRow = Doc<"routines"> minus nextRunJobId & {
  ownerName: string; // "Former member" when the owner left
  repoFullName?: string; orchestratorName?: string;
  canEdit: boolean;     // viewer is the owner and has thread:create (edit, run now, resume)
  canManage: boolean;   // viewer is the owner or has agent:manage (pause, remove)
  canTakeOver: boolean; // viewer is not the owner and has agent:manage + thread:create
  lastRun: RunRow | null };
type RunRow = { _id; trigger; scheduledFor?; firedAt; endedAt?;
  status: "running" | "succeeded" | "failed" | "cancelled" | "skipped"; // worked out live from the thread
  reason?; error?; thread?: { _id; key: string; title: string; status: ThreadStatus } };

list:   query({}) => RoutineRow[]
get:    query({ routineId }) => RoutineRow | null
runs:   query({ routineId, paginationOpts }) => PaginationResult<RunRow>
// priority args take ThreadPriority ("none" = unset / clears it); stored as storedPriority
create: mutation({ name, prompt, repositoryId?, orchestratorId?, priority?, permissionMode?,
                   schedule, timezone, overlap?, enabled? }) => { routineId }
update: mutation({ routineId, name?, prompt?, repositoryId?: Id|null, orchestratorId?: Id|null,
                   priority?, permissionMode?: PermissionMode|null, schedule?, timezone?, overlap? }) => null
setEnabled: mutation({ routineId, enabled }) => null   // enabling resets consecutiveFailures
takeOver:   mutation({ routineId }) => null
remove:     mutation({ routineId }) => null             // cancels the job; deletes runs in batches
runNow:     mutation({ routineId }) => { threadId, key } // works in any status; ignores the overlap setting

// internal
fire({ routineId, scheduledFor }); startRun({ routineId, trigger, scheduledFor?, triggeredBy? }) => { threadId, key }
sweep({}) // cron every 10 min; only schedules jobs: fire / fireScheduledStart per overdue item, pruneRuns({}) when runs expired
pruneRuns({}); deleteRunsBatch({ routineId }) // 200 per batch, self-rescheduling
// routineCleanup.ts: pauseMemberRoutines(ctx, orgId, userId), deleteWorkspaceRoutines(ctx, orgId)

// convex/threads.ts
create: += startAt?: number   // forces backlog, then schedules; rejected together with a specialist pick
scheduleStart({ threadId, at }) => null   // backlog threads only; also reschedules
clearScheduledStart({ threadId }) => null
// "Start now" is the existing setStatus(todo), which clears the schedule
fireScheduledStart({ threadId, at })      // internal; the move runs in startOnSchedule({ threadId, userId }) (internal subtransaction)
// threads.get's `thread` omits scheduledStartJobId (scheduledStartAt / scheduledStartBy stay)
```

`at` must be between now + 1 minute and now + 365 days. Scheduling and cancelling post timeline events.

## 4. Fire algorithm

`fire({ routineId, scheduledFor })` runs these steps in order:

1. **Check the fire is current.** Return unless `status === "active"` and `nextRunAt === scheduledFor`. This makes the fire idempotent.
2. **Check the owner.** The owner must still be a member and have `thread:create`, plus `agent:manage` if the routine uses bypass mode. If any check fails, pause with the matching reason, clear `nextRunAt` and return.
3. **Settle earlier runs lazily.** Look at up to 20 runs still marked `started` and read their threads:
   - `done` becomes `succeeded` and resets the failure count to 0.
   - `failed` becomes `failed` and adds one to the failure count.
   - `cancelled`, or a deleted thread, becomes `cancelled`.
4. **Stop after repeated failures.** If `consecutiveFailures >= 3`, set the status to `error` with reason `failures` and return.
5. **Schedule the next run before doing any work.** Compute `next = nextRuns(..., Date.now(), 1)[0]`, never from `scheduledFor`, so missed runs are not backfilled. Patch `nextRunAt` and `nextRunJobId = runAt(next, fire, ...)`.
5a. **Late fires (the computer was off or asleep).** A fire more than `LATE_RUN_MS` (15 minutes) past its slot is late. When the next slot is nearer than `MISSED_RUN_NEXT_SHARE` (a tenth) of the gap between slots, record a `skipped` run with reason `missed` and let the next slot run (waking at 6:58 runs the 7:00 once, not twice). Otherwise the late fire runs once, and its brief ends with when it was due and when it started, so the agent reads "this morning" from the slot.
6. **Overlap.** If `overlap === "skip"` and a `started` run still exists, record a `skipped` run with reason `previous_run_open` and the thread that blocked it.
7. **Budget.** If the lead's monthly cap is reached, record a `skipped` run with reason `over_budget`.
8. **Start the run.** Wrap `ctx.runMutation(internal.routines.startRun)` in try/catch. On error, record a `failed` run with reason `start_error`, add one to the failure count and re-check step 4.

**`startRun`** calls `createManualThread(ctx, { organizationId, userId: ownerUserId }, { title, brief: prompt, repositoryId, orchestratorId, priority, permissionMode, status: "todo", source: { kind: "routine", label: name, routineId } })`. It then inserts a `started` run and patches `lastRunAt` and `runCount`. The title is the routine name plus the local date.

**Edit, pause and delete** cancel the job with `ctx.scheduler.cancel(nextRunJobId)`, then recompute or clear `nextRunAt`.

**`sweep`** runs every 10 minutes:

- It re-fires up to 50 active routines whose `nextRunAt < now - 2min`.
- It does the same for overdue `scheduledStartAt` threads.
- It deletes runs older than 90 days.

**`fireScheduledStart({ threadId, at })`**:

- It does nothing unless the thread exists, is in backlog, and has `scheduledStartAt === at`.
- If the person who scheduled it is no longer a member with `thread:create`, it clears the fields and posts "scheduled start skipped".
- Otherwise it clears the fields, posts "started on schedule", and calls `moveThreadStatus(ctx, { organizationId, userId: scheduledStartBy }, thread, "todo")`.

## 5. Changes to existing code (backend)

- `createManualThread` takes an optional `source`, defaulting to manual. The public `create` validator doesn't expose it.
- `threadOps.setThreadStatus` clears the three scheduled-start fields and cancels the job when a thread leaves backlog. This is the single place every status change passes through.
- `workspaces.ts`: `memberRemoved` calls `pauseMemberRoutines`, and `deleteWorkspaceData` calls `deleteWorkspaceRoutines`.
- `crons.ts`: add the 10-minute `schedule sweep`.
- `ratelimits.ts`: add the two new buckets.
- `handoffTools/index.ts`: add the routine mutations and the thread schedule mutations to `EXCLUDED`, since they are UI-only in v1.
- `tests/handoff-tools-registry.test.ts`: add `"routines"` to `ADMIN_MODULES`.

### Implementation notes (backend as built)

- Scheduled-start helpers live in `threadSchedule.ts` (`scheduleThreadStart`, `clearThreadSchedule`, `clearScheduleOnLeavingBacklog`), shared by `threads.ts` and `threadOps.ts`. `threadOps.moveToProgress` (a worker reopening a thread) also clears the schedule, besides `setThreadStatus`.
- Timeline events use kind `status`: "scheduled the thread to start Tue, Nov 25, 09:00 UTC", "rescheduled the start for ...", "cancelled the scheduled start", "started the thread on schedule" (then the usual "moved the thread to Todo"), and with no actor ("Handoff ...") "skipped the scheduled start: the member who scheduled it can no longer start threads".
- `fireScheduledStart` with a matching `at` on a thread that already left backlog just clears the leftover fields, so the sweep never loops on it.
- Run threads are titled `<name> · <Mon D>` (date in the routine's timezone), created by the owner (`createdBy` and `actingUserId` = owner).
- The budget skip checks the lead and, when set, the routine's own orchestrator. "Run now" is not budget-checked (the orchestrator's own cap still gates its delegations).
- Pausing an already paused routine is a no-op; pausing one in `error` makes it `paused`/`manual`. Take over keeps the current status (a paused routine stays paused until the new owner resumes it).
- Removing a routine (or a workspace) deletes the routine at once and its runs through `deleteRunsBatch` (200 per batch).
- Robustness (review fixes): when the schedule yields no next run (create, edit, resume or a fire) the routine goes to `error` / `schedule_invalid` instead of staying active with nothing scheduled. Settling reads `started` runs newest first (MAX_SETTLE_RUNS = 20). With overlap `allow`, a fire is skipped (`too_many_open`) while MAX_OPEN_RUNS = 3 runs are open; skips never count as failures. Failed runs in a row are recounted each fire from failed runs fired after max(`failuresResetAt`, newest succeeded run). Editing the schedule while a fire is due (`nextRunAt <= now`) keeps that fire, which then computes the next slot from the new schedule. Resume doesn't re-check the stored schedule's min gap. A scheduled start whose move throws is rolled back in its subtransaction; the schedule is cleared and "Handoff couldn't start the thread on schedule: ..." is posted.
- Error messages are `ConvexError({ code, message })` like thread errors (`invalid`, `forbidden`, `not_found`, `limit`, `rate_limited`).

### Inbox notifications (routineNotify.ts)

- Inbox kind `routine` (a STANDING kind, governed by the `notifyRunFailures` toggle). Its rows have no `threadId`; they carry `routineId`. `inboxItems` gains `threadId?` (now optional), `routineId?` and the index `by_routineId_and_userId`.
- `inbox.list` view: for `routine` rows `thread` is unset and `routine: { _id, name }` is set. `detail` is `{ kind: "routine", status: RoutineStatus | null (null once removed), pauseReason? }` and the actor is the system ("Handoff"). `inbox.counts.byKind` gains `routine`.
- Who hears (one open row per recipient and routine, refreshed in place and unread again):
  - `failures` (3 failed runs in a row, start errors included): the owner. Title "Routine <name> stopped after 3 failed runs", preview "Last error: ...".
  - `schedule_invalid` (from a fire): the owner. "Routine <name> can't compute its next run".
  - `owner_lost_permission` (from a fire): the owner. "Routine <name> paused: you can no longer run it".
  - `owner_removed` (member removal, for routines that were active or errored): members with `agent:manage`, workspace owners first, at most 10, never the departed owner. "Routine <name> paused: its owner left the workspace".
- Never notified: manual pauses, skipped runs, and a single failed start (it only counts toward `failures`). Create, edit or resume landing in `schedule_invalid` isn't announced either, because the owner is the one acting.
- Resume and take over resolve the routine's rows (resolved implies read). Removing the routine deletes them.
- Web: kind label "stopped a routine", a repeat icon, links to `/routines/$routineId`, and the preview body shows Stopped / Paused / Running again / Removed. Home "Needs you" skips routine rows.

## 6. UI (follow DESIGN.md)

**Routines (web package B)**

- Nav entry `{ label: "Routines", to: "/routines", goKey: "u" }` in `workspaceNav`, placed after Signals.
- `/routines` is a table with columns Name, Schedule, Owner, Repository, Last run, Next run and Status. Each row has a menu: Run now, Pause/Resume, Edit, Delete. The empty state offers 3 templates.
- `/routines/$routineId` shows a header with actions, a summary card (prompt, schedule, next 5 runs, owner, "Runs on <owner>'s Claude connection", Take over), and a paginated run history.
- `routine-sheet.tsx` is a right-side Sheet built with `useState`.
- `schedule-builder.tsx` has:
  - kind select, time input, a day ToggleGroup for weekly, and a mono cron input;
  - a timezone combobox (Popover + Command over `Intl.supportedValuesOf("timeZone")`, defaulting to the browser's zone);
  - an inline `scheduleError` and a client-side "Next 5 runs" preview.

**Scheduled start (web package C)**

- A native `datetime-local` input inside a Popover, with quick picks: In 1 hour, Tomorrow 09:00, Monday 09:00.
- The new-thread dialog gets a "Schedule…" action.
- In the thread header, when the thread is in backlog, a "Schedule start…" option. When a start is scheduled, a "Starts Tue 09:00" pill with Reschedule, Start now and Cancel.
- `ScheduledStartBadge` appears on the board card, the list row and the header.
- The `routine` source kind gets a label, an icon, a place in the filter, and a `SourceBadge` that links to the routine.

## 7. Tests

- **Backend** (bun + FakeDb):
  - `tests/routine-schedule.test.ts`: presets, validation, DST.
  - `tests/routines.test.ts`: auth, idempotent fire, overlap, settle, error after failures, start_error, owner removed, sweep, cleanup.
  - `tests/scheduled-start.test.ts`.
- **End to end** on the local stack:
  1. Create a routine and check the next-runs preview.
  2. Run now: a routine thread is created.
  3. Force a fire with `bunx convex run routines:fire`: the run is skipped while the earlier thread is open.
  4. Three failed runs put the routine in error.
  5. An invalid cron is rejected.
  6. Schedule a thread start 2 minutes ahead: it moves to todo on time. Also check that cancel, reschedule, start now and a manual move clear the schedule.
  7. Removing the owner pauses the routine.

## 8. Event routines

> Since "When…" (docs/triggers.md), people don't pick a trigger type: they
> describe the condition in their own words, and the triggers below are the
> built-in detectors it maps onto. Anything else becomes a sandboxed check
> (`script` trigger).

A routine can start on an event instead of its schedule (`routines.trigger`;
unset = the schedule, which event routines keep but don't use).

- **Triggers** (`routineModel.ts`, plain words in `routineTriggers.ts`):
  `folder` (desktop app: a path, file types or a custom pattern,
  added / changed / removed, subfolders, settle seconds, catch-up after a
  restart, optional destination, max runs a minute), `form_entry`
  (`artifact.row_added`, `routineEvents.emitArtifactRowAdded`),
  `task_finished` (done / failed / either), `inbox_message` (the owner's own
  Inbox), `manual` (Run now only).
- **Firing**: `routines.fireEvent` starts one run per event with the event
  added to the brief. It dedupes on the event key, rate-limits (per minute
  for folders, per hour for everything, extra events are recorded as
  `rate_limited` skips) and counts `eventsHandled`. Events from routine
  threads never fire routines (no loops between routines).
- **Folder watching** (`apps/desktop/host`): `routine-watch.ts` polls
  `routines.watchList`, runs a `folder-watch.ts` watcher per routine (a
  scan-diff with `fs.watch` to speed it up, so it works the same on every OS
  and on network disks, with no extra dependency), queues events per routine
  (`event-queue.ts`) and reports its state (`routines.reportWatch`).
  Temp and partial files are ignored (`folder-rules.ts`). Files an agent
  moved (`agent-writes.ts`) and files already handled (same inode, size and
  mtime) never trigger again. State is saved in
  `<dataDir>/routines/watch-<id>.json` for catch-up.
- **File work**: in a folder run the lead gets `move_file`
  (`routineFiles.ts`), served by the host's `POST /local/routine-files/move`.
  It works only inside the watched folder and the destination (real paths,
  so symlinks can't escape), never overwrites a file and never deletes one.
  Each move is recorded in `routineFileActions`, posted on the thread and
  shown in the routine's Activity with Undo.
- **Agents** can suggest routines (`create_routine` / `update_routine`,
  `routineAgentTools.ts`). A new one is saved paused (`awaiting_approval`)
  with an Inbox item, and turning it on is the approval.
