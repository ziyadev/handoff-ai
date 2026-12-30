import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { getFunctionName } from "convex/server";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type { RoutineEvent, RoutineTrigger } from "../convex/routineModel";
import { ROUTINE_NAME_SOFT_MAX, routineNameOf } from "../convex/routineModel";
import {
  cleanTrigger,
  describeTrigger,
  eventBrief,
  eventRunLabel,
  fileTypeName,
} from "../convex/routineTriggers";
import {
  as,
  ctx,
  db,
  errorText,
  OWNER,
  pending,
  reset,
  routines,
  row,
  rows,
  run,
  runJob,
} from "./schedule-harness";

// Event routines (docs/plans/routines.md, "Event routines"): the trigger
// model and its validation, one run per event (dedupe), the brief with the
// event's details, rate limits, Handoff's own events (task finished, Inbox,
// artifact.row_added) and the loop guard, and agent-proposed routines
// waiting for a person's OK.

const routineEvents = await import("../convex/routineEvents");
const routineAgentTools = await import("../convex/routineAgentTools");
const routineWhenModel = await import("../convex/routineWhenModel");
const routineFiles = await import("../convex/routineFiles");
const memberProfiles = await import("../convex/memberProfiles");

type Call = (ref: unknown, args: unknown) => Promise<unknown>;
type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

/** routineAgentTools' own internal functions, run against the shared db. */
const agentToolCall = (ref: unknown, args: unknown) => {
  const name = getFunctionName(ref as never);
  const [module, fn = ""] = name.split(":");
  if (module !== "routineAgentTools") {
    return null;
  }
  const registered = (routineAgentTools as Record<string, unknown>)[fn] as {
    _handler: Handler;
  };
  return registered._handler(ctx, args);
};

const NOW = Date.UTC(2026, 11, 28, 12, 0);
const HOURLY = { kind: "hourly", minute: 0 } as const;

const FOLDER: RoutineTrigger = {
  kind: "folder",
  path: "/Users/dana/Downloads/",
  fileTypes: "pdf",
  changes: ["added"],
  subfolders: false,
  settleSeconds: 3,
  catchUp: true,
  destination: "/Users/dana/Documents/Invoices",
  maxPerMinute: 10,
};

const pdfEvent = (name = "invoice.pdf"): RoutineEvent => ({
  kind: "folder",
  summary: `${name} was added to Downloads`,
  file: {
    path: `/Users/dana/Downloads/${name}`,
    name,
    folder: "/Users/dana/Downloads",
    size: 52_000,
    type: "PDF",
    change: "added",
  },
});

const create = async (trigger: RoutineTrigger, fields = {}) =>
  (
    await run<{ routineId: Id<"routines"> }>(routines.create, {
      name: "Rename and file PDFs",
      prompt: "Give each PDF a clear name and file it by month.",
      schedule: HOURLY,
      timezone: "UTC",
      trigger,
      ...fields,
    })
  ).routineId;

const fireEvent = async (
  routineId: Id<"routines">,
  event: RoutineEvent,
  eventKey?: string
) =>
  await run<{ status: string; threadId?: string }>(routines.fireEvent, {
    routineId,
    event,
    ...(eventKey ? { eventKey } : {}),
  });

const runsOf = (id: string) =>
  rows("routineRuns").filter((item) => item.routineId === id);

let desktopBefore: string | undefined;

beforeEach(() => {
  reset();
  setSystemTime(new Date(NOW));
  desktopBefore = process.env.HANDOFF_DESKTOP;
  process.env.HANDOFF_DESKTOP = "1";
});

afterEach(() => {
  if (desktopBefore === undefined) {
    delete process.env.HANDOFF_DESKTOP;
  } else {
    process.env.HANDOFF_DESKTOP = desktopBefore;
  }
});

afterAll(() => {
  setSystemTime();
});

