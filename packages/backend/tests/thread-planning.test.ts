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
  db,
  errorText,
  MEMBER,
  OWNER,
  pending,
  READER,
  reset,
  row,
  rows,
  run,
  runJob,
  state,
  threads,
} from "./schedule-harness";

// Planning a thread without starting it (backlog-schedule plan, package A):
// resolveStartTime's time zones, the lead's planning mutations
// (threadPlanning.ts) and the registry tools threads_schedule_start /
// threads_cancel_scheduled_start / threads_update (MCP + handoff_call).

const planning = await import("../convex/threadPlanning");
const internals = await import("../convex/handoffTools/internals");
const { EXCLUDED, mcpAccessOf, toolByName } = await import(
  "../convex/handoffTools/index"
);

const NOW = Date.UTC(2026, 10, 24, 12, 0); // Tue, Nov 24 2026
const MINUTE = 60_000;
const FIRE = "threads:fireScheduledStart";

const createBacklog = async (fields: Record<string, unknown> = {}) =>
  await run<{ key: string; threadId: string }>(threads.create, {
    title: "Upgrade the SDK",
    brief: "Bump to v5.",
    status: "backlog",
    ...fields,
  });

const thread = (id: string) => row("threads", id);
const activities = (id: string, type: string) =>
  rows("threadActivities").filter(
    (item) => item.threadId === id && item.type === type
  );
const lastEvent = (id: string) => activities(id, "event").at(-1);

const userActor = (userId = OWNER, scopes?: string[]) => ({
  kind: "user" as const,
  organizationId: "org_1",
  userId,
  ...(scopes ? { scopes } : {}),
});

const orchestratorActor = (
  threadId: string,
  extra: Record<string, unknown> = {}
) => ({
  kind: "orchestrator" as const,
  organizationId: "org_1",
  threadId,
  ...extra,
});

const callTool = async <T = Record<string, unknown>>(
  tool: string,
  actor: unknown,
  input: Record<string, unknown>
) => await run<T>(internals.apply, { tool, actor, input });

const setProfileZone = async (userId: string, timezone: string) => {
  await db.insert("memberProfiles", {
    organizationId: "org_1",
    userId,
    timezone,
  });
};

beforeEach(() => {
  reset();
  setSystemTime(new Date(NOW));
});

afterAll(() => {
  setSystemTime();
});

