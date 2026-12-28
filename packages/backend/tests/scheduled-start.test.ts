import {
  afterAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import {
  as,
  db,
  errorText,
  MEMBER,
  OWNER,
  pending,
  READER,
  reset,
  routines,
  row,
  rows,
  run,
  runJob,
  state,
  threads,
} from "./schedule-harness";

// Scheduled start of a backlog thread (docs/plans/routines.md 3-4): create
// with startAt, schedule / reschedule / cancel, the fire moving it to todo
// as the person who scheduled it, every move out of backlog clearing the
// schedule, and the sweep catching overdue starts.

const NOW = Date.UTC(2026, 10, 24, 12, 0);
const HOUR = 3_600_000;
const FIRE = "threads:fireScheduledStart";

const createBacklog = async (fields: Record<string, unknown> = {}) =>
  await run<{ key: string; threadId: string }>(threads.create, {
    title: "Upgrade the SDK",
    brief: "Bump to v5.",
    status: "backlog",
    ...fields,
  });

const thread = (id: string) => row("threads", id);
const events = (id: string) =>
  rows("threadActivities")
    .filter((item) => item.threadId === id && item.type === "event")
    .map((item) => item.text);

beforeEach(() => {
  reset();
  setSystemTime(new Date(NOW));
});

afterAll(() => {
  setSystemTime();
});

describe("scheduling", () => {
  test("create with startAt parks it in backlog and schedules the start", async () => {
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "Weekly deps bump",
      brief: "",
      startAt: NOW + HOUR,
    });
    const saved = thread(threadId);
    expect(saved).toMatchObject({
      status: "backlog",
      scheduledStartAt: NOW + HOUR,
      scheduledStartBy: OWNER,
    });
    const [job] = pending(FIRE);
    expect(job).toMatchObject({
      at: NOW + HOUR,
      args: { threadId, at: NOW + HOUR },
    });
    expect(saved.scheduledStartJobId).toBe(job?.id);
    expect(events(threadId)).toContain(
      "scheduled the thread to start Tue, Nov 24, 13:00 UTC"
    );
    const [listed] = await run<{ scheduledStartAt?: number }[]>(threads.list);
    expect(listed?.scheduledStartAt).toBe(NOW + HOUR);
  });

  test("startAt must be 1 minute to 365 days ahead", async () => {
    expect(await errorText(createBacklog({ startAt: NOW + 30_000 }))).toBe(
      "Pick a start time at least a minute from now."
    );
    expect(
      await errorText(createBacklog({ startAt: NOW + 366 * 24 * HOUR }))
    ).toBe("Pick a start time within the next year.");
    expect(rows("threads")).toHaveLength(0);
  });

  test("reschedule replaces the job; cancel clears it", async () => {
    const { threadId } = await createBacklog();
    await run(threads.scheduleStart, { threadId, at: NOW + HOUR });
    const [first] = pending(FIRE);
    await run(threads.scheduleStart, { threadId, at: NOW + 2 * HOUR });
    expect(first?.cancelled).toBe(true);
    expect(pending(FIRE)).toHaveLength(1);
    expect(thread(threadId).scheduledStartAt).toBe(NOW + 2 * HOUR);
    expect(events(threadId).at(-1)).toBe(
      "rescheduled the start for Tue, Nov 24, 14:00 UTC"
    );
    await run(threads.clearScheduledStart, { threadId });
    expect(pending(FIRE)).toHaveLength(0);
    expect(thread(threadId).scheduledStartAt).toBeUndefined();
    expect(thread(threadId).scheduledStartJobId).toBeUndefined();
    expect(events(threadId).at(-1)).toBe("cancelled the scheduled start");
    // Nothing scheduled: a no-op.
    const count = events(threadId).length;
    await run(threads.clearScheduledStart, { threadId });
    expect(events(threadId)).toHaveLength(count);
  });

  test("only backlog threads, only writers", async () => {
    const { threadId } = await run<{ threadId: string }>(threads.create, {
      title: "Now",
      brief: "",
    });
    expect(
      await errorText(run(threads.scheduleStart, { threadId, at: NOW + HOUR }))
    ).toBe("Only a backlog thread can be scheduled to start.");
    const backlog = await createBacklog();
    state.perms[MEMBER] = READER;
    as(MEMBER);
    expect(
      await errorText(
        run(threads.scheduleStart, {
          threadId: backlog.threadId,
          at: NOW + HOUR,
        })
      )
    ).toBe("You don't have permission to do that.");
  });
});

