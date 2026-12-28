import { describe, expect, test } from "bun:test";
import { withReservedNumber } from "#/lib/create-thread.ts";

const ARGS = { title: "Quarterly report", brief: "Draft it." };

describe("withReservedNumber", () => {
  test("creates with the reserved number", async () => {
    const sent: unknown[] = [];
    await withReservedNumber(
      () => Promise.resolve({ number: 7 }),
      (args) => {
        sent.push(args);
        return Promise.resolve({ threadId: "t" as never, key: "HND-7" });
      },
      ARGS
    );
    expect(sent).toEqual([{ ...ARGS, number: 7 }]);
  });

  test("still creates when reserving fails", async () => {
    const sent: unknown[] = [];
    const created = await withReservedNumber(
      () => Promise.reject(new Error("offline")),
      (args) => {
        sent.push(args);
        return Promise.resolve({ threadId: "t" as never, key: "HND-8" });
      },
      ARGS
    );
    expect(sent).toEqual([ARGS]);
    expect(created.key).toBe("HND-8");
  });
});