describe("resolveStartTime", () => {
  const resolve = (at: string, zone?: string, fallback?: string) =>
    planning.resolveStartTime(at, zone, fallback, NOW);
  const refusal = (at: string, zone?: string) => {
    try {
      resolve(at, zone);
    } catch (error) {
      return String((error as { data: { message: string } }).data.message);
    }
    throw new Error("expected a refusal");
  };

  test("Z and offsets are exact instants", () => {
    expect(resolve("2026-12-01T09:00:00Z")).toEqual({
      at: Date.UTC(2026, 11, 1, 9),
      zone: "UTC",
      local: "Tue, Dec 1, 09:00 UTC",
    });
    expect(resolve("2026-12-01T09:00:00+01:00", "Asia/Tokyo")).toEqual({
      at: Date.UTC(2026, 11, 1, 8),
      zone: "Asia/Tokyo",
      local: "Tue, Dec 1, 17:00 Asia/Tokyo",
    });
    expect(resolve("2026-12-01 09:30-0530").at).toBe(Date.UTC(2026, 11, 1, 15));
  });

  test("wall time: the given zone, else the profile zone, else UTC", () => {
    expect(resolve("2026-12-01T09:00", "Europe/Paris")).toEqual({
      at: Date.UTC(2026, 11, 1, 8),
      zone: "Europe/Paris",
      local: "Tue, Dec 1, 09:00 Europe/Paris",
    });
    expect(
      resolve("2026-12-01T09:00", undefined, "America/New_York")
    ).toMatchObject({
      at: Date.UTC(2026, 11, 1, 14),
      zone: "America/New_York",
    });
    expect(resolve("2026-12-01T09:00", "Europe/Paris", "Asia/Tokyo").at).toBe(
      Date.UTC(2026, 11, 1, 8)
    );
    expect(resolve("2026-12-01T09:00").at).toBe(Date.UTC(2026, 11, 1, 9));
    // A broken profile zone falls back to UTC instead of failing.
    expect(resolve("2026-12-01T09:00", undefined, "Mars/Base")).toMatchObject({
      zone: "UTC",
      at: Date.UTC(2026, 11, 1, 9),
    });
  });

  test("DST: a skipped time lands after the jump, a repeated one on its first occurrence", () => {
    // Paris springs forward 02:00 -> 03:00 on 2027-03-28.
    expect(resolve("2027-03-28T02:30", "Europe/Paris")).toMatchObject({
      at: Date.UTC(2027, 2, 28, 1, 30),
      local: "Sun, Mar 28, 2027, 03:30 Europe/Paris",
    });
    // And falls back 03:00 -> 02:00 on 2027-10-31: 02:30 happens twice.
    expect(resolve("2027-10-31T02:30", "Europe/Paris").at).toBe(
      Date.UTC(2027, 9, 31, 0, 30)
    );
    expect(resolve("2027-03-14T02:30", "America/New_York").at).toBe(
      Date.UTC(2027, 2, 14, 7, 30)
    );
    // Either side of a transition reads normally.
    expect(resolve("2027-03-28T01:59", "Europe/Paris").at).toBe(
      Date.UTC(2027, 2, 28, 0, 59)
    );
    expect(resolve("2027-03-28T03:00", "Europe/Paris").at).toBe(
      Date.UTC(2027, 2, 28, 1)
    );
  });

  test("refuses garbage, impossible dates, unknown zones and the window", () => {
    expect(refusal("tomorrow at 9")).toContain("isn't a date and time");
    expect(refusal("2026-02-30T09:00")).toContain("doesn't exist");
    expect(refusal("2026-12-01T25:00")).toContain("doesn't exist");
    expect(refusal("2026-12-01T09:00", "Europe/Atlantis")).toContain(
      "isn't a time zone"
    );
    expect(refusal("2026-11-24T12:00:30Z")).toContain(
      "at least a minute from now"
    );
    expect(refusal("2027-12-01T09:00Z")).toContain("within the next year");
    expect(refusal("2026-11-24T11:00Z")).toContain(
      "it's Tue, Nov 24, 12:00 UTC now"
    );
  });
});

describe("rename and brief", () => {
  test("rename posts an event with the old title; unchanged is a no-op", async () => {
    const { threadId } = await createBacklog();
    const result = await run(planning.update, {
      threadId,
      title: "  Upgrade the SDK to v5 ",
    });
    expect(result).toMatchObject({ renamed: true, briefUpdated: false });
    expect(thread(threadId).title).toBe("Upgrade the SDK to v5");
    expect(lastEvent(threadId)?.text).toBe(
      'renamed the thread to "Upgrade the SDK to v5" (was "Upgrade the SDK")'
    );
    expect(
      await run(planning.update, { threadId, title: "Upgrade the SDK to v5" })
    ).toMatchObject({ renamed: false });
    expect(
      await errorText(run(planning.update, { threadId, title: "  " }))
    ).toBe("Title can't be empty.");
    expect(await errorText(run(planning.update, { threadId }))).toContain(
      "Give a new title"
    );
  });

  test("a brief edit rewrites the creator's first message and keeps the old text in the event", async () => {
    const { threadId } = await createBacklog();
    const [brief] = activities(threadId, "message");
    await run(planning.update, { threadId, brief: "Bump to v6 instead." });
    expect(row("threadActivities", brief?._id).body).toBe(
      "Bump to v6 instead."
    );
    expect(activities(threadId, "message")).toHaveLength(1);
    const event = lastEvent(threadId);
    expect(event?.text).toBe(
      `updated the brief${planning.PREVIOUS_BRIEF_MARKER}Bump to v5.`
    );
    expect(event?.actorId).toBe("handoff");
  });

  test("adding a brief with an @mention creates no inbox row", async () => {
    const { threadId } = await createBacklog({ brief: "" });
    await run(planning.update, {
      threadId,
      brief: "@sam please take the v5 bump.",
    });
    expect(activities(threadId, "message").map((item) => item.body)).toEqual([
      "@sam please take the v5 bump.",
    ]);
    expect(rows("inboxItems")).toHaveLength(0);
    // Control: the same mention sent as a person's message does notify.
    await run(threads.sendMessage, {
      threadId,
      body: "@sam please take the v5 bump.",
    });
    expect(rows("inboxItems").length).toBeGreaterThan(0);
  });

  test("no brief: adds one, and never rewrites a later chat message", async () => {
    const { threadId } = await createBacklog({ brief: "" });
    setSystemTime(new Date(NOW + MINUTE));
    await db.insert("threadActivities", {
      threadId,
      organizationId: "org_1",
      type: "message",
      authorKey: `user:${OWNER}`,
      authorId: `user:${OWNER}`,
      body: "Any news?",
      at: NOW + MINUTE,
    });
    await run(planning.update, { threadId, brief: "Ship the v5 bump." });
    const bodies = activities(threadId, "message").map((item) => item.body);
    expect(bodies).toEqual(["Any news?", "Ship the v5 bump."]);
    expect(lastEvent(threadId)?.text).toBe("added a brief");
  });
});

