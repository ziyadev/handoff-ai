import { describe, expect, test } from "bun:test";
import { turnFailureOf } from "#/components/thread/error-note.tsx";

describe("turnFailureOf", () => {
  test("splits a reply that couldn't be written into a title and its reason", () => {
    expect(
      turnFailureOf(
        "Couldn't reply: the AI subscription's sign-in expired or was signed out (sign in again under Settings > AI accounts). Reply here to try again."
      )
    ).toEqual({
      title: "Couldn't reply",
      reason:
        "The AI subscription's sign-in expired or was signed out (sign in again under Settings > AI accounts).",
      signIn: true,
    });
  });

  test("a reason without a sign-in offers no AI accounts link", () => {
    expect(
      turnFailureOf(
        "Couldn't reply: the model took too long. Reply here to try again."
      )
    ).toMatchObject({ reason: "The model took too long.", signIn: false });
  });

  test("other escalations stay quiet lines", () => {
    expect(turnFailureOf("asked Handoff to check with you")).toBeUndefined();
  });
});