describe("trigger model", () => {
  test("a folder trigger is cleaned: trailing slash, clamps, unique changes", () => {
    const cleaned = cleanTrigger(
      {
        ...FOLDER,
        changes: ["added", "added", "changed"],
        settleSeconds: 99_999,
        maxPerMinute: 0,
      } as RoutineTrigger,
      { desktop: true }
    );
    expect(cleaned).toEqual({
      ok: {
        ...FOLDER,
        path: "/Users/dana/Downloads",
        changes: ["added", "changed"],
        settleSeconds: 600,
        maxPerMinute: 1,
      } as RoutineTrigger,
    });
  });

  test("folder triggers need the desktop app, a full path, a change and a sane pattern", () => {
    expect(cleanTrigger(FOLDER, { desktop: false })).toHaveProperty("error");
    expect(
      cleanTrigger({ ...FOLDER, path: "Downloads" }, { desktop: true })
    ).toEqual({
      error: "Use the folder to watch's full path (pick it with Browse…).",
    });
    expect(cleanTrigger({ ...FOLDER, changes: [] }, { desktop: true })).toEqual(
      { error: "Pick at least one change to react to." }
    );
    expect(
      cleanTrigger(
        { ...FOLDER, fileTypes: "custom", glob: "../*.pdf" },
        { desktop: true }
      )
    ).toHaveProperty("error");
    expect(
      cleanTrigger(
        { ...FOLDER, fileTypes: "custom", glob: "invoice-*.{pdf,png}" },
        { desktop: true }
      )
    ).toHaveProperty("ok");
    expect(
      cleanTrigger(
        { ...FOLDER, path: "C:\\Users\\dana\\Downloads\\" },
        { desktop: true }
      )
    ).toMatchObject({ ok: { path: "C:\\Users\\dana\\Downloads" } });
  });

  test("triggers read as plain words", () => {
    expect(describeTrigger(FOLDER, "")).toBe(
      "When a PDF is added to Downloads"
    );
    expect(
      describeTrigger(
        { ...FOLDER, fileTypes: "images", changes: ["added", "changed"] },
        ""
      )
    ).toBe("When an image is added to or changed in Downloads");
    expect(
      describeTrigger({ kind: "task_finished", outcome: "failed" }, "")
    ).toBe("When a task fails");
    expect(describeTrigger({ kind: "schedule" }, "Every day at 9:00")).toBe(
      "Every day at 9:00"
    );
    expect(fileTypeName("Scan 01.JPG")).toBe("Image");
    expect(fileTypeName("notes.docx")).toBe("Document");
    expect(fileTypeName("data.parquet")).toBe("PARQUET");
  });

  test("the brief keeps the event and the folder rules, clipping the instruction", () => {
    const brief = eventBrief("x".repeat(500), pdfEvent(), FOLDER, 400);
    expect(brief.length).toBeLessThanOrEqual(400);
    expect(brief).toContain("- File: /Users/dana/Downloads/invoice.pdf");
    expect(brief).toContain("move_file");
    expect(brief).toContain("Never delete a file");
  });

  test("a written check's run reads what it saw, once, never 'event'", () => {
    const seen: RoutineEvent = {
      kind: "script",
      summary: "Connected to Cafe-Mocha",
      details: "Connected to Cafe-Mocha",
    };
    expect(eventRunLabel(seen)).toBe("Connected to Cafe-Mocha");
    const brief = eventBrief("Say hi", seen, { kind: "manual" }, 4000);
    expect(brief).toContain("What happened: Connected to Cafe-Mocha");
    expect(brief).not.toContain("- Details:");
  });
});