describe("the lead's planning mutations", () => {
  test("schedule runs as the requester in their zone; the event is the lead's", async () => {
    const { threadId } = await createBacklog();
    await setProfileZone(MEMBER, "Europe/Paris");
    const result = await run(planning.schedule, {
      threadId,
      requestedBy: MEMBER,
      at: "2026-12-01T09:00",
    });
    expect(result).toEqual({
      thread: "HND-1",
      startsAt: "2026-12-01T08:00:00.000Z",
      local: "Tue, Dec 1, 09:00 Europe/Paris",
      timezone: "Europe/Paris",
      rescheduled: false,
    });
    expect(thread(threadId)).toMatchObject({
      scheduledStartAt: Date.UTC(2026, 11, 1, 8),
      scheduledStartBy: MEMBER,
    });
    expect(lastEvent(threadId)).toMatchObject({
      actorId: "handoff",
      text: "scheduled the thread to start Tue, Dec 1, 08:00 UTC",
    });
    const again = await run(planning.schedule, {
      threadId,
      requestedBy: MEMBER,
      at: "2026-12-02T09:00:00Z",
    });
    expect(again).toMatchObject({ rescheduled: true });
    expect(pending(FIRE)).toHaveLength(1);
    expect(await run(planning.cancelSchedule, { threadId })).toEqual({
      thread: "HND-1",
      cancelled: true,
    });
    expect(pending(FIRE)).toHaveLength(0);
    expect(lastEvent(threadId)).toMatchObject({
      actorId: "handoff",
      text: "cancelled the scheduled start",
    });
  });

  test("refuses without a requesting member, for a specialist, off backlog", async () => {
    const { threadId } = await createBacklog();
    const at = "2026-12-01T09:00Z";
    expect(await errorText(run(planning.schedule, { threadId, at }))).toBe(
      "Only a workspace member who can start threads can ask for this."
    );
    state.perms.user_guest = READER;
    expect(
      await errorText(
        run(planning.schedule, { threadId, at, requestedBy: "user_guest" })
      )
    ).toContain("Only a workspace member");
    expect(
      await errorText(
        run(planning.schedule, {
          threadId,
          at,
          requestedBy: OWNER,
          agentKey: "investigator",
        })
      )
    ).toBe("Only the lead orchestrator plans the thread.");
    await run(threads.setStatus, { threadId, status: "todo" });
    expect(
      await errorText(
        run(planning.schedule, { threadId, at, requestedBy: OWNER })
      )
    ).toBe("Only a backlog thread can be scheduled to start.");
  });

  test("setPriority on a parked thread, on request", async () => {
    const { threadId } = await createBacklog();
    expect(
      await run(planning.setPriority, {
        threadId,
        requestedBy: OWNER,
        priority: "high",
      })
    ).toEqual({ thread: "HND-1", changed: true });
    expect(thread(threadId).priority).toBe("high");
    expect(lastEvent(threadId)).toMatchObject({
      actorId: "handoff",
      text: "set the priority to High",
    });
    expect(
      await errorText(run(planning.setPriority, { threadId, priority: "low" }))
    ).toContain("Only a workspace member");
  });

  test("startByRequest needs the requester's fresh message", async () => {
    const { threadId } = await createBacklog();
    await run(planning.schedule, {
      threadId,
      requestedBy: OWNER,
      at: "2026-12-01T09:00Z",
    });
    setSystemTime(new Date(NOW + 20 * MINUTE));
    // The brief is too old to count as asking now.
    expect(
      await errorText(
        run(planning.startByRequest, { threadId, requestedBy: OWNER })
      )
    ).toContain("nobody asked in the last 10 minutes");
    await db.insert("threadActivities", {
      threadId,
      organizationId: "org_1",
      type: "message",
      authorKey: `user:${MEMBER}`,
      authorId: `user:${MEMBER}`,
      body: "Start it now please",
      at: NOW + 19 * MINUTE,
    });
    // Someone else's message doesn't count for OWNER.
    expect(
      await errorText(
        run(planning.startByRequest, { threadId, requestedBy: OWNER })
      )
    ).toContain("nobody asked");
    expect(
      await run(planning.startByRequest, { threadId, requestedBy: MEMBER })
    ).toEqual({ thread: "HND-1", status: "todo" });
    expect(thread(threadId).status).toBe("todo");
    expect(thread(threadId).scheduledStartAt).toBeUndefined();
    expect(pending(FIRE)).toHaveLength(0);
    expect(
      await errorText(
        run(planning.startByRequest, { threadId, requestedBy: MEMBER })
      )
    ).toBe("It already left Backlog.");
  });
});

