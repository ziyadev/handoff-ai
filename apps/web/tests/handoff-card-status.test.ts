import { expect, test } from "bun:test";
import {
  handoffCardFooter,
  handoffCardOpen,
} from "../src/lib/handoff-card-status";

// The hand-off card's footer: how the work ended (read live from the
// backend) wins over what the card's specialist was last seen doing, so a
// cancelled, failed or finished hand-off never reads "Working".

test("a cancelled hand-off says Cancelled, even while its agent still looks busy", () => {
  const footer = handoffCardFooter({
    recalled: false,
    reportedAt: undefined,
    settled: { status: "cancelled" },
    specialistState: "working",
  });
  expect(footer).toEqual({
    kind: "settled",
    status: "cancelled",
    label: "Cancelled",
    tone: "default",
  });
  expect(handoffCardOpen(footer)).toBe(false);
});

test("done and failed carry their words, tone and result", () => {
  expect(
    handoffCardFooter({
      recalled: false,
      reportedAt: "3:42 PM",
      settled: { status: "done", detail: "Shipped: RX-1." },
      specialistState: "done",
    })
  ).toEqual({
    kind: "settled",
    status: "done",
    label: "Done",
    tone: "green",
    detail: "Shipped: RX-1.",
  });
  expect(
    handoffCardFooter({
      recalled: true,
      reportedAt: undefined,
      settled: { status: "failed" },
      specialistState: "paused",
    })
  ).toMatchObject({ kind: "settled", label: "Failed", tone: "red" });
});

test("while the work is open the card follows recall, report, then the agent", () => {
  const open = {
    recalled: false,
    reportedAt: undefined,
    specialistState: "working" as const,
  };
  for (const settled of [null, undefined]) {
    const footer = handoffCardFooter({ ...open, settled });
    expect(footer).toEqual({ kind: "live", state: "working" });
    expect(handoffCardOpen(footer)).toBe(true);
  }
  expect(handoffCardFooter({ ...open, settled: null, recalled: true })).toEqual(
    { kind: "recalled" }
  );
  expect(
    handoffCardFooter({ ...open, settled: null, reportedAt: "9:01 AM" })
  ).toEqual({ kind: "reported", at: "9:01 AM" });
  expect(
    handoffCardFooter({
      ...open,
      settled: null,
      specialistState: undefined,
    })
  ).toEqual({ kind: "none" });
});