describe("folder routines", () => {
  test("saving one keeps its trigger kind and schedules no clock", async () => {
    const id = await create(FOLDER);
    const saved = row("routines", id);
    expect(saved.triggerKind).toBe("folder");
    expect(saved.nextRunAt).toBeUndefined();
    expect(pending("routines:fire")).toHaveLength(0);
    const [watched] = await run<{ routineId: string }[]>(routines.watchList);
    expect(watched?.routineId).toBe(id);
  });

  test("saving one outside the desktop app is refused", async () => {
    delete process.env.HANDOFF_DESKTOP;
    expect(await errorText(create(FOLDER))).toContain("desktop app");
  });

  test("one event starts one run with the event in its brief; the same event never twice", async () => {
    const id = await create(FOLDER);
    const first = await fireEvent(id, pdfEvent(), "file:a");
    expect(first.status).toBe("started");
    const again = await fireEvent(id, pdfEvent(), "file:a");
    expect(again.status).toBe("duplicate");
    const [only] = runsOf(id);
    expect(runsOf(id)).toHaveLength(1);
    expect(only).toMatchObject({ trigger: "event", eventKey: "file:a" });
    const thread = row("threads", only?.threadId);
    expect(thread.title).toBe("Rename and file PDFs · invoice.pdf");
    const brief = rows("threadActivities").find(
      (item) => item.threadId === thread._id && item.type === "message"
    );
    expect(String(brief?.body)).toContain(
      "What happened: invoice.pdf was added to Downloads"
    );
    expect(String(brief?.body)).toContain(
      "- File: /Users/dana/Downloads/invoice.pdf"
    );
    // A folder run works on the computer's files: no repository.
    expect(thread.repositoryId).toBeUndefined();
    const saved = row("routines", id);
    expect(saved).toMatchObject({ eventsHandled: 1, runCount: 1 });
  });

  test("a paused routine or another trigger kind ignores the event", async () => {
    const id = await create(FOLDER, { enabled: false });
    expect((await fireEvent(id, pdfEvent())).status).toBe("inactive");
    const other = await create({ kind: "inbox_message" });
    expect((await fireEvent(other, pdfEvent())).status).toBe("inactive");
    expect(rows("routineRuns")).toHaveLength(0);
  });

  test("more events than the per-minute cap are skipped as rate limited", async () => {
    const id = await create({ ...FOLDER, maxPerMinute: 2 });
    const results: string[] = [];
    for (const name of ["a.pdf", "b.pdf", "c.pdf"]) {
      // biome-ignore lint/performance/noAwaitInLoops: in order, on purpose.
      results.push((await fireEvent(id, pdfEvent(name), name)).status);
    }
    expect(results).toEqual(["started", "started", "skipped"]);
    expect(runsOf(id).at(-1)).toMatchObject({
      status: "skipped",
      reason: "rate_limited",
    });
    // A minute later there's room again.
    setSystemTime(new Date(NOW + 61_000));
    expect((await fireEvent(id, pdfEvent("d.pdf"), "d.pdf")).status).toBe(
      "started"
    );
  });

  test("switching a folder routine to a schedule starts its clock", async () => {
    const id = await create(FOLDER);
    await run(routines.update, {
      routineId: id,
      trigger: { kind: "schedule" },
    });
    const saved = row("routines", id);
    expect(saved.triggerKind).toBeUndefined();
    expect(saved.nextRunAt).toBe(NOW + 3_600_000);
  });

  test("the watcher's state is stored only when it changes", async () => {
    const id = await create(FOLDER);
    await run(routines.reportWatch, { routineId: id, state: "watching" });
    const first = row("routines", id).watch as { at: number };
    setSystemTime(new Date(NOW + 5000));
    await run(routines.reportWatch, { routineId: id, state: "watching" });
    expect((row("routines", id).watch as { at: number }).at).toBe(first.at);
    await run(routines.reportWatch, {
      routineId: id,
      state: "error",
      message: "The folder is gone.",
    });
    expect(row("routines", id).watch).toMatchObject({
      state: "error",
      message: "The folder is gone.",
    });
  });
});

const fakeThread = async (fields: Partial<Doc<"threads">> = {}) => {
  const id = await db.insert("threads", {
    organizationId: "org_1",
    title: "Ship the pricing page",
    status: "done",
    number: 7,
    source: { kind: "manual", label: "Manual" },
    closedAt: NOW,
    ...fields,
  } as never);
  return (await db.get("threads", id)) as Doc<"threads">;
};

