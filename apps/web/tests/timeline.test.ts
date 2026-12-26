import { describe, expect, test } from "bun:test";
import { followStep } from "../src/hooks/use-stick-to-bottom";
import { freshPlace, parseMemory, trimMemory } from "../src/lib/thread-memory";
import type { Activity, MessageActivity } from "../src/lib/thread-types";
import type { DraftSlot } from "../src/lib/timeline-rows";
import {
  answerersOf,
  chatTypingKeys,
  continuesMessage,
  createEntrances,
  DRAFT_HOLD_MS,
  drawnTypingRows,
  firstUnseen,
  foldQuiet,
  lingeringWriters,
  nextDraftSlots,
  openingStart,
  sameFaces,
  sentMessage,
  unseenCount,
  WRITING_LINGER_MS,
} from "../src/lib/timeline-rows";
import {
  extendWindow,
  holdWindow,
  joinPages,
  keepIdentity,
  LATEST,
} from "../src/lib/timeline-window";

const message = (
  id: string,
  authorId: string,
  time = 0,
  more: Partial<MessageActivity> = {}
): Activity => ({
  at: "10:00",
  authorId,
  body: id,
  id,
  time,
  type: "message",
  ...more,
});

const row = (_id: string, at: number, body = _id) => ({ _id, at, body });

describe("timeline window", () => {
  test("pages join oldest first without repeats", () => {
    const joined = joinPages(
      [row("e", 5), row("f", 6)],
      [
        [row("c", 3), row("d", 4), row("e", 5)],
        [row("a", 1), row("b", 2)],
      ]
    );
    expect(joined.map((item) => item._id).join("")).toBe("abcdef");
  });

  test("unchanged rows stay the same objects across queries", () => {
    const first = [row("a", 1), row("b", 2)];
    const known = new Map(first.map((item) => [item._id, item]));
    const kept = keepIdentity(known, [row("a", 1), row("b", 2, "edited")]);
    expect(kept[0]).toBe(first[0] as (typeof kept)[0]);
    expect(kept[1]).toEqual(row("b", 2, "edited"));
  });

  test("holding fixes the start once; loading older adds each page once", () => {
    const held = holdWindow(LATEST, 50);
    expect(held).toEqual({ before: [], from: 50 });
    expect(holdWindow(held, 70)).toBe(held);
    const extended = extendWindow(held, 50);
    expect(extended).toEqual({ before: [50], from: 50 });
    expect(extendWindow(extended, 50)).toBe(extended);
    expect(extendWindow(extended, 20).before).toEqual([50, 20]);
    expect(extendWindow(LATEST, undefined)).toBe(LATEST);
  });
});

describe("draft slots", () => {
  const writing = new Set(["bot"]);
  const nobody = new Set<string>();
  const asked = [message("old", "bot"), message("q", "me")];
  const step = (
    slots: readonly DraftSlot[],
    activities: Activity[],
    who: ReadonlySet<string>,
    now: number
  ) => nextDraftSlots(slots, { activities, now, writing: who });

  test("the message takes over its draft's row", () => {
    const open = step([], asked, writing, 1);
    expect(open).toHaveLength(1);
    expect(open[0]?.messageId).toBeUndefined();
    expect(step(open, asked, writing, 2)).toBe(open);
    const landed = [...asked, message("new", "bot")];
    const posted = step(open, landed, writing, 3);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ key: open[0]?.key, messageId: "new" });
    // The next reply opens a row of its own.
    const cleared = step(posted, landed, nobody, 4);
    const again = step(cleared, landed, writing, 5);
    expect(again).toHaveLength(2);
    expect(again[1]?.afterKey).toBe("new");
  });

  test("a draft without a message is held a moment, then goes", () => {
    const open = step([], asked, writing, 0);
    const held = step(open, asked, nobody, 10);
    expect(held).toHaveLength(1);
    expect(step(held, asked, nobody, 10 + DRAFT_HOLD_MS)).toHaveLength(0);
    expect(step(held, asked, writing, 20)[0]?.goneAt).toBeUndefined();
  });

  test("an older message never takes the row when the window moved on", () => {
    const open = step([], asked, writing, 0);
    expect(step(open, [message("old", "bot")], writing, 1)).toBe(open);
  });

  test("a sent message keeps its place when its real row lands", () => {
    const sent = message("pending", "me", 0, { clientKey: "k", pending: true });
    const open = step([], [sent], writing, 0);
    const real = message("real", "me", 0, { clientKey: "k" });
    const posted = step(open, [real, message("new", "bot")], writing, 1);
    expect(posted[0]?.messageId).toBe("new");
  });
});

