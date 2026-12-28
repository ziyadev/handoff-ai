import { describe, expect, test } from "bun:test";
import { askedFor, askOutcome } from "../src/lib/ask";
import type { MessageAsk, Participant } from "../src/lib/thread-types";
import { YOU_ID } from "../src/lib/thread-types";

// The "Needs your input" card: who it waits on and its settled line.

const person = (id: string, name: string): Participant => ({
  color: "blue",
  handle: name.toLowerCase(),
  id,
  kind: "human",
  name,
});
const byId = new Map<string, Participant>([
  [YOU_ID, person(YOU_ID, "Dana Lee")],
  ["user:sam", person("user:sam", "Sam Ortiz")],
]);
const open: MessageAsk = {
  state: "open",
  askedIds: [YOU_ID],
  choices: ["Merge anyway", "Leave it open"],
};

describe("ask card", () => {
  test("an open ask has no outcome and says who it waits on", () => {
    expect(askOutcome(open, byId)).toBeNull();
    expect(askedFor(open, byId)).toBe("for you");
    expect(askedFor({ ...open, askedIds: [YOU_ID, "user:sam"] }, byId)).toBe(
      "for you and Sam Ortiz"
    );
    expect(askedFor({ ...open, askedIds: ["user:sam"] }, byId)).toBe(
      "for Sam Ortiz"
    );
    expect(askedFor({ ...open, askedIds: [] }, byId)).toBeNull();
  });

  test("a settled ask closes down to one line", () => {
    expect(
      askOutcome(
        {
          ...open,
          state: "answered",
          answeredById: YOU_ID,
          answer: "Merge anyway",
        },
        byId
      )
    ).toEqual({ kind: "answered", text: "Answered by you: “Merge anyway”" });
    expect(
      askOutcome({ ...open, state: "answered", answeredById: "user:sam" }, byId)
        ?.text
    ).toBe("Answered by Sam Ortiz");
    expect(askOutcome({ ...open, state: "superseded" }, byId)?.kind).toBe(
      "superseded"
    );
    expect(askOutcome({ ...open, state: "closed" }, byId)?.text).toBe(
      "No longer needed"
    );
  });
});