const runQueued = async () => {
  for (const job of pending("routines:fireEvent")) {
    // biome-ignore lint/performance/noAwaitInLoops: in order.
    await runJob(job);
  }
};

describe("Handoff's own events", () => {
  test("a finished task fires matching routines once, never for a routine's own run", async () => {
    const any = await create({ kind: "task_finished", outcome: "any" });
    const failedOnly = await create({
      kind: "task_finished",
      outcome: "failed",
    });
    const thread = await fakeThread();
    const fired = await routineEvents.emitTaskFinished(
      ctx as never,
      thread,
      "done",
      "HND-7"
    );
    expect(fired).toBe(1);
    await runQueued();
    expect(runsOf(any)).toHaveLength(1);
    expect(runsOf(failedOnly)).toHaveLength(0);
    expect(runsOf(any)[0]?.event).toMatchObject({
      kind: "task_finished",
      threadKey: "HND-7",
      outcome: "done",
    });

    // The run's own thread finishing must not start the routine again.
    const runThread = (await db.get(
      "threads",
      runsOf(any)[0]?.threadId as never
    )) as Doc<"threads">;
    expect(
      await routineEvents.emitTaskFinished(
        ctx as never,
        runThread,
        "done",
        "HND-8"
      )
    ).toBe(0);
    // Chats don't count either.
    const chat = await fakeThread({ kind: "chat" } as never);
    expect(
      await routineEvents.emitTaskFinished(ctx as never, chat, "done", "HND-9")
    ).toBe(0);
  });

  test("an Inbox row fires only its recipient's routine", async () => {
    const mine = await create({ kind: "inbox_message" });
    const thread = await fakeThread();
    const itemId = await db.insert("inboxItems", {
      organizationId: "org_1",
      userId: OWNER,
      kind: "mention",
      title: "Can you check the invoice?",
      preview: "",
      createdAt: NOW,
    } as never);
    expect(
      await routineEvents.emitInboxMessage(ctx as never, {
        itemIds: new Map([["user_sam", itemId as never]]),
        organizationId: "org_1",
        thread,
        title: "Can you check the invoice?",
      })
    ).toBe(0);
    expect(
      await routineEvents.emitInboxMessage(ctx as never, {
        itemIds: new Map([[OWNER, itemId as never]]),
        organizationId: "org_1",
        thread,
        title: "Can you check the invoice?",
      })
    ).toBe(1);
    await runQueued();
    expect(runsOf(mine)[0]?.event).toMatchObject({
      kind: "inbox_message",
      title: "Can you check the invoice?",
    });
  });

  test("artifact.row_added fires form routines for that form (or any), with the cells", async () => {
    const anyForm = await create({ kind: "form_entry" });
    const sales = await create({
      kind: "form_entry",
      artifactId: "art_sales",
      artifactTitle: "Sales",
    });
    const other = await create({ kind: "form_entry", artifactId: "art_other" });
    const fired = await routineEvents.emitArtifactRowAdded(ctx as never, {
      organizationId: "org_1",
      artifactId: "art_sales",
      artifactTitle: "Sales",
      rowId: "row_1",
      values: { Amount: "42.00", _secret: "x", Customer: "Acme" },
    });
    expect(fired).toBe(2);
    await runQueued();
    expect(runsOf(anyForm)).toHaveLength(1);
    expect(runsOf(sales)[0]?.event).toMatchObject({
      kind: "form_entry",
      rowId: "row_1",
      values: { Amount: "42.00", secret: "x", Customer: "Acme" },
    });
    expect(runsOf(other)).toHaveLength(0);
    // The same row again is a duplicate.
    await routineEvents.emitArtifactRowAdded(ctx as never, {
      organizationId: "org_1",
      artifactId: "art_sales",
      rowId: "row_1",
    });
    await runQueued();
    expect(runsOf(sales)).toHaveLength(1);
  });
});

