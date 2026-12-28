import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import type { Id } from "../convex/_generated/dataModel";
import type { RoutineTrigger } from "../convex/routineModel";
import { cleanTrigger, describeTrigger } from "../convex/routineTriggers";
import type { WhenContext } from "../convex/routineWhenModel";
import {
  builderJsonSchema,
  builtInPlan,
  checkPlan,
  describeWhen,
  nowLine,
  parseBuilderReply,
  understandLocally,
  WHEN_EXAMPLES,
} from "../convex/routineWhenModel";
import { errorText, reset, routines, row, rows, run } from "./schedule-harness";

// The single "When…" box (docs/triggers.md): sentences a person types,
// first-timer phrasings included, map onto a built-in detector without a
// model; the rest go to the trigger builder, whose structured reply is
// validated and bounded in code. Written checks (`script` triggers) are
// cleaned, braked by their cooldown and listed for the desktop host; old
// routines get their words by migration.

const migrations = await import("../convex/migrations");

const NOW = Date.UTC(2026, 11, 28, 12, 0);

const DESKTOP: WhenContext = {
  desktop: true,
  timezone: "Europe/Paris",
  places: {
    home: "/Users/dana",
    downloads: "/Users/dana/Downloads",
    desktop: "/Users/dana/Desktop",
    documents: "/Users/dana/Documents",
    pictures: "/Users/dana/Pictures",
  },
};
const WEB: WhenContext = { desktop: false, timezone: "UTC", places: {} };

const ready = (text: string, ctx = DESKTOP) => {
  const result = understandLocally(text, ctx);
  if (result.status !== "ready") {
    throw new Error(`"${text}" -> ${JSON.stringify(result)}`);
  }
  return result.plan;
};

const SCRIPT: RoutineTrigger = {
  kind: "script",
  code: 'const w = await ctx.wifi(); return { fired: w.name === "Office", details: w.name ? "Connected to " + w.name : "Not on Wi-Fi" };',
  everySeconds: 30,
  network: false,
  cooldownSeconds: 60,
};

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

describe("sentences Handoff knows by heart", () => {
  test("the chips under the box all work", () => {
    const kinds = WHEN_EXAMPLES.map((text) => understandLocally(text, DESKTOP));
    expect(kinds.map((result) => result.status)).toEqual([
      "ready",
      "ask_builder",
      "ready",
      "ask_builder",
      "ready",
    ]);
  });

  test("a folder sentence becomes the folder detector, with the instruction split off", () => {
    const plan = ready("when a PDF lands in this folder, rename and file it");
    expect(plan.needsFolder).toBe(true);
    expect(plan.instruction).toBe("rename and file it");
    expect(plan.trigger).toMatchObject({
      kind: "folder",
      fileTypes: "pdf",
      changes: ["added"],
    });
    const downloads = ready("When a file lands in Downloads");
    expect(downloads.trigger).toMatchObject({
      kind: "folder",
      path: "/Users/dana/Downloads",
      fileTypes: "any",
    });
    expect(downloads.preview).toContain("Downloads");
  });

  test("first-timer phrasings", () => {
    expect(
      ready("rename and file it whenever a PDF is downloaded")
    ).toMatchObject({
      instruction: "rename and file it",
      trigger: {
        kind: "folder",
        path: "/Users/dana/Downloads",
        fileTypes: "pdf",
      },
    });
    expect(
      ready("When a screenshot is saved to my desktop").trigger
    ).toMatchObject({
      kind: "folder",
      path: "/Users/dana/Desktop",
      fileTypes: "images",
    });
    expect(ready("When a .csv lands in ~/Exports").trigger).toMatchObject({
      kind: "folder",
      path: "/Users/dana/Exports",
      glob: "*.csv",
    });
    expect(
      ready("every time a photo is added to Pictures").trigger
    ).toMatchObject({
      kind: "folder",
      path: "/Users/dana/Pictures",
    });
    expect(ready("only when I press run now").trigger.kind).toBe("manual");
    expect(ready("when a task fails").trigger).toEqual({
      kind: "task_finished",
      outcome: "failed",
    });
    expect(ready("When something lands in my Inbox").trigger.kind).toBe(
      "inbox_message"
    );
  });

  test("clock sentences", () => {
    expect(ready("Every weekday at 9am").schedule).toEqual({
      kind: "weekdays",
      hour: 9,
      minute: 0,
    });
    expect(
      ready("Every Monday, Wednesday and Friday at 5:30pm").schedule
    ).toEqual({
      kind: "weekly",
      days: [1, 3, 5],
      hour: 17,
      minute: 30,
    });
    expect(ready("every morning").schedule).toEqual({
      kind: "daily",
      hour: 8,
      minute: 0,
    });
    expect(ready("at 7pm").schedule).toEqual({
      kind: "daily",
      hour: 19,
      minute: 0,
    });
    expect(ready("every 2 hours").schedule).toEqual({
      kind: "custom",
      cron: "0 */2 * * *",
    });
    expect(ready("every hour").schedule).toEqual({ kind: "hourly", minute: 0 });
    expect(ready("Every weekday at 9am").timezone).toBe("Europe/Paris");
  });

  test("too often, empty, or a computer thing on the website: said plainly, with the nearest option", () => {
    expect(understandLocally("every 15 minutes", DESKTOP)).toMatchObject({
      status: "unsupported",
      suggestion: "Every hour",
    });
    expect(understandLocally("   ", DESKTOP).status).toBe("unsupported");
    expect(
      understandLocally("When a file lands in Downloads", WEB).status
    ).toBe("unsupported");
  });

  test("anything else goes to the builder: Wi-Fi, battery, email, odd ideas", () => {
    for (const text of [
      "When I join the office Wi-Fi",
      "When my battery drops below 20%",
      "When a new email from my accountant arrives",
      "when my phone plugs in over USB",
      "when Spotify starts playing",
      "if bitcoin goes over 100k",
    ]) {
      expect(understandLocally(text, DESKTOP).status).toBe("ask_builder");
    }
  });
});

