import { describe, expect, test } from "bun:test";
import {
  formatElapsed,
  stepCount,
  stepText,
  workedFor,
} from "../src/components/thread/work-steps";
import type { Activity, MessageActivity } from "../src/lib/thread-types";
import type { FinishedTurn } from "../src/lib/turn-work";
import { placeTurnWork } from "../src/lib/turn-work";

const message = (
  id: string,
  authorId: string,
  time: number
): MessageActivity => ({
  at: "",
  authorId,
  body: id,
  id,
  time,
  type: "message",
});

const turn = (
  id: string,
  startedAt: number,
  endedAt: number,
  agentKey = "handoff"
): FinishedTurn => ({
  _id: id,
  agentKey,
  endedAt,
  startedAt,
  total: 2,
  steps: [
    { label: "Thinking", phase: "thinking", startedAt, endedAt: startedAt + 1 },
    {
      label: "Designing the app",
      phase: "tool",
      startedAt: startedAt + 1,
      endedAt,
    },
  ],
});

describe("worked for", () => {
  test("elapsed time reads like a person would say it", () => {
    expect(formatElapsed(800)).toBe("1s");
    expect(formatElapsed(42_000)).toBe("42s");
    expect(formatElapsed(72_000)).toBe("1m 12s");
    expect(formatElapsed(120_000)).toBe("2m");
    expect(formatElapsed(3_780_000)).toBe("1h 3m");
    expect(stepText({ label: "Saving records", count: 3 })).toBe(
      "Saving records (3)"
    );
    expect(stepText({ label: "Thinking" })).toBe("Thinking");
    expect(stepCount(1)).toBe("1 step");
    expect(workedFor({ ...turn("t", 0, 0), total: 6 }, 72_000)).toBe(
      "Worked for 1m 12s · 6 steps"
    );
  });
});

describe("placeTurnWork", () => {
  test("each summary goes over the reply its turn posted", () => {
    const activities: Activity[] = [
      message("ask-1", "viewer", 1000),
      message("reply-1", "handoff", 9000),
      message("ask-2", "viewer", 20_000),
      message("note", "fixer", 21_000),
      message("reply-2", "handoff", 40_000),
      message("ask-3", "viewer", 50_000),
    ];
    const placed = placeTurnWork(
      activities,
      [
        turn("a", 1500, 8000),
        turn("b", 20_500, 39_000),
        turn("c", 51_000, 60_000),
      ],
      "viewer"
    );
    // Turn a's reply landed just after its last step (within the grace).
    expect(placed.get("reply-1")?._id).toBe("a");
    // Turn b: its own agent's message, not another agent's line before it.
    expect(placed.get("reply-2")?._id).toBe("b");
    expect(placed.has("note")).toBe(false);
    // Turn c posted nothing yet: no summary anywhere.
    expect([...placed.values()].map((item) => item._id)).toEqual(["a", "b"]);
  });

  test("without its agent's message, the first row it added carries it", () => {
    const activities: Activity[] = [
      message("ask", "viewer", 1000),
      message("card", "system", 5000),
    ];
    const placed = placeTurnWork(activities, [turn("a", 1500, 6000)], "viewer");
    expect(placed.get("card")?._id).toBe("a");
  });
});