describe("rows", () => {
  test("messages by one author close together share a header", () => {
    const first = message("a", "me", 0);
    const minute = 60_000;
    expect(continuesMessage(first, { authorId: "me", time: minute })).toBe(
      true
    );
    expect(continuesMessage(first, { authorId: "bot", time: minute })).toBe(
      false
    );
    expect(continuesMessage(first, { authorId: "me", time: 6 * minute })).toBe(
      false
    );
    expect(continuesMessage(undefined, { authorId: "me", time: 0 })).toBe(
      false
    );
  });

  test("only rows added at the end ease in", () => {
    const entrances = createEntrances();
    entrances(["b", "c"]);
    const seen = entrances(["a", "b", "c", "d"]);
    expect([...seen.entries()].filter(([, enters]) => enters)).toEqual([
      ["d", true],
    ]);
  });
});

describe("answerersOf", () => {
  const agent = (id: string, more = {}) => ({
    handle: id,
    id,
    kind: "orchestrator",
    status: "idle",
    ...more,
  });
  const agents = [
    agent("lead", { isLead: true }),
    agent("spec"),
    agent("worker", { kind: "worker", orchestratorId: "spec" }),
    agent("off", { status: "paused" }),
  ];

  test.each([
    ["hello", ["lead"]],
    ["hey @spec", ["spec"]],
    ["@worker how far?", ["spec"]],
    ["@someone look", []],
    ["@off there?", []],
    ["@lead and @spec", ["lead", "spec"]],
  ])("%j wakes %j", (text, ids) => {
    expect(answerersOf(text, agents, false)).toEqual(ids);
  });

  test("a parked thread is answered by its lead only", () => {
    expect(answerersOf("@spec hi", agents, true)).toEqual([]);
    expect(answerersOf("hi", agents, true)).toEqual(["lead"]);
  });
});

describe("followStep", () => {
  test("closes the gap evenly and lands on the end", () => {
    let position = 0;
    let frames = 0;
    let previous = 0;
    while (position < 200 && frames < 100) {
      previous = position;
      position = followStep(position, 200, 16.7);
      expect(position).toBeGreaterThan(previous);
      frames += 1;
    }
    expect(position).toBe(200);
    expect(frames).toBeLessThan(35);
  });
});

describe("daily use", () => {
  const event = (id: string, time = 0, actorId = "bot"): Activity => ({
    actorId,
    at: "",
    id,
    kind: "status",
    text: id,
    time,
    type: "event",
  });
  const shape = (rows: ReturnType<typeof foldQuiet>) =>
    rows.map((item) =>
      Array.isArray(item) ? item.map((entry) => entry.id).join("+") : item.id
    );

  test("runs of quiet entries fold; the plan and the New line split them", () => {
    const items = [
      message("a", "me"),
      event("1"),
      event("2"),
      message("b", "bot"),
      event("3"),
      event("4"),
      event("5"),
      event("6"),
    ];
    const none = () => false;
    expect(shape(foldQuiet(items, none))).toEqual([
      "a",
      "1",
      "2",
      "b",
      "3+4+5+6",
    ]);
    expect(shape(foldQuiet(items, none, "4"))).toEqual([
      "a",
      "1",
      "2",
      "b",
      "3",
      "4+5+6",
    ]);
    expect(shape(foldQuiet(items, (item) => item.id === "5"))).toEqual([
      "a",
      "1",
      "2",
      "b",
      "3",
      "4",
      "5",
      "6",
    ]);
  });

  test("new since the last visit skips one's own entries", () => {
    const items = [
      message("a", "bot", 10),
      message("b", "me", 20),
      message("c", "bot", 30),
      event("d", 40),
    ];
    expect(firstUnseen(items, 10, "me")).toBe("c");
    expect(unseenCount(items, 10, "me")).toBe(2);
    expect(firstUnseen(items, 40, "me")).toBeUndefined();
    expect(firstUnseen(items, undefined, "me")).toBeUndefined();
  });

  test("Up walks back through one's own messages", () => {
    const items = [message("a", "me"), message("b", "bot"), message("c", "me")];
    expect(sentMessage(items, "me", 0)).toBe("c");
    expect(sentMessage(items, "me", 1)).toBe("a");
    expect(sentMessage(items, "me", 2)).toBeUndefined();
  });
});