describe("registry tools", () => {
  test("listed for MCP write tokens and the orchestrator; no longer excluded", () => {
    for (const name of [
      "threads_schedule_start",
      "threads_cancel_scheduled_start",
      "threads_update",
    ]) {
      const tool = toolByName(name);
      expect(tool).toBeDefined();
      if (!tool) {
        continue;
      }
      expect(mcpAccessOf(tool)).toBe("write");
      expect(tool.surfaces).toContain("orchestrator");
      expect(tool.capability).toBe("thread:create");
      expect(tool.approval).toBe("approval");
    }
    expect(EXCLUDED["threads:scheduleStart"]).toBeUndefined();
    expect(EXCLUDED["threads:clearScheduledStart"]).toBeUndefined();
  });

  test("a member schedules over MCP in their profile zone, then cancels", async () => {
    const { threadId } = await createBacklog();
    await setProfileZone(OWNER, "America/New_York");
    const result = await callTool("threads_schedule_start", userActor(), {
      thread: "HND-1",
      at: "2026-12-01T09:00",
    });
    expect(result).toEqual({
      thread: "HND-1",
      startsAt: "2026-12-01T14:00:00.000Z",
      local: "Tue, Dec 1, 09:00 America/New_York",
      timezone: "America/New_York",
      rescheduled: false,
    });
    expect(thread(threadId).scheduledStartBy).toBe(OWNER);
    expect(lastEvent(threadId)?.actorId).toBe(`user:${OWNER}`);
    const tokyo = await callTool("threads_schedule_start", userActor(), {
      thread: "HND-1",
      at: "2026-12-01T09:00",
      timezone: "Asia/Tokyo",
    });
    expect(tokyo).toMatchObject({
      startsAt: "2026-12-01T00:00:00.000Z",
      rescheduled: true,
    });
    expect(pending(FIRE)).toHaveLength(1);
    expect(
      await callTool("threads_cancel_scheduled_start", userActor(), {
        thread: "HND-1",
      })
    ).toEqual({ thread: "HND-1", cancelled: true });
    expect(
      await callTool("threads_cancel_scheduled_start", userActor(), {
        thread: "HND-1",
      })
    ).toEqual({ thread: "HND-1", cancelled: false });
    expect(rows("auditLog").map((item) => item.tool)).toContain(
      "threads_schedule_start"
    );
  });

  test("permissions: thread:create, a write token, a backlog thread", async () => {
    await createBacklog();
    state.perms.user_guest = READER;
    const input = { thread: "HND-1", at: "2026-12-01T09:00Z" };
    expect(
      await errorText(
        callTool("threads_schedule_start", userActor("user_guest"), input)
      )
    ).toContain('You need "thread:create"');
    expect(
      await errorText(
        callTool("threads_schedule_start", userActor(OWNER, ["read"]), input)
      )
    ).toContain("doesn't have the");
    expect(
      await errorText(
        callTool("threads_update", userActor(OWNER, ["read"]), {
          thread: "HND-1",
          title: "Nope",
        })
      )
    ).toContain("doesn't have the");
    await callTool(
      "threads_schedule_start",
      userActor(MEMBER, ["thread:create"]),
      input
    );
    expect(row("threads", rows("threads")[0]?._id).scheduledStartBy).toBe(
      MEMBER
    );
    as(OWNER);
    await run(threads.setStatus, {
      threadId: rows("threads")[0]?._id,
      status: "todo",
    });
    expect(
      await errorText(callTool("threads_schedule_start", userActor(), input))
    ).toBe("Only a backlog thread can be scheduled to start.");
  });

  test("an orchestrator schedules as the approver, else its thread's driver, else refuses", async () => {
    const source = await createBacklog({ title: "Plan the quarter" });
    const target = await createBacklog();
    const input = { thread: "HND-2", at: "2026-12-01T09:00Z" };
    expect(
      await errorText(
        callTool(
          "threads_schedule_start",
          orchestratorActor(source.threadId),
          input
        )
      )
    ).toContain("needs a person's approval");

    await callTool(
      "threads_schedule_start",
      orchestratorActor(source.threadId, { approvedBy: MEMBER }),
      input
    );
    expect(thread(target.threadId).scheduledStartBy).toBe(MEMBER);
    expect(lastEvent(target.threadId)?.actorId).toBe("handoff");

    const autonomous = orchestratorActor(source.threadId, {
      autonomousWrite: true,
    });
    await callTool("threads_schedule_start", autonomous, input);
    expect(thread(target.threadId).scheduledStartBy).toBe(
      thread(source.threadId).actingUserId
    );
    expect(thread(source.threadId).actingUserId).toBe(OWNER);

    await db.patch("threads", source.threadId, { actingUserId: undefined });
    expect(
      await errorText(callTool("threads_schedule_start", autonomous, input))
    ).toBe("No member to start it for: ask a person to schedule it.");

    expect(
      await errorText(
        callTool("threads_update", autonomous, {
          thread: "HND-1",
          title: "Mine",
        })
      )
    ).toBe("This is your own thread: use schedule_start / update_thread.");
  });

  test("threads_update keeps the previous brief; previews before/after", async () => {
    const { threadId } = await createBacklog();
    const preview = await run<{ before: unknown; after: unknown }>(
      internals.preview,
      {
        tool: "threads_update",
        actor: userActor(ADMIN),
        input: { thread: "HND-1", title: "SDK v6", brief: "Go to v6." },
      }
    );
    expect(preview).toMatchObject({
      summary: 'Update HND-1: rename to "SDK v6", new brief',
      before: { title: "Upgrade the SDK", brief: "Bump to v5." },
      after: { title: "SDK v6", brief: "Go to v6." },
    });
    expect(
      await callTool("threads_update", userActor(ADMIN), {
        thread: "HND-1",
        title: "SDK v6",
        brief: "Go to v6.",
      })
    ).toEqual({ thread: "HND-1", renamed: true, briefUpdated: true });
    expect(thread(threadId).title).toBe("SDK v6");
    const texts = activities(threadId, "event").map((item) => item.text);
    expect(texts).toContain(
      `updated the brief${planning.PREVIOUS_BRIEF_MARKER}Bump to v5.`
    );
    expect(lastEvent(threadId)?.actorId).toBe(`user:${ADMIN}`);
    expect(
      await errorText(
        callTool("threads_update", userActor(), { thread: "HND-1" })
      )
    ).toContain("Give a new title");
  });

  test("an agent-made schedule still fires as its member", async () => {
    const source = await createBacklog({ title: "Plan the quarter" });
    const target = await createBacklog();
    await callTool(
      "threads_schedule_start",
      orchestratorActor(source.threadId, { approvedBy: MEMBER }),
      { thread: "HND-2", at: "2026-11-24T13:00Z" }
    );
    const [job] = pending(FIRE);
    expect(job).toBeDefined();
    setSystemTime(new Date(NOW + 61 * MINUTE));
    if (job) {
      await runJob(job);
    }
    expect(thread(target.threadId).status).toBe("todo");
    expect(thread(target.threadId).scheduledStartAt).toBeUndefined();
    expect(
      activities(target.threadId, "event").some(
        (item) =>
          item.actorId === `user:${MEMBER}` &&
          item.text === "started the thread on schedule"
      )
    ).toBe(true);
  });
});
