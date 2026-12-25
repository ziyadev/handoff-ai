import { expect, test } from "bun:test";
import type { ChatPhase, ChatPhaseEvent } from "../src/lib/chat-phase.ts";
import {
  chatPhaseReducer,
  dockOffset,
  initialChatPhase,
  isDocked,
} from "../src/lib/chat-phase.ts";

const run = (start: ChatPhase, events: ChatPhaseEvent[]) =>
  events.reduce(chatPhaseReducer, start);

test("a new chat starts empty, an existing one in the conversation", () => {
  expect(initialChatPhase(false)).toBe("empty");
  expect(initialChatPhase(true)).toBe("conversation");
});

test("the first send docks the composer, then settles", () => {
  const docking = run("empty", [{ type: "send", reducedMotion: false }]);
  expect(docking).toBe("docking");
  expect(isDocked(docking)).toBe(true);
  expect(chatPhaseReducer(docking, { type: "docked" })).toBe("conversation");
});

test("reduced motion skips the glide", () => {
  expect(run("empty", [{ type: "send", reducedMotion: true }])).toBe(
    "conversation"
  );
});

test("sends after the first one don't move anything", () => {
  expect(run("conversation", [{ type: "send", reducedMotion: false }])).toBe(
    "conversation"
  );
  expect(run("conversation", [{ type: "docked" }])).toBe("conversation");
  expect(run("empty", [{ type: "docked" }])).toBe("empty");
});

test("a failed first send brings the greeting back", () => {
  expect(
    run("empty", [{ type: "send", reducedMotion: false }, { type: "failed" }])
  ).toBe("empty");
  expect(isDocked("empty")).toBe(false);
});

test("opening and resetting", () => {
  expect(run("empty", [{ type: "open" }])).toBe("conversation");
  expect(run("conversation", [{ type: "reset" }])).toBe("empty");
});

test("dockOffset is the distance back to where the composer was", () => {
  expect(dockOffset(300.4, 700)).toBe(-400);
  expect(dockOffset(700, 700)).toBe(0);
});