test("a person adding an entry to a Handoff form starts its form-entry routine", async () => {
  const artifacts = await import("../convex/artifacts");
  const thread = await fakeThread({ createdBy: OWNER, status: "progress" });
  const artifactId = await db.insert("artifacts", {
    organizationId: "org_1",
    threadId: thread._id,
    title: "Daily sales",
    kind: "form",
    createdBy: "orchestrator",
    createdAt: NOW,
    updatedAt: NOW,
    latestVersion: 1,
    onRowAdded: "nothing",
    rowCount: 0,
  } as never);
  await db.insert("artifactVersions", {
    artifactId,
    organizationId: "org_1",
    version: 1,
    content: {
      kind: "form",
      fields: [
        { key: "item", label: "Item", type: "text", required: true },
        { key: "price", label: "Price", type: "money", currency: "USD" },
      ],
    },
    authorKey: "orchestrator",
    createdAt: NOW,
  } as never);
  const sales = await create({
    kind: "form_entry",
    artifactId,
    artifactTitle: "Daily sales",
  });
  const rowId = await run<string>(artifacts.addRow, {
    artifactId,
    values: { item: "Wool scarf", price: 24.5 },
  });
  await runQueued();
  const runs = runsOf(sales);
  expect(runs).toHaveLength(1);
  expect(runs[0]?.event).toMatchObject({
    kind: "form_entry",
    artifactId,
    rowId,
    values: { Item: "Wool scarf", Price: "$24.50" },
  });
});