describe("the trigger builder's reply", () => {
  test("its JSON schema has the three answers", () => {
    const schema = JSON.stringify(builderJsonSchema());
    for (const kind of ["check", "built_in", "unsupported"]) {
      expect(schema).toContain(kind);
    }
  });

  test("a check is validated and bounded in code", () => {
    const reply = parseBuilderReply(
      `\`\`\`json\n${JSON.stringify({
        kind: "check",
        preview: "I'll start when you join the Office Wi-Fi.",
        everySeconds: 30,
        network: false,
        code: SCRIPT.kind === "script" ? SCRIPT.code : "",
        instruction: "post my check-in",
      })}\n\`\`\``
    );
    expect(reply?.kind).toBe("check");
    if (reply?.kind !== "check") {
      return;
    }
    expect(checkPlan(reply)).toMatchObject({
      source: "check",
      instruction: "post my check-in",
      trigger: {
        kind: "script",
        everySeconds: 30,
        network: false,
        cooldownSeconds: 60,
      },
    });
    // Out of bounds: refused, never clamped silently into something else.
    expect(
      parseBuilderReply(
        JSON.stringify({
          kind: "check",
          preview: "x",
          everySeconds: 1,
          code: "return true;",
        })
      )
    ).toBeNull();
    expect(parseBuilderReply("Sure! I'd watch your Wi-Fi.")).toBeNull();
    expect(
      parseBuilderReply(JSON.stringify({ kind: "run_shell", code: "rm -rf /" }))
    ).toBeNull();
  });

  test("a built-in reply goes through the same detectors", () => {
    const reply = parseBuilderReply(
      JSON.stringify({
        kind: "built_in",
        preview: "I'll start every Friday at 17:00.",
        when: { kind: "schedule", every: "week", days: [5], hour: 17 },
      })
    );
    expect(reply?.kind).toBe("built_in");
    if (reply?.kind !== "built_in") {
      return;
    }
    expect(builtInPlan(reply, "Europe/Paris")).toMatchObject({
      trigger: { kind: "schedule" },
      schedule: { kind: "weekly", days: [5], hour: 17 },
      timezone: "Europe/Paris",
    });
  });

  test("unsupported comes back with a plain message and a nearest option", () => {
    expect(
      parseBuilderReply(
        JSON.stringify({
          kind: "unsupported",
          message: "Handoff can't see your phone's location.",
          suggestion: "When I join the office Wi-Fi",
        })
      )
    ).toEqual({
      kind: "unsupported",
      message: "Handoff can't see your phone's location.",
      suggestion: "When I join the office Wi-Fi",
    });
  });

  test("the test run reads as one plain line", () => {
    expect(nowLine({ fired: false, details: "Connected to Home-WiFi." })).toBe(
      "Right now: Connected to Home-WiFi."
    );
    expect(nowLine({ fired: true })).toBe("Right now: it's true.");
  });
});

