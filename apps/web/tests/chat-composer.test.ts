import { expect, test } from "bun:test";
import { CHAT_HUMAN_MESSAGE_MAX } from "@handoff/backend/convex/threadModel";
import {
  BIG_PASTE_CHARS,
  chatDraftKey,
  escapeStops,
  filterCommands,
  filterMentionables,
  isBigPaste,
  isTooLongToSend,
  looksLikeSecret,
  mentionAt,
  mentionedIn,
  pastedFileName,
  rotatingPlaceholder,
  SLASH_COMMANDS,
  slashAt,
  spliceText,
  submitMode,
  withoutMention,
} from "../src/components/chat/composer/composer-logic.ts";

test("a slash command opens only as the whole message", () => {
  expect(slashAt("/", 1)).toEqual({ query: "", start: 0 });
  expect(slashAt("/ta", 3)).toEqual({ query: "ta", start: 0 });
  expect(slashAt("  /fol", 6)).toEqual({ query: "fol", start: 2 });
  expect(slashAt("look in src/app", 15)).toBeNull();
  expect(slashAt("/task now", 9)).toBeNull();
});

test("a mention opens after a space or at the start, never in an email", () => {
  expect(mentionAt("@", 1)).toEqual({ query: "", start: 0 });
  expect(mentionAt("ask @rev", 8)).toEqual({ query: "rev", start: 4 });
  expect(mentionAt("mail me@example", 15)).toBeNull();
  // The caret decides: text after it doesn't count.
  expect(mentionAt("ask @rev please", 8)).toEqual({ query: "rev", start: 4 });
});

test("commands match by name, label and keyword, prefix matches first", () => {
  expect(filterCommands(SLASH_COMMANDS, "")).toHaveLength(
    SLASH_COMMANDS.length
  );
  expect(filterCommands(SLASH_COMMANDS, "ta").map((c) => c.id)).toEqual([
    "task",
    "attach",
  ]);
  expect(filterCommands(SLASH_COMMANDS, "repo").map((c) => c.id)).toEqual([
    "folder",
  ]);
  expect(filterCommands(SLASH_COMMANDS, "image").map((c) => c.id)).toEqual([
    "attach",
  ]);
  expect(filterCommands(SLASH_COMMANDS, "zzz")).toEqual([]);
  // A command's own name wins over another's keyword.
  expect(filterCommands(SLASH_COMMANDS, "agent")[0]?.id).toBe("new-agent");
  expect(filterCommands(SLASH_COMMANDS, "team")[0]?.id).toBe("new-team");
});

test("mentionables match handle or name, case-insensitive", () => {
  const items = [
    { id: "1", handle: "fixer", name: "Fixer" },
    { id: "2", handle: "reviewer", name: "Code reviewer" },
  ];
  expect(filterMentionables(items, "FI").map((i) => i.id)).toEqual(["1"]);
  expect(filterMentionables(items, "code").map((i) => i.id)).toEqual(["2"]);
  expect(filterMentionables(items, "")).toHaveLength(2);
});

test("spliceText replaces a range and reports the caret", () => {
  expect(spliceText("ask @re now", 4, 7, "@reviewer ")).toEqual({
    text: "ask @reviewer  now",
    caret: 14,
  });
});

test("big pastes are long or many lines", () => {
  expect(isBigPaste("short")).toBe(false);
  expect(isBigPaste("x".repeat(BIG_PASTE_CHARS))).toBe(true);
  expect(isBigPaste(Array.from({ length: 50 }, () => "a").join("\n"))).toBe(
    true
  );
});

test("pasted files get unique names", () => {
  expect(pastedFileName([])).toBe("Pasted text.txt");
  expect(pastedFileName(["Pasted text.txt"])).toBe("Pasted text 2.txt");
  expect(pastedFileName(["Pasted text.txt", "Pasted text 2.txt"])).toBe(
    "Pasted text 3.txt"
  );
});

test("placeholders rotate and wrap", () => {
  const hints = ["a", "b", "c"];
  expect(rotatingPlaceholder(hints, 0)).toBe("a");
  expect(rotatingPlaceholder(hints, 4)).toBe("b");
  expect(rotatingPlaceholder([], 3)).toBe("");
});

test("drafts are kept per person and per chat", () => {
  expect(chatDraftKey("u1")).toBe("handoff:chat-draft:u1:new");
  expect(chatDraftKey("u1", "t9")).toBe("handoff:chat-draft:u1:t9");
});

test("the tray lists each mentioned agent once and removing one drops its token", () => {
  const roles = [
    { id: "1", handle: "tester", name: "Tester" },
    { id: "2", handle: "writer", name: "Writer" },
  ];
  const text = "@writer and @tester, then @writer again (mail@tester.dev)";
  expect(mentionedIn(text, roles).map((role) => role.id)).toEqual(["2", "1"]);
  expect(withoutMention("@writer fix it", "writer")).toBe("fix it");
  expect(withoutMention("ask @tester now", "tester")).toBe("ask now");
});

test("the send button becomes Stop while Handoff works and nothing is typed", () => {
  expect(submitMode({ hasText: false, working: false })).toBe("send");
  expect(submitMode({ hasText: true, working: false })).toBe("send");
  expect(submitMode({ hasText: false, working: true })).toBe("stop");
  // Typed text still goes out: Handoff reads it on its next turn.
  expect(submitMode({ hasText: true, working: true })).toBe("send");
});

test("Esc stops Handoff unless a composer menu takes it", () => {
  expect(escapeStops({ menuOpen: false, working: true })).toBe(true);
  expect(escapeStops({ menuOpen: true, working: true })).toBe(false);
  expect(escapeStops({ menuOpen: false, working: false })).toBe(false);
});

test("a message too long to send goes in as a file instead", () => {
  expect(isTooLongToSend("x".repeat(CHAT_HUMAN_MESSAGE_MAX))).toBe(false);
  expect(isTooLongToSend("x".repeat(CHAT_HUMAN_MESSAGE_MAX + 1))).toBe(true);
});

test("passwords and API keys are spotted before they're sent", () => {
  for (const text of [
    "my openai key is sk-proj-AbC123xYz987SECRETkey000111222",
    "token ghp_abcdefghijklmnopqrstuvwxyz0123",
    "AKIAIOSFODNN7EXAMPLE is the access key",
    "my gmail password is Hunter2!2026",
    "Password: correct-horse",
    "mon mot de passe est soleil123",
    "-----BEGIN OPENSSH PRIVATE KEY-----",
  ]) {
    expect([text, looksLikeSecret(text)]).toEqual([text, true]);
  }
  for (const text of [
    "help me sell my knitted scarves",
    "I forgot my password, how do I reset it?",
    "the sk-8 park is closed",
    "change the password field label",
  ]) {
    expect([text, looksLikeSecret(text)]).toEqual([text, false]);
  }
});