describe("agent-proposed routines", () => {
  test("create_routine saves it paused for the person's OK; resuming turns it on", async () => {
    const thread = await fakeThread({ createdBy: OWNER, status: "progress" });
    const proposed = await run<{
      routineId: Id<"routines">;
    }>(routineAgentTools.propose, {
      threadId: thread._id,
      name: "Log receipts",
      prompt: "Log each receipt photo into the sales table.",
      when: "When a photo lands in my Receipts folder",
      whenPreview: "When an image is added to Receipts",
      ...routineWhenModel.fromWhen({
        kind: "folder",
        folder: "/Users/dana/Receipts",
        file_types: "images",
      }),
    });
    const saved = row("routines", proposed.routineId);
    expect(saved).toMatchObject({
      status: "paused",
      pauseReason: "awaiting_approval",
      ownerUserId: OWNER,
      triggerKind: "folder",
      when: "When a photo lands in my Receipts folder",
      whenPreview: "When an image is added to Receipts",
      proposedInThreadId: thread._id,
    });
    const [ask] = rows("inboxItems").filter(
      (item) => item.routineId === proposed.routineId
    );
    expect(ask?.title).toBe("Turn on routine Log receipts?");
    expect(ask?.preview).toBe(
      "When a photo lands in my Receipts folder → Log each receipt photo into the sales table."
    );
    // The thread it was set up in shows it as one card ("Turn it on?").
    const shown = await run<{ _id: Id<"routines"> }[]>(routines.proposedIn, {
      threadId: thread._id,
    });
    expect(shown.map((item) => item._id)).toEqual([proposed.routineId]);
    const elsewhere = await fakeThread({
      createdBy: OWNER,
      status: "progress",
    });
    expect(await run(routines.proposedIn, { threadId: elsewhere._id })).toEqual(
      []
    );
    // Nothing runs before the OK.
    expect((await fireEvent(proposed.routineId, pdfEvent())).status).toBe(
      "inactive"
    );
    await run(routines.setEnabled, {
      routineId: proposed.routineId,
      enabled: true,
    });
    expect(row("routines", proposed.routineId).status).toBe("active");
    expect(row("inboxItems", ask?._id).resolvedAt).toBeDefined();
  });

  test("update_routine puts it back to awaiting approval", async () => {
    const thread = await fakeThread({ createdBy: OWNER, status: "progress" });
    const id = await create({ kind: "inbox_message" });
    await run(routineAgentTools.revise, {
      threadId: thread._id,
      routineId: id,
      name: "Inbox digest",
      when: "Every day at 8am",
      whenPreview: "Every day at 8:00",
      ...routineWhenModel.fromWhen({
        kind: "schedule",
        every: "day",
        hour: 8,
      }),
    });
    expect(row("routines", id)).toMatchObject({
      name: "Inbox digest",
      status: "paused",
      pauseReason: "awaiting_approval",
      schedule: { kind: "daily", hour: 8, minute: 0 },
    });
    expect(row("routines", id).triggerKind).toBeUndefined();
  });

  test("create_routine reads clock times in the person's zone, not UTC", async () => {
    // A gym owner in Casablanca says "every morning at 7" in chat; the lead
    // names no timezone. Their app noted its zone on their profile.
    as(OWNER);
    await run(memberProfiles.noteTimezone, { timezone: "Africa/Casablanca" });
    const thread = await fakeThread({ createdBy: OWNER, status: "progress" });
    const toolCtx = {
      ...ctx,
      runQuery: (ref: unknown, args: unknown) =>
        agentToolCall(ref, args) ?? (ctx.runQuery as Call)(ref, args),
      runMutation: (ref: unknown, args: unknown) =>
        agentToolCall(ref, args) ?? (ctx.runMutation as Call)(ref, args),
    };
    const tools = routineAgentTools.buildRoutineAgentTools(
      toolCtx as never,
      {
        threadId: thread._id,
        turn: { toolCalls: [], actions: [] },
        report: () => undefined,
      } as never
    );
    const result = (await tools.create_routine?.execute?.(
      {
        instruction: "Text me who missed 3 classes in a row.",
        when: "every morning at 7",
      },
      { toolCallId: "call_1", messages: [] }
    )) as { ok: boolean; routine_id: Id<"routines"> };
    expect(result.ok).toBe(true);
    expect(row("routines", result.routine_id)).toMatchObject({
      timezone: "Africa/Casablanca",
      schedule: { kind: "daily", hour: 7, minute: 0 },
    });
  });

  test("the app's zone fills an empty profile once and never replaces a typed one", async () => {
    as(OWNER);
    await run(memberProfiles.noteTimezone, { timezone: "Europe/Paris" });
    await run(memberProfiles.noteTimezone, { timezone: "Asia/Tokyo" });
    await run(memberProfiles.noteTimezone, { timezone: "Not/AZone" });
    const profiles = rows("memberProfiles").filter(
      (item) => item.userId === OWNER
    );
    expect(profiles).toHaveLength(1);
    expect(profiles[0]?.timezone).toBe("Europe/Paris");
  });

  test("a thread nobody opened can't own a routine", async () => {
    const thread = await fakeThread();
    expect(
      await errorText(
        run(routineAgentTools.propose, {
          threadId: thread._id,
          name: "x",
          prompt: "y",
          when: "When a message lands in my inbox",
          whenPreview: "When a message lands in your inbox",
          ...routineWhenModel.fromWhen({ kind: "inbox_message" }),
        })
      )
    ).toContain("nobody to own");
  });
});

describe("file activity", () => {
  test("moves read as plain lines relative to the folders", () => {
    const roots = ["/Users/dana/Downloads", "/Users/dana/Documents/Invoices"];
    expect(
      routineFiles.actionSummary(
        "/Users/dana/Downloads/invoice.pdf",
        "/Users/dana/Documents/Invoices/2026-12/2026-12 Acme invoice.pdf",
        roots
      )
    ).toBe("Sorted 'invoice.pdf' → 2026-12/2026-12 Acme invoice.pdf");
    expect(
      routineFiles.actionSummary(
        "/Users/dana/Downloads/scan.pdf",
        "/Users/dana/Downloads/2026-12 Lease.pdf",
        roots
      )
    ).toBe("Renamed 'scan.pdf' → 2026-12 Lease.pdf");
  });
});