describe("firing", () => {
  test("at the time it moves to todo as the person who scheduled it", async () => {
    const { threadId } = await createBacklog();
    as(MEMBER);
    await run(threads.scheduleStart, { threadId, at: NOW + HOUR });
    as(OWNER);
    const [job] = pending(FIRE);
    setSystemTime(new Date(NOW + HOUR));
    if (job) {
      await runJob(job);
    }
    const saved = thread(threadId);
    expect(saved.status).toBe("todo");
    expect(saved.scheduledStartAt).toBeUndefined();
    expect(saved.scheduledStartJobId).toBeUndefined();
    expect(saved.actingUserId).toBe(MEMBER);
    expect(events(threadId).slice(-2)).toEqual([
      "started the thread on schedule",
      "moved the thread to To do",
    ]);
  });

  test("a stale job (rescheduled or already started) does nothing", async () => {
    const { threadId } = await createBacklog();
    await run(threads.scheduleStart, { threadId, at: NOW + HOUR });
    await run(threads.fireScheduledStart, { threadId, at: NOW + 2 * HOUR });
    expect(thread(threadId).status).toBe("backlog");
    expect(thread(threadId).scheduledStartAt).toBe(NOW + HOUR);
  });

  test("when the scheduler can no longer start threads it is skipped", async () => {
    const { threadId } = await createBacklog();
    as(MEMBER);
    await run(threads.scheduleStart, { threadId, at: NOW + HOUR });
    state.perms[MEMBER] = null;
    await run(threads.fireScheduledStart, { threadId, at: NOW + HOUR });
    const saved = thread(threadId);
    expect(saved.status).toBe("backlog");
    expect(saved.scheduledStartAt).toBeUndefined();
    expect(events(threadId).at(-1)).toBe(
      "skipped the scheduled start: the member who scheduled it can no longer start threads"
    );
  });

  test("a move that throws leaves it in backlog, unscheduled, with a note", async () => {
    const { threadId } = await createBacklog();
    await run(threads.scheduleStart, { threadId, at: NOW + HOUR });
    state.failing.add("threads:startOnSchedule");
    await run(threads.fireScheduledStart, { threadId, at: NOW + HOUR });
    const saved = thread(threadId);
    expect(saved.status).toBe("backlog");
    expect(saved.scheduledStartAt).toBeUndefined();
    expect(events(threadId).at(-1)).toBe(
      "couldn't start the thread on schedule: boom"
    );
  });

  test("threads.get shows the start time but not the job id", async () => {
    const { key, threadId } = await createBacklog();
    await run(threads.scheduleStart, { threadId, at: NOW + HOUR });
    const view = await run<{ thread: Record<string, unknown> }>(threads.get, {
      key,
    });
    expect(view.thread.scheduledStartAt).toBe(NOW + HOUR);
    expect(view.thread.scheduledStartBy).toBe(OWNER);
    expect(view.thread).not.toHaveProperty("scheduledStartJobId");
  });

  test("start now and any move out of backlog clear the schedule", async () => {
    const { threadId } = await createBacklog();
    await run(threads.scheduleStart, { threadId, at: NOW + HOUR });
    const [job] = pending(FIRE);
    await run(threads.setStatus, { threadId, status: "todo" });
    expect(job?.cancelled).toBe(true);
    expect(thread(threadId).scheduledStartAt).toBeUndefined();

    const other = await createBacklog();
    await run(threads.scheduleStart, {
      threadId: other.threadId,
      at: NOW + HOUR,
    });
    await run(threads.setStatus, {
      threadId: other.threadId,
      status: "cancelled",
    });
    expect(thread(other.threadId).scheduledStartAt).toBeUndefined();
    expect(pending(FIRE)).toHaveLength(0);
  });

  test("the sweep schedules overdue starts", async () => {
    const { threadId } = await createBacklog();
    await run(threads.scheduleStart, { threadId, at: NOW + HOUR });
    state.jobs = [];
    setSystemTime(new Date(NOW + HOUR + 5 * 60_000));
    await run(routines.sweep);
    expect(thread(threadId).status).toBe("backlog");
    const [job] = pending(FIRE);
    expect(job?.args).toEqual({ threadId, at: NOW + HOUR });
    if (job) {
      await runJob(job);
    }
    expect(thread(threadId).status).toBe("todo");
    // A thread with leftover fields outside backlog is cleaned up, not moved.
    await db.patch("threads", threadId, {
      status: "review",
      scheduledStartAt: NOW,
    });
    await run(routines.sweep);
    const [leftover] = pending(FIRE);
    if (leftover) {
      await runJob(leftover);
    }
    expect(thread(threadId).status).toBe("review");
    expect(thread(threadId).scheduledStartAt).toBeUndefined();
  });
});
