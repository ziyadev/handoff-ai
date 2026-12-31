import { describe, expect, test } from "bun:test";
import { chatStageOf } from "../src/lib/chat-stage";
import type { Activity, EventKind } from "../src/lib/thread-types";
import {
  awaitsChatReply,
  awaitsReply,
  showsPendingRow,
} from "../src/lib/timeline-rows";

const message = (id: string, authorId: string): Activity => ({
  at: "10:00",
  authorId,
  body: id,
  id,
  time: 0,
  type: "message",
});

const event = (id: string, kind: EventKind): Activity => ({
  at: "10:00",
  id,
  kind,
  text: kind,
  time: 0,
  type: "event",
});

describe("awaitsReply", () => {
  test("the viewer's message waits until someone answers it", () => {
    expect(awaitsReply([message("a", "me")], "me")).toBe(true);
    expect(awaitsReply([message("a", "me"), message("b", "lead")], "me")).toBe(
      false
    );
    expect(awaitsReply([], "me")).toBe(false);
  });

  test("bookkeeping after it (routed, a memory) doesn't end the wait", () => {
    expect(
      awaitsReply(
        [message("a", "me"), event("r", "routed"), event("m", "memory")],
        "me"
      )
    ).toBe(true);
  });

  test("a failure note, a stop or a sign-in card ends it", () => {
    for (const kind of ["escalated", "stopped", "browser-signin"] as const) {
      expect(awaitsReply([message("a", "me"), event("e", kind)], "me")).toBe(
        false
      );
    }
  });
});

describe("awaitsChatReply", () => {
  const sent = [message("a", "me"), message("b", "lead"), message("c", "me")];

  test("a follow-up to the chat's answerer shows thinking at once", () => {
    // Asked for an answer the moment it is sent (use-asked-agents), before
    // the server has started its turn: the thinking row holds the slot.
    expect(awaitsChatReply(sent, "me", new Map([["lead", 1]]), "lead")).toBe(
      true
    );
    expect(awaitsChatReply(sent, "me", new Map(), "lead")).toBe(true);
  });

  test("an @mention of someone else shows that one's row instead", () => {
    expect(
      awaitsChatReply(sent, "me", new Map([["designer", 1]]), "lead")
    ).toBe(false);
  });

  test("nothing waits once the reply is in", () => {
    expect(
      awaitsChatReply(sent.slice(0, 2), "me", new Map([["lead", 1]]), "lead")
    ).toBe(false);
  });
});

describe("showsPendingRow", () => {
  test("the thinking row holds the slot until a live row is on screen", () => {
    expect(showsPendingRow(true, [], 0)).toBe(true);
    // A live row still on its way out doesn't speak for the answerer.
    expect(showsPendingRow(true, [{ state: "exiting" }], 0)).toBe(true);
    expect(showsPendingRow(true, [{ state: "shown" }], 0)).toBe(false);
  });

  test("a reply streaming in takes over; nothing shows when not wanted", () => {
    expect(showsPendingRow(true, [], 1)).toBe(false);
    expect(showsPendingRow(false, [], 0)).toBe(false);
  });
});

describe("chatStageOf", () => {
  test("Home and a chat show the chat, in front", () => {
    expect(chatStageOf("/dashboard", null, true)).toEqual({ behind: false });
    expect(chatStageOf("/chat/abc", null, false)).toEqual({
      behind: false,
      chatId: "abc",
    });
  });

  test("behind the desktop Settings window: the chat it was opened from", () => {
    expect(chatStageOf("/settings/appearance", "/chat/abc?x=1", true)).toEqual({
      behind: true,
      chatId: "abc",
    });
    expect(chatStageOf("/settings", "/agents", true)).toEqual({
      behind: true,
    });
  });

  test("other pages, and Settings on the web, show no chat", () => {
    expect(chatStageOf("/agents", null, true)).toBeUndefined();
    expect(chatStageOf("/settings", "/chat/abc", false)).toBeUndefined();
    expect(chatStageOf("/chat/abc/extra", null, true)).toBeUndefined();
  });
});