describe("written checks as routines", () => {
  test("cleaned: code required, bounded, intervals clamped, desktop only", () => {
    expect(
      cleanTrigger(
        {
          ...SCRIPT,
          everySeconds: 1,
          cooldownSeconds: 10_000_000,
        } as RoutineTrigger,
        { desktop: true }
      )
    ).toEqual({
      ok: {
        ...SCRIPT,
        everySeconds: 10,
        cooldownSeconds: 86_400,
      } as RoutineTrigger,
    });
    expect(
      cleanTrigger({ ...SCRIPT, code: "  " } as RoutineTrigger, {
        desktop: true,
      })
    ).toHaveProperty("error");
    expect(
      cleanTrigger({ ...SCRIPT, code: "x".repeat(7000) } as RoutineTrigger, {
        desktop: true,
      })
    ).toHaveProperty("error");
    expect(cleanTrigger(SCRIPT, { desktop: false })).toHaveProperty("error");
    expect(describeTrigger(SCRIPT)).toBe(
      "When the condition you described comes true"
    );
  });

  test("saved with its words, listed for the computer, braked by its cooldown", async () => {
    const { routineId } = await run<{ routineId: Id<"routines"> }>(
      routines.create,
      {
        name: "Office check-in",
        prompt: "Post my check-in to the team.",
        schedule: { kind: "hourly", minute: 0 },
        timezone: "UTC",
        trigger: SCRIPT,
        when: "When I join the office Wi-Fi",
        whenPreview: "I'll start when you join the Office Wi-Fi.",
      }
    );
    expect(row("routines", routineId)).toMatchObject({
      triggerKind: "script",
      when: "When I join the office Wi-Fi",
      whenPreview: "I'll start when you join the Office Wi-Fi.",
    });
    const listed = await run<{ routineId: string; trigger: RoutineTrigger }[]>(
      routines.watchList,
      {}
    );
    expect(listed.map((item) => item.trigger.kind)).toEqual(["script"]);
    const fire = async (key: string) =>
      await run<{ status: string }>(routines.fireEvent, {
        routineId,
        eventKey: key,
        event: {
          kind: "script",
          summary: "Connected to Office",
          details: "Connected to Office",
        },
      });
    expect((await fire("check:a:1")).status).toBe("started");
    expect((await fire("check:a:1")).status).toBe("duplicate");
    expect((await fire("check:a:2")).status).toBe("skipped");
    const runsNow = rows("routineRuns").filter(
      (item) => item.routineId === routineId
    );
    expect(runsNow.map((item) => item.reason ?? item.status)).toEqual([
      "started",
      "rate_limited",
    ]);
    expect(runsNow[0]?.event).toMatchObject({
      kind: "script",
      details: "Connected to Office",
    });
  });

  test("a website deployment can't save one", async () => {
    delete process.env.HANDOFF_DESKTOP;
    expect(
      await errorText(
        run(routines.create, {
          name: "x",
          prompt: "y",
          schedule: { kind: "hourly", minute: 0 },
          timezone: "UTC",
          trigger: SCRIPT,
        })
      )
    ).toContain("desktop app");
  });
});

describe("routines saved before the box", () => {
  test("get their words from their trigger, once", async () => {
    const make = async (trigger: RoutineTrigger, when?: string) =>
      (
        await run<{ routineId: Id<"routines"> }>(routines.create, {
          name: "Old",
          prompt: "Do it.",
          schedule: { kind: "weekdays", hour: 9, minute: 0 },
          timezone: "UTC",
          trigger,
          ...(when ? { when, whenPreview: "kept" } : {}),
        })
      ).routineId;
    const clock = await make({ kind: "schedule" });
    const folder = await make({
      kind: "folder",
      path: "/Users/dana/Downloads",
      fileTypes: "pdf",
      changes: ["added"],
      subfolders: false,
      settleSeconds: 3,
      catchUp: false,
      maxPerMinute: 10,
    });
    const typed = await make(
      { kind: "schedule" },
      "Every weekday at 9am please"
    );
    const first = await run<{ filled: number }>(
      migrations.routineWhenWordsNow,
      {}
    );
    expect(first.filled).toBe(2);
    expect(row("routines", clock)).toMatchObject({
      when: "Every weekday at 9:00",
      whenPreview: "I'll start it every weekday at 9:00.",
    });
    expect(row("routines", folder).when).toBe(
      "When a PDF is added in Downloads"
    );
    expect(row("routines", typed)).toMatchObject({
      when: "Every weekday at 9am please",
      whenPreview: "kept",
    });
    expect(
      (await run<{ filled: number }>(migrations.routineWhenWordsNow, {})).filled
    ).toBe(0);
    expect(
      describeWhen({ kind: "manual" }, { kind: "hourly", minute: 0 }).when
    ).toBe("Only when I press Run now");
  });
});
