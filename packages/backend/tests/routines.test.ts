import {
  afterAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import {
  ADMIN,
  as,
  ctx,
  db,
  errorText,
  inbox,
  MEMBER,
  ORG,
  OWNER,
  pending,
  READER,
  reset,
  routineCleanup,
  routineNotify,
  routines,
  row,
  rows,
  run,
  runJob,
  state,
  threads,
  WRITER,
} from "./schedule-harness";

// Routines (docs/plans/routines.md 3-5): who may do what, the fire
// algorithm (idempotent on nextRunAt, owner preflight, lazy settle, error
// after 3 failures, next fire scheduled before work, overlap and budget
// skips, start errors), run now, the sweep, and cleanup.

const NOW = Date.UTC(2026, 10, 24, 12, 0);
const DAY = 86_400_000;
const HOURLY = { kind: "hourly", minute: 0 } as const;

interface RoutineRow {
  _id: string;
  canEdit: boolean;
  canManage: boolean;
  canTakeOver: boolean;
  consecutiveFailures: number;
  lastRun: { status: string; thread?: { key: string } } | null;
  nextRunAt?: number;
  ownerName: string;
  pauseReason?: string;
  runCount: number;
  status: string;
}

const createRoutine = async (fields: Record<string, unknown> = {}) =>
  (
    await run<{ routineId: string }>(routines.create, {
      name: "Nightly triage",
      prompt: "Triage new Sentry issues.",
      schedule: HOURLY,
      timezone: "UTC",
      ...fields,
    })
  ).routineId;

const routine = (id: string) => row("routines", id);
const runsOf = (id: string) =>
  rows("routineRuns").filter((item) => item.routineId === id);
const routineThreads = () =>
  rows("threads").filter(
    (item) => (item.source as { kind: string }).kind === "routine"
  );

/** Moves the clock to the routine's next fire and runs that job. */
const fireNext = async (id: string) => {
  const job = pending("routines:fire").find(
    (item) => item.args.routineId === id
  );
  if (!job) {
    throw new Error("no fire scheduled");
  }
  setSystemTime(new Date(job.at));
  await runJob(job);
};

/** The brief a routine run's thread opened with (its first message). */
const briefOf = (threadId: unknown) =>
  rows("threadActivities").find(
    (item) => item.threadId === threadId && item.type === "message"
  )?.body;

const closeThread = async (threadId: unknown, status: string) =>
  await db.patch("threads", String(threadId), { status, closedAt: Date.now() });

beforeEach(() => {
  reset();
  setSystemTime(new Date(NOW));
});

afterAll(() => {
  setSystemTime();
});

describe("create and read", () => {
  test("creating schedules the next fire; the row resolves names and rights", async () => {
    const id = await createRoutine();
    const saved = routine(id);
    expect(saved.status).toBe("active");
    expect(saved.ownerUserId).toBe(OWNER);
    expect(saved.overlap).toBe("skip");
    expect(saved.nextRunAt).toBe(NOW + 3_600_000);
    const [job] = pending("routines:fire");
    expect(job?.args).toEqual({ routineId: id, scheduledFor: NOW + 3_600_000 });
    expect(saved.nextRunJobId).toBe(job?.id);

    const [listed] = await run<RoutineRow[]>(routines.list);
    expect(listed).toMatchObject({
      _id: id,
      ownerName: "Dana Lee",
      canEdit: true,
      canManage: true,
      canTakeOver: false,
      lastRun: null,
    });
    expect(listed).not.toHaveProperty("nextRunJobId");
    as(MEMBER);
    expect(await run(routines.get, { routineId: id })).toMatchObject({
      canEdit: false,
      canManage: false,
      canTakeOver: false,
    });
    as(ADMIN);
    expect(await run(routines.get, { routineId: id })).toMatchObject({
      canEdit: false,
      canManage: true,
      canTakeOver: true,
    });
  });

  test("disabled routines start paused with no fire", async () => {
    const id = await createRoutine({ enabled: false, priority: "high" });
    expect(routine(id)).toMatchObject({
      status: "paused",
      pauseReason: "manual",
      priority: "high",
    });
    expect(routine(id).nextRunAt).toBeUndefined();
    expect(pending("routines:fire")).toHaveLength(0);
  });

  test("input is checked: name, prompt, schedule, timezone, mode, limits", async () => {
    expect(await errorText(createRoutine({ name: "  " }))).toBe(
      "Give the routine a name."
    );
    expect(await errorText(createRoutine({ prompt: "" }))).toBe(
      "Tell the routine what to do."
    );
    expect(
      await errorText(
        createRoutine({ schedule: { kind: "custom", cron: "*/5 * * * *" } })
      )
    ).toBe("Routines run at most once an hour.");
    expect(await errorText(createRoutine({ timezone: "Nowhere/City" }))).toBe(
      "Pick a valid timezone."
    );
    as(MEMBER);
    expect(
      await errorText(createRoutine({ permissionMode: "bypassPermissions" }))
    ).toBe("You don't have permission to do that.");
    state.perms[MEMBER] = READER;
    expect(await errorText(createRoutine())).toBe(
      "You don't have permission to do that."
    );
    state.perms[MEMBER] = WRITER;
    state.rateLimited = true;
    expect(await errorText(createRoutine())).toStartWith("Too many changes.");
    expect(rows("routines")).toHaveLength(0);
  });

  test("a workspace holds at most 50 routines", async () => {
    for (let index = 0; index < 50; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: test setup.
      await db.insert("routines", {
        organizationId: ORG,
        name: `R${index}`,
        prompt: "x",
        ownerUserId: OWNER,
        schedule: HOURLY,
        timezone: "UTC",
        status: "paused",
        overlap: "skip",
        consecutiveFailures: 0,
        runCount: 0,
        createdAt: index,
        updatedAt: index,
      });
    }
    expect(await errorText(createRoutine())).toStartWith(
      "A workspace can have up to 50 routines."
    );
  });

  test("another workspace can't read it", async () => {
    const id = await createRoutine();
    await db.patch("routines", id, { organizationId: "org_2" });
    expect(await run(routines.get, { routineId: id })).toBeNull();
    expect(await run(routines.list)).toEqual([]);
    expect(
      await run(routines.runs, {
        routineId: id,
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).toEqual({ page: [], isDone: true, continueCursor: "" });
  });
});

describe("edit, pause, take over, remove", () => {
  test("only the owner edits; a new schedule replaces the pending fire", async () => {
    const id = await createRoutine();
    const [first] = pending("routines:fire");
    as(ADMIN);
    expect(
      await errorText(run(routines.update, { routineId: id, name: "Mine" }))
    ).toStartWith("Only the routine's owner can do that");
    as(OWNER);
    await run(routines.update, {
      routineId: id,
      name: "Morning triage",
      schedule: { kind: "daily", hour: 9, minute: 0 },
      timezone: "Europe/Paris",
      priority: "none",
      repositoryId: null,
    });
    expect(first?.cancelled).toBe(true);
    const saved = routine(id);
    expect(saved.name).toBe("Morning triage");
    expect(saved.nextRunAt).toBe(Date.UTC(2026, 10, 25, 8));
    expect(pending("routines:fire")).toHaveLength(1);
    expect(saved.nextRunJobId).toBe(pending("routines:fire")[0]?.id);
  });

  test("a manager pauses; only the owner resumes, which resets failures", async () => {
    const id = await createRoutine();
    as(MEMBER);
    expect(
      await errorText(
        run(routines.setEnabled, { routineId: id, enabled: false })
      )
    ).toBe("You don't have permission to do that.");
    as(ADMIN);
    await run(routines.setEnabled, { routineId: id, enabled: false });
    expect(routine(id)).toMatchObject({
      status: "paused",
      pauseReason: "manual",
    });
    expect(routine(id).nextRunAt).toBeUndefined();
    expect(pending("routines:fire")).toHaveLength(0);
    expect(
      await errorText(
        run(routines.setEnabled, { routineId: id, enabled: true })
      )
    ).toStartWith("Only the routine's owner can do that");
    as(OWNER);
    await db.patch("routines", id, {
      status: "error",
      pauseReason: "failures",
      consecutiveFailures: 3,
    });
    await run(routines.setEnabled, { routineId: id, enabled: true });
    expect(routine(id)).toMatchObject({
      status: "active",
      consecutiveFailures: 0,
    });
    expect(routine(id).pauseReason).toBeUndefined();
    expect(pending("routines:fire")).toHaveLength(1);
  });

  test("take over needs agent:manage and thread:create", async () => {
    const id = await createRoutine();
    as(MEMBER);
    expect(await errorText(run(routines.takeOver, { routineId: id }))).toBe(
      "You don't have permission to do that."
    );
    as(ADMIN);
    await run(routines.takeOver, { routineId: id });
    expect(routine(id).ownerUserId).toBe(ADMIN);
    const view = await run<RoutineRow>(routines.get, { routineId: id });
    expect(view).toMatchObject({ ownerName: "Ada King", canEdit: true });
  });

  test("remove cancels the fire and deletes runs in batches", async () => {
    const id = await createRoutine();
    await run(routines.runNow, { routineId: id });
    const [job] = pending("routines:fire");
    as(MEMBER);
    expect(await errorText(run(routines.remove, { routineId: id }))).toBe(
      "You don't have permission to do that."
    );
    as(OWNER);
    await run(routines.remove, { routineId: id });
    expect(job?.cancelled).toBe(true);
    expect(rows("routines")).toHaveLength(0);
    const [batch] = pending("routines:deleteRunsBatch");
    expect(batch).toBeDefined();
    if (batch) {
      await runJob(batch);
    }
    expect(rows("routineRuns")).toHaveLength(0);
  });
});

describe("run ageing", () => {
  test("a 25-hour-old open run times out as failed and the next fire starts", async () => {
    const id = await createRoutine();
    await fireNext(id);
    const [first] = runsOf(id);
    await db.patch("routineRuns", String(first?._id), {
      firedAt: Date.now() - 25 * 3_600_000,
    });
    await fireNext(id);
    expect(row("routineRuns", first?._id)).toMatchObject({
      status: "failed",
      reason: "timed_out",
    });
    expect(routineThreads()).toHaveLength(2);
    expect(routine(id).consecutiveFailures).toBe(1);
  });

  test("the third consecutive previous_run_open skip notifies once", async () => {
    const id = await createRoutine();
    await fireNext(id);
    const routineRows = () =>
      rows("inboxItems").filter((item) => item.routineId === id);
    await fireNext(id);
    await fireNext(id);
    expect(routineRows()).toHaveLength(0);
    await fireNext(id);
    expect(routineRows()).toHaveLength(1);
    expect(String(routineRows()[0]?.title)).toContain("skipped 3 runs");
    await db.patch("inboxItems", String(routineRows()[0]?._id), {
      title: "seen",
    });
    await fireNext(id);
    expect(routineRows()[0]?.title).toBe("seen");
  });
});

describe("run now", () => {
  test("opens a routine thread on the owner's behalf, in any status", async () => {
    const id = await createRoutine({ enabled: false, priority: "urgent" });
    const result = await run<{ key: string; threadId: string }>(
      routines.runNow,
      { routineId: id }
    );
    const thread = row("threads", result.threadId);
    expect(thread).toMatchObject({
      status: "todo",
      priority: "urgent",
      createdBy: OWNER,
      actingUserId: OWNER,
      source: { kind: "routine", label: "Nightly triage", routineId: id },
    });
    expect(thread.title).toBe("Nightly triage · Nov 24");
    expect(runsOf(id)).toMatchObject([
      { status: "started", trigger: "manual", triggeredBy: OWNER },
    ]);
    expect(routine(id)).toMatchObject({ runCount: 1, lastRunAt: NOW });
    const view = await run<RoutineRow>(routines.get, { routineId: id });
    expect(view.lastRun).toMatchObject({
      status: "running",
      thread: { key: result.key },
    });
    await closeThread(result.threadId, "done");
    const page = await run<{ page: { status: string }[] }>(routines.runs, {
      routineId: id,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(page.page.map((item) => item.status)).toEqual(["succeeded"]);
  });

  test("only the owner runs it, rate limited per routine", async () => {
    const id = await createRoutine();
    as(ADMIN);
    expect(
      await errorText(run(routines.runNow, { routineId: id }))
    ).toStartWith("Only the routine's owner can do that");
    as(OWNER);
    state.rateLimited = true;
    expect(
      await errorText(run(routines.runNow, { routineId: id }))
    ).toStartWith("Too many changes.");
    expect(routineThreads()).toHaveLength(0);
  });
});

describe("fire", () => {
  test("starts a run, schedules the next fire first, and is idempotent", async () => {
    const id = await createRoutine();
    const at = NOW + 3_600_000;
    await run(routines.fire, { routineId: id, scheduledFor: at - 1 });
    expect(routineThreads()).toHaveLength(0);
    await fireNext(id);
    expect(routineThreads()).toHaveLength(1);
    expect(runsOf(id)).toMatchObject([
      { status: "started", trigger: "schedule", scheduledFor: at },
    ]);
    expect(routine(id).nextRunAt).toBe(at + 3_600_000);
    expect(pending("routines:fire")).toHaveLength(1);
    // A duplicate delivery of the same slot does nothing.
    await run(routines.fire, { routineId: id, scheduledFor: at });
    expect(routineThreads()).toHaveLength(1);
  });

  test("missed slots aren't backfilled: the next fire is computed from now", async () => {
    const id = await createRoutine();
    const at = NOW + 3_600_000;
    setSystemTime(new Date(at + 5 * 3_600_000 + 60_000));
    await run(routines.fire, { routineId: id, scheduledFor: at });
    expect(routine(id).nextRunAt).toBe(at + 6 * 3_600_000);
    expect(routineThreads()).toHaveLength(1);
  });

  test("a slot missed while the computer slept runs once, late, and its agent is told", async () => {
    // "Every morning at 7" in Casablanca; the laptop sleeps from 6:00 to 13:40.
    const id = await createRoutine({
      schedule: { kind: "daily", hour: 7, minute: 0 },
      timezone: "Africa/Casablanca",
    });
    const due = routine(id).nextRunAt as number;
    setSystemTime(new Date(due + 6 * 3_600_000 + 40 * 60_000));
    await run(routines.fire, { routineId: id, scheduledFor: due });
    const [thread] = routineThreads();
    const brief = String(briefOf(thread?._id));
    expect(brief).toStartWith("Triage new Sentry issues.");
    expect(brief).toContain(
      "this run was due Wed, Nov 25, 07:00 (Africa/Casablanca)"
    );
    expect(brief).toContain("started late, Wed, Nov 25, 13:40.");
    expect(runsOf(id)).toMatchObject([
      { status: "started", scheduledFor: due },
    ]);
    expect(routine(id).nextRunAt).toBe(due + DAY);
  });

  test("an on-time fire carries no late note", async () => {
    const id = await createRoutine();
    await fireNext(id);
    expect(briefOf(routineThreads()[0]?._id)).toBe("Triage new Sentry issues.");
  });

  test("waking just before the next slot skips the missed one: one run, on time", async () => {
    const id = await createRoutine({
      schedule: { kind: "daily", hour: 7, minute: 0 },
      timezone: "Africa/Casablanca",
    });
    const due = routine(id).nextRunAt as number;
    // Asleep for a whole day: wakes at 6:58 the next morning, and the
    // scheduler delivers the overdue fire.
    setSystemTime(new Date(due + DAY - 2 * 60_000));
    const [overdue] = pending("routines:fire");
    await runJob(overdue as NonNullable<typeof overdue>);
    expect(routineThreads()).toHaveLength(0);
    expect(runsOf(id)).toMatchObject([
      { status: "skipped", reason: "missed", scheduledFor: due },
    ]);
    expect(routine(id).nextRunAt).toBe(due + DAY);
    await fireNext(id);
    expect(routineThreads()).toHaveLength(1);
    expect(briefOf(routineThreads()[0]?._id)).toBe("Triage new Sentry issues.");
  });

  test("overlap skip records the blocking thread; allow runs anyway", async () => {
    const id = await createRoutine();
    await fireNext(id);
    const [open] = routineThreads();
    await fireNext(id);
    expect(routineThreads()).toHaveLength(1);
    const skipped = runsOf(id).find((item) => item.status === "skipped");
    expect(skipped).toMatchObject({
      reason: "previous_run_open",
      threadId: open?._id,
    });
    await db.patch("routines", id, { overlap: "allow" });
    await fireNext(id);
    expect(routineThreads()).toHaveLength(2);
  });

  test("settles finished runs: done succeeds, failed counts, 3 failures error out", async () => {
    const id = await createRoutine();
    await fireNext(id);
    await closeThread(routineThreads()[0]?._id, "done");
    await fireNext(id);
    expect(runsOf(id)[0]?.status).toBe("succeeded");
    expect(routine(id).consecutiveFailures).toBe(0);
    for (let index = 0; index < 3; index += 1) {
      const latest = routineThreads().at(-1);
      // biome-ignore lint/performance/noAwaitInLoops: fires happen in order.
      await closeThread(latest?._id, "failed");
      await fireNext(id);
    }
    const saved = routine(id);
    expect(saved).toMatchObject({
      status: "error",
      pauseReason: "failures",
      consecutiveFailures: 3,
    });
    expect(saved.nextRunAt).toBeUndefined();
    expect(pending("routines:fire")).toHaveLength(0);
    expect(runsOf(id).filter((item) => item.status === "failed")).toHaveLength(
      3
    );
  });

  test("a cancelled or deleted run thread settles as cancelled", async () => {
    const id = await createRoutine();
    await fireNext(id);
    const [thread] = routineThreads();
    await db.delete("threads", String(thread?._id));
    await fireNext(id);
    expect(runsOf(id)[0]?.status).toBe("cancelled");
    expect(routine(id).consecutiveFailures).toBe(0);
  });

  test("a start error records a failed run; three in a row error out", async () => {
    const repositoryId = await db.insert("repositories", {
      organizationId: ORG,
      fullName: "acme/api",
    });
    const id = await createRoutine({ repositoryId });
    await db.delete("repositories", repositoryId);
    await fireNext(id);
    expect(runsOf(id)).toMatchObject([
      {
        status: "failed",
        reason: "start_error",
        error: "Repository not found.",
      },
    ]);
    expect(routine(id)).toMatchObject({
      status: "active",
      consecutiveFailures: 1,
    });
    await fireNext(id);
    await fireNext(id);
    expect(routine(id)).toMatchObject({
      status: "error",
      pauseReason: "failures",
      consecutiveFailures: 3,
    });
    expect(pending("routines:fire")).toHaveLength(0);
    expect(routineThreads()).toHaveLength(0);
  });

  test("spend never skips a run (there are no budgets)", async () => {
    const id = await createRoutine();
    await run(routines.runNow, { routineId: id });
    await closeThread(routineThreads()[0]?._id, "done");
    const lead = rows("orchestrators").find((item) => item.isLead);
    // A cap left over from before budgets were removed is ignored.
    await db.patch("orchestrators", String(lead?._id), { monthlyCapUsd: 10 });
    await db.insert("orchestratorSpend", {
      organizationId: ORG,
      orchestratorId: lead?._id,
      month: "2026-11",
      spentUsd: 25_000,
    });
    await fireNext(id);
    expect(runsOf(id).some((item) => item.reason === "over_budget")).toBe(
      false
    );
    expect(routineThreads()).toHaveLength(2);
    expect(routine(id).status).toBe("active");
  });

  test("an owner who left or lost thread:create pauses the routine", async () => {
    const id = await createRoutine();
    state.perms[OWNER] = READER;
    await fireNext(id);
    expect(routine(id)).toMatchObject({
      status: "paused",
      pauseReason: "owner_lost_permission",
    });
    expect(pending("routines:fire")).toHaveLength(0);
    expect(routineThreads()).toHaveLength(0);

    const other = await (async () => {
      state.perms[OWNER] = { thread: ["create"], agent: ["manage"] };
      return await createRoutine({ permissionMode: "bypassPermissions" });
    })();
    state.perms[OWNER] = { thread: ["create"] };
    await fireNext(other);
    expect(routine(other).pauseReason).toBe("owner_lost_permission");

    const third = await (async () => {
      state.perms[OWNER] = { thread: ["create"], agent: ["manage"] };
      return await createRoutine();
    })();
    state.perms[OWNER] = null;
    await fireNext(third);
    expect(routine(third).pauseReason).toBe("owner_removed");
  });
});

describe("robustness", () => {
  /** A routine row as stored, bypassing create's validation. */
  const insertRoutine = async (fields: Record<string, unknown>) =>
    String(
      await db.insert("routines", {
        organizationId: ORG,
        name: "Raw",
        prompt: "Do it.",
        ownerUserId: OWNER,
        schedule: HOURLY,
        timezone: "UTC",
        status: "active",
        overlap: "skip",
        consecutiveFailures: 0,
        runCount: 0,
        createdAt: NOW,
        updatedAt: NOW,
        ...fields,
      })
    );

  test("a schedule with no next run puts the routine in error, not silent active", async () => {
    const never = { kind: "custom", cron: "0 0 31 2 *" };
    const id = await insertRoutine({ schedule: never, nextRunAt: NOW });
    await run(routines.fire, { routineId: id, scheduledFor: NOW });
    expect(routine(id)).toMatchObject({
      status: "error",
      pauseReason: "schedule_invalid",
    });
    expect(routine(id).nextRunAt).toBeUndefined();
    expect(routineThreads()).toHaveLength(0);
    // Resuming can't bring it back either.
    await run(routines.setEnabled, { routineId: id, enabled: true });
    expect(routine(id)).toMatchObject({
      status: "error",
      pauseReason: "schedule_invalid",
    });
    expect(pending("routines:fire")).toHaveLength(0);
  });

  test("resume doesn't re-run the min-gap check on the stored schedule", async () => {
    const id = await insertRoutine({
      status: "paused",
      pauseReason: "manual",
      schedule: { kind: "custom", cron: "0,30 * * * *" },
    });
    await run(routines.setEnabled, { routineId: id, enabled: true });
    expect(routine(id)).toMatchObject({
      status: "active",
      nextRunAt: NOW + 30 * 60_000,
    });
  });

  test("settling goes newest first, so old open runs can't starve new ones", async () => {
    const id = await createRoutine({ overlap: "allow" });
    for (let index = 0; index < 21; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: test setup.
      await db.insert("routineRuns", {
        routineId: id,
        organizationId: ORG,
        trigger: "schedule",
        firedAt: NOW - DAY + index,
        status: "started",
      });
    }
    const { threadId } = await run<{ threadId: string }>(routines.runNow, {
      routineId: id,
    });
    await closeThread(threadId, "done");
    await fireNext(id);
    const newest = runsOf(id).find((item) => item.threadId === threadId);
    expect(newest?.status).toBe("succeeded");
  });

  test("overlap allow skips once 3 runs are still open", async () => {
    const id = await createRoutine({ overlap: "allow" });
    await fireNext(id);
    await fireNext(id);
    expect(routineThreads()).toHaveLength(2);
    await fireNext(id);
    expect(routineThreads()).toHaveLength(3);
    await fireNext(id);
    expect(routineThreads()).toHaveLength(3);
    expect(runsOf(id).at(-1)).toMatchObject({
      status: "skipped",
      reason: "too_many_open",
    });
    expect(routine(id)).toMatchObject({
      status: "active",
      consecutiveFailures: 0,
    });
    await closeThread(routineThreads()[0]?._id, "done");
    await fireNext(id);
    expect(routineThreads()).toHaveLength(4);
  });

  test("a schedule change while a fire is due keeps that fire", async () => {
    const id = await createRoutine();
    const [due] = pending("routines:fire");
    setSystemTime(new Date(due?.at ?? 0));
    await run(routines.update, {
      routineId: id,
      schedule: { kind: "daily", hour: 9, minute: 0 },
    });
    expect(due?.cancelled).toBe(false);
    expect(pending("routines:fire")).toHaveLength(1);
    expect(routine(id).nextRunAt).toBe(due?.at);
    if (due) {
      await runJob(due);
    }
    expect(routineThreads()).toHaveLength(1);
    // The next slot comes from the new schedule: tomorrow 09:00 UTC.
    expect(routine(id).nextRunAt).toBe(Date.UTC(2026, 10, 25, 9));
  });

  test("only failures after the last resume or success count", async () => {
    const repositoryId = await db.insert("repositories", {
      organizationId: ORG,
      fullName: "acme/api",
    });
    const id = await createRoutine({ repositoryId });
    await db.delete("repositories", repositoryId);
    await fireNext(id);
    await fireNext(id);
    expect(routine(id).consecutiveFailures).toBe(2);
    await run(routines.setEnabled, { routineId: id, enabled: false });
    await run(routines.setEnabled, { routineId: id, enabled: true });
    expect(routine(id)).toMatchObject({
      consecutiveFailures: 0,
      failuresResetAt: NOW + 2 * 3_600_000,
    });
    await fireNext(id);
    expect(routine(id)).toMatchObject({
      status: "active",
      consecutiveFailures: 1,
    });
    // Later failures add up from there.
    await fireNext(id);
    expect(routine(id).consecutiveFailures).toBe(2);
  });
});

describe("sweep and cleanup", () => {
  test("schedules a fire for overdue routines instead of firing inline", async () => {
    const id = await createRoutine();
    const [job] = pending("routines:fire");
    // The job was lost: 5 minutes past its slot the sweep schedules a fire.
    state.jobs = [];
    setSystemTime(new Date((job?.at ?? 0) + 5 * 60_000));
    await run(routines.sweep);
    expect(routineThreads()).toHaveLength(0);
    const [refire] = pending("routines:fire");
    expect(refire).toMatchObject({
      at: Date.now(),
      args: { routineId: id, scheduledFor: job?.at },
    });
    if (refire) {
      await runJob(refire);
    }
    expect(routineThreads()).toHaveLength(1);
    expect(runsOf(id)[0]?.status).toBe("started");
    // Its next fire is scheduled; a second delivery of the old slot is a no-op.
    expect(pending("routines:fire")).toHaveLength(1);
    await run(routines.fire, { routineId: id, scheduledFor: job?.at });
    expect(routineThreads()).toHaveLength(1);
  });

  test("prunes runs older than 90 days in self-rescheduling batches", async () => {
    const id = await createRoutine({ enabled: false });
    for (let index = 0; index < 201; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: test setup.
      await db.insert("routineRuns", {
        routineId: id,
        organizationId: ORG,
        trigger: "schedule",
        firedAt: NOW - 91 * DAY + index,
        status: "succeeded",
      });
    }
    await db.insert("routineRuns", {
      routineId: id,
      organizationId: ORG,
      trigger: "schedule",
      firedAt: NOW - DAY,
      status: "succeeded",
    });
    await run(routines.sweep);
    expect(runsOf(id)).toHaveLength(202);
    let batches = 0;
    let [batch] = pending("routines:pruneRuns");
    while (batch) {
      // biome-ignore lint/performance/noAwaitInLoops: batches run in order.
      await runJob(batch);
      batches += 1;
      [batch] = pending("routines:pruneRuns");
    }
    expect(batches).toBe(2);
    expect(runsOf(id)).toHaveLength(1);
    await run(routines.sweep);
    expect(pending("routines:pruneRuns")).toHaveLength(0);
  });

  test("a fire within the grace period is left to its job", async () => {
    await createRoutine();
    const [job] = pending("routines:fire");
    setSystemTime(new Date((job?.at ?? 0) + 60_000));
    await run(routines.sweep);
    expect(routineThreads()).toHaveLength(0);
  });

  test("a removed member's routines pause; a deleted workspace's go", async () => {
    const mine = await createRoutine();
    as(MEMBER);
    const theirs = await createRoutine();
    await routineCleanup.pauseMemberRoutines(ctx as never, ORG, OWNER);
    expect(routine(mine)).toMatchObject({
      status: "paused",
      pauseReason: "owner_removed",
    });
    expect(routine(theirs).status).toBe("active");
    expect(pending("routines:fire")).toHaveLength(1);
    await run(routines.runNow, { routineId: theirs });
    await routineCleanup.deleteWorkspaceRoutines(ctx as never, ORG);
    expect(rows("routines")).toHaveLength(0);
    expect(pending("routines:fire")).toHaveLength(0);
    expect(pending("routines:deleteRunsBatch")).toHaveLength(2);
  });

  test("a routine thread is still a normal thread for the thread APIs", async () => {
    const id = await createRoutine();
    const { threadId } = await run<{ threadId: string }>(routines.runNow, {
      routineId: id,
    });
    const listed = await run<{ _id: string; source: { kind: string } }[]>(
      threads.list
    );
    expect(listed.find((item) => item._id === threadId)?.source.kind).toBe(
      "routine"
    );
  });
});

describe("inbox notifications", () => {
  const inboxRows = (userId?: string) =>
    rows("inboxItems").filter(
      (item) => item.kind === "routine" && (!userId || item.userId === userId)
    );

  const failingRoutine = async () => {
    const repositoryId = await db.insert("repositories", {
      organizationId: ORG,
      fullName: "acme/api",
    });
    const id = await createRoutine({ repositoryId });
    await db.delete("repositories", repositoryId);
    return id;
  };

  test("3 failed runs: only the owner hears, once, with the last error", async () => {
    const id = await failingRoutine();
    await fireNext(id);
    await fireNext(id);
    // Start errors fold into the failure count: no row per failed start.
    expect(inboxRows()).toHaveLength(0);
    await fireNext(id);
    expect(routine(id).status).toBe("error");
    expect(inboxRows()).toHaveLength(1);
    expect(inboxRows(OWNER)[0]).toMatchObject({
      organizationId: ORG,
      routineId: id,
      title: "Routine Nightly triage stopped after 3 failed runs",
      preview: "Last error: Repository not found.",
    });
    expect(inboxRows(OWNER)[0]?.threadId).toBeUndefined();
    expect(inboxRows(OWNER)[0]?.readAt).toBeUndefined();

    const page = await run<{
      page: {
        detail: unknown;
        kind: string;
        routine?: { _id: string; name: string };
        thread?: unknown;
      }[];
    }>(inbox.list, {
      filter: "open",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(page.page).toHaveLength(1);
    expect(page.page[0]).toMatchObject({
      kind: "routine",
      routine: { _id: id, name: "Nightly triage" },
      detail: { kind: "routine", status: "error", pauseReason: "failures" },
    });
    expect(page.page[0]?.thread).toBeUndefined();
    const counts = await run<{ byKind: { routine: number }; open: number }>(
      inbox.counts
    );
    expect(counts.byKind.routine).toBe(1);

    // Resuming resolves it (and it leaves the to-do view).
    await run(routines.setEnabled, { routineId: id, enabled: true });
    expect(inboxRows(OWNER)[0]?.resolvedAt).toBe(Date.now());
    expect(inboxRows(OWNER)[0]?.readAt).toBeDefined();
  });

  test("one or two skipped runs stay quiet", async () => {
    const id = await createRoutine();
    await fireNext(id);
    await fireNext(id);
    await fireNext(id);
    expect(runsOf(id).filter((item) => item.status === "skipped")).toHaveLength(
      2
    );
    expect(inboxRows()).toHaveLength(0);
  });

  test("schedule_invalid and owner_lost_permission tell the owner", async () => {
    const never = await db.insert("routines", {
      organizationId: ORG,
      name: "Leap day",
      prompt: "x",
      ownerUserId: OWNER,
      schedule: { kind: "custom", cron: "0 0 31 2 *" },
      timezone: "UTC",
      status: "active",
      overlap: "skip",
      nextRunAt: NOW,
      consecutiveFailures: 0,
      runCount: 0,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await run(routines.fire, { routineId: never, scheduledFor: NOW });
    expect(inboxRows(OWNER).map((item) => item.title)).toEqual([
      "Routine Leap day can't compute its next run",
    ]);

    as(MEMBER);
    const theirs = await createRoutine({ name: "Sam's sweep" });
    state.perms[MEMBER] = READER;
    await fireNext(theirs);
    expect(inboxRows(MEMBER).map((item) => item.title)).toEqual([
      "Routine Sam's sweep paused: you can no longer run it",
    ]);
    expect(inboxRows(ADMIN)).toHaveLength(0);
  });

  test("one open row per recipient and routine, refreshed in place", async () => {
    const id = await createRoutine();
    await run(routines.setEnabled, { routineId: id, enabled: false });
    const saved = routine(id) as never;
    await routineNotify.notifyRoutineStopped(ctx as never, saved, "failures");
    const [first] = inboxRows(OWNER);
    await db.patch("inboxItems", String(first?._id), { readAt: NOW });
    setSystemTime(new Date(NOW + 60_000));
    await routineNotify.notifyRoutineStopped(
      ctx as never,
      saved,
      "failures",
      "boom"
    );
    expect(inboxRows(OWNER)).toHaveLength(1);
    expect(inboxRows(OWNER)[0]).toMatchObject({
      preview: "Last error: boom",
      createdAt: NOW + 60_000,
    });
    expect(inboxRows(OWNER)[0]?.readAt).toBeUndefined();
    // Manual pauses are never announced.
    expect(
      await routineNotify.notifyRoutineStopped(ctx as never, saved, "manual")
    ).toBe(0);
  });

  test("muted run-failure notifications arrive read", async () => {
    await db.insert("userPreferences", {
      userId: OWNER,
      updatedAt: 0,
      notifyRunFailures: false,
    });
    const id = await createRoutine();
    await routineNotify.notifyRoutineStopped(
      ctx as never,
      routine(id) as never,
      "schedule_invalid"
    );
    expect(inboxRows(OWNER)[0]?.readAt).toBe(NOW);
  });

  test("owner left: agent managers hear (not the owner, not plain members)", async () => {
    const running = await createRoutine({ name: "Running" });
    const paused = await createRoutine({ name: "Paused", enabled: false });
    state.perms[OWNER] = null;
    await routineCleanup.pauseMemberRoutines(ctx as never, ORG, OWNER);
    expect(routine(running).pauseReason).toBe("owner_removed");
    expect(routine(paused).pauseReason).toBe("owner_removed");
    expect(inboxRows(ADMIN).map((item) => item.title)).toEqual([
      "Routine Running paused: its owner left the workspace",
    ]);
    expect(inboxRows(MEMBER)).toHaveLength(0);
    expect(inboxRows(OWNER)).toHaveLength(0);

    // Taking it over resolves everyone's row.
    as(ADMIN);
    await run(routines.takeOver, { routineId: running });
    expect(inboxRows(ADMIN)[0]?.resolvedAt).toBeDefined();
  });

  test("removing a routine deletes its rows", async () => {
    const id = await failingRoutine();
    await fireNext(id);
    await fireNext(id);
    await fireNext(id);
    expect(inboxRows()).toHaveLength(1);
    await run(routines.remove, { routineId: id });
    expect(inboxRows()).toHaveLength(0);
  });
});
