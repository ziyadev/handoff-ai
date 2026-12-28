import { expect, test } from "bun:test";
import { sendTargetOf } from "../src/lib/thread-send-target.ts";

test("a chat sends to its id before the thread has loaded", () => {
  // A busy backend answers threads.get late: Enter must still send.
  expect(sendTargetOf(undefined, { id: "chat_1" })).toBe("chat_1");
});

test("the loaded thread wins, and a key alone names nothing yet", () => {
  expect(sendTargetOf("thread_1", { id: "chat_1" })).toBe("thread_1");
  expect(sendTargetOf("thread_1", "HND-12")).toBe("thread_1");
  expect(sendTargetOf(undefined, "HND-12")).toBeUndefined();
  expect(sendTargetOf(undefined, undefined)).toBeUndefined();
});