describe("Ask me first on a folder run's moves", () => {
  const gate = async (threadId: unknown, askFirst?: string) =>
    await run<{ ok: boolean; approvalId?: string | null; message?: string }>(
      routineFiles.moveGate,
      { threadId, ...(askFirst ? { askFirst } : {}) }
    );

  test("a move under one of the person's lines waits for a yes, used once", async () => {
    const id = await create(FOLDER);
    const { threadId } = await fireEvent(id, pdfEvent(), "file:a");
    // Under none of the lines: it just moves.
    expect(await gate(threadId, "none")).toEqual({
      ok: true,
      approvalId: null,
    });
    // Left out, or under a line: refused until someone says yes.
    for (const declared of [undefined, "moving or deleting my files"]) {
      // biome-ignore lint/performance/noAwaitInLoops: two calls, in order.
      const refused = await gate(threadId, declared);
      expect(refused.ok).toBe(false);
      expect(refused.message).toContain('{kind: "file_move"}');
    }
    const approvalId = await db.insert("threadActivities", {
      threadId,
      organizationId: row("threads", threadId).organizationId,
      type: "approval",
      at: NOW,
      authorId: "lead",
      question: "I'm about to move receipts.pdf into Documents.",
      detail: "",
      state: "pending",
      purpose: { kind: "file_move" },
    });
    const waiting = await gate(threadId, "moving or deleting my files");
    expect(waiting.ok).toBe(false);
    expect(waiting.message).toContain("still waiting");
    await db.patch("threadActivities", approvalId, {
      state: "approved",
      resolvedAt: NOW + 1,
    });
    expect(await gate(threadId, "moving or deleting my files")).toEqual({
      ok: true,
      approvalId,
    });
    // A yes is used up by the move it allowed.
    await db.patch("threadActivities", approvalId, { consumedAt: NOW + 2 });
    expect((await gate(threadId, "moving or deleting my files")).ok).toBe(
      false
    );
  });
});

describe("routine names from the two sentences", () => {
  test("what + when, a 'when' that already says what, and long words", () => {
    expect(
      routineNameOf("Tell my team I'm in.", "when I join the office Wi-Fi")
    ).toBe("Tell my team I'm in when I join the office Wi-Fi");
    expect(
      routineNameOf(
        "rename and file it",
        "when a PDF lands in this folder, rename and file it"
      )
    ).toBe("Rename and file it when a PDF lands in this folder");
    // Both boxes say what to do: the person's "What should happen?" wins,
    // the "When…" box gives only its condition.
    expect(
      routineNameOf(
        "Tell me what changed",
        "When my report file changes, tell me"
      )
    ).toBe("Tell me what changed when my report file changes");
    // Only the "When…" box: its own instruction leads.
    expect(routineNameOf("", "When I join my Wi-Fi called Cafe, say hi")).toBe(
      "Say hi when I join my Wi-Fi called Cafe"
    );
    expect(
      routineNameOf(
        "Send me a summary",
        "Every morning at 9, send me a summary"
      )
    ).toBe("Send me a summary every morning at 9");
    expect(routineNameOf("", "Tell me when my battery is below 20%")).toBe(
      "Tell me when my battery is below 20%"
    );
    expect(routineNameOf("", "every weekday at 9am")).toBe(
      "Every weekday at 9am"
    );
    expect(routineNameOf("post the sales summary", "")).toBe(
      "Post the sales summary"
    );
    const long = routineNameOf(
      "Read every new support email, sort it by urgency and draft a reply for each one",
      "every morning"
    );
    expect(long.length).toBeLessThanOrEqual(ROUTINE_NAME_SOFT_MAX);
    expect(long.startsWith("Read every new support email")).toBe(true);
    expect(long.endsWith(" ")).toBe(false);
  });
});