describe("thread memory", () => {
  test("malformed storage is dropped field by field", () => {
    expect(parseMemory("not json")).toEqual({});
    expect(parseMemory("[1]")).toEqual({});
    const entry = parseMemory(
      JSON.stringify({
        t: { draft: "hi", place: { id: 3 }, seenAt: "x", usedAt: 5 },
      })
    ).t;
    expect(entry).toMatchObject({ draft: "hi" });
    expect(entry).not.toHaveProperty("place", { id: 3 });
    expect(entry).not.toHaveProperty("seenAt", "x");
  });

  test("old threads go first, unsent messages last", () => {
    const kept = trimMemory(
      { a: { usedAt: 1, draft: "x" }, b: { usedAt: 2 }, c: { usedAt: 3 } },
      2
    );
    expect(Object.keys(kept).sort()).toEqual(["a", "c"]);
  });

  test("a place expires after a day", () => {
    const place = { at: 0, id: "a", offset: 4, window: { before: [] } };
    expect(freshPlace({ place }, 1000)).toBe(place);
    expect(freshPlace({ place }, 2 * 86_400_000)).toBeUndefined();
  });
});

describe("steady participants", () => {
  const agent = { id: "lead", name: "Handoff", status: "idle" };
  const people = (value: object) => new Map([["lead", value]]);

  test("what an agent does changes nothing; who it is does", () => {
    const before = people(agent);
    expect(
      sameFaces(before, people({ ...agent, live: {}, status: "working" }))
    ).toBe(true);
    expect(sameFaces(before, people({ ...agent, name: "Lead" }))).toBe(false);
    expect(sameFaces(before, people({ ...agent, slug: "lead" }))).toBe(false);
    expect(sameFaces(before, new Map())).toBe(false);
  });
});

describe("the first paint", () => {
  const items = Array.from({ length: 100 }, (_, index) => ({
    id: `a${index}`,
  }));

  test("starts near the end, or above the entry it opens at", () => {
    expect(openingStart(items, [undefined])).toBe(80);
    expect(openingStart(items, ["a50", undefined])).toBe(42);
    expect(openingStart(items, ["a95", "a3"])).toBe(0);
    expect(openingStart(items, ["gone"])).toBe(80);
    expect(openingStart(items.slice(0, 5), [undefined])).toBe(0);
  });
});

describe("chat typing rows after a handover", () => {
  const typing = [
    { key: "handoff", state: "exiting" },
    { key: "fixer", state: "shown" },
  ];
  test("only whoever answers now (and anyone just asked) may show", () => {
    expect(chatTypingKeys(undefined, new Map())).toBeUndefined();
    expect([
      ...(chatTypingKeys("fixer", new Map([["fixer", 1]])) ?? []),
    ]).toEqual(["fixer"]);
  });
  test("the row of the one that handed the chat over leaves at once", () => {
    const only = chatTypingKeys("fixer", new Map([["fixer", 1]]));
    // Still lingering in the presence transition (minimum time, exit fade):
    // not drawn next to the new speaker's row.
    expect(
      drawnTypingRows(typing, new Set(), only).map((item) => item.key)
    ).toEqual(["fixer"]);
    // Asked again (an @mention), it may show.
    const askedBack = chatTypingKeys("fixer", new Map([["handoff", 2]]));
    expect(drawnTypingRows(typing, new Set(), askedBack)).toHaveLength(2);
  });
  test("a reply streaming in draws its own row; outside a chat nothing is limited", () => {
    expect(
      drawnTypingRows(typing, new Set(["fixer"]), undefined).map(
        (item) => item.key
      )
    ).toEqual(["handoff"]);
  });
});

describe("lingeringWriters", () => {
  test("an agent counts as writing a while after its reply stopped streaming", () => {
    const last = new Map<string, number>();
    expect([...lingeringWriters(last, ["lead"], 1000)]).toEqual(["lead"]);
    // The draft cleared (the message is landing): still one row, the reply's.
    expect([...lingeringWriters(last, [], 1500)]).toEqual(["lead"]);
    expect([
      ...lingeringWriters(last, [], 1000 + WRITING_LINGER_MS - 1),
    ]).toEqual(["lead"]);
    // Working on after that: its own row may show again.
    expect([...lingeringWriters(last, [], 1000 + WRITING_LINGER_MS)]).toEqual(
      []
    );
    expect(last.size).toBe(0);
  });
});
