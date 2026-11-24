import { describe, expect, test } from "bun:test";
import type { RoutineSchedule } from "../convex/routineSchedule";
import {
  describeSchedule,
  isTimeZone,
  MIN_INTERVAL_MS,
  nextRuns,
  scheduleError,
  toCron,
} from "../convex/routineSchedule";

// Routine schedules (docs/plans/routines.md 1): presets compile to 5-field
// crons, custom crons are restricted and at least an hour apart, next runs
// follow the timezone across DST, descriptions are hand-rolled.

const NOW = Date.UTC(2026, 10, 24, 12, 0);
const HOUR = 3_600_000;

const daily = (hour: number, minute: number): RoutineSchedule => ({
  kind: "daily",
  hour,
  minute,
});
const custom = (cron: string): RoutineSchedule => ({ kind: "custom", cron });

describe("presets", () => {
  test("compile to 5-field crons", () => {
    expect(toCron({ kind: "hourly", minute: 15 })).toBe("15 * * * *");
    expect(toCron(daily(9, 5))).toBe("5 9 * * *");
    expect(toCron({ kind: "weekdays", hour: 8, minute: 30 })).toBe(
      "30 8 * * 1-5"
    );
    expect(
      toCron({ kind: "weekly", days: [5, 1, 3], hour: 9, minute: 0 })
    ).toBe("0 9 * * 1,3,5");
    expect(toCron(custom("  0   9 1 * *  "))).toBe("0 9 1 * *");
  });

  test("descriptions name the time and the timezone", () => {
    expect(describeSchedule({ kind: "hourly", minute: 5 }, "UTC")).toBe(
      "Every hour at :05 (UTC)"
    );
    expect(describeSchedule(daily(9, 0), "Europe/Paris")).toBe(
      "Daily at 09:00 (Europe/Paris)"
    );
    expect(
      describeSchedule({ kind: "weekdays", hour: 9, minute: 0 }, "UTC")
    ).toBe("Weekdays at 09:00 (UTC)");
    expect(
      describeSchedule(
        { kind: "weekly", days: [0, 5, 1, 3], hour: 18, minute: 30 },
        "UTC"
      )
    ).toBe("Mon, Wed, Fri, Sun at 18:30 (UTC)");
    expect(
      describeSchedule(
        { kind: "weekly", days: [1, 2, 3, 4, 5], hour: 9, minute: 0 },
        "UTC"
      )
    ).toBe("Weekdays at 09:00 (UTC)");
    expect(describeSchedule(custom("0 9 1 * *"), "UTC")).toBe(
      "Custom: 0 9 1 * * (UTC)"
    );
  });
});

describe("validation", () => {
  test("valid presets and crons pass", () => {
    expect(scheduleError({ kind: "hourly", minute: 0 }, "UTC", NOW)).toBeNull();
    expect(scheduleError(daily(23, 59), "Asia/Tokyo", NOW)).toBeNull();
    expect(
      scheduleError(
        { kind: "weekly", days: [0, 6], hour: 0, minute: 0 },
        "UTC",
        NOW
      )
    ).toBeNull();
    expect(scheduleError(custom("0 */2 * * *"), "UTC", NOW)).toBeNull();
    expect(scheduleError(custom("30 9 1,15 * *"), "UTC", NOW)).toBeNull();
  });

  test("preset fields must be in range", () => {
    expect(scheduleError({ kind: "hourly", minute: 60 }, "UTC", NOW)).toBe(
      "Pick a minute between 0 and 59."
    );
    expect(scheduleError(daily(24, 0), "UTC", NOW)).toBe(
      "Pick an hour between 0 and 23."
    );
    expect(scheduleError(daily(9, 1.5), "UTC", NOW)).toBe(
      "Pick a minute between 0 and 59."
    );
    const weekly = (days: number[]): RoutineSchedule => ({
      kind: "weekly",
      days,
      hour: 9,
      minute: 0,
    });
    expect(scheduleError(weekly([]), "UTC", NOW)).toBe(
      "Pick at least one day."
    );
    expect(scheduleError(weekly([1, 1]), "UTC", NOW)).toBe(
      "Pick each day at most once."
    );
    expect(scheduleError(weekly([7]), "UTC", NOW)).toBe(
      "Days run from 0 (Sunday) to 6 (Saturday)."
    );
  });

  test("custom crons: 5 fields of digits and * , / - only", () => {
    expect(scheduleError(custom(""), "UTC", NOW)).toBe(
      "Enter a cron expression."
    );
    expect(scheduleError(custom("0 9 * *"), "UTC", NOW)).toBe(
      "Use exactly 5 fields: minute hour day-of-month month day-of-week."
    );
    expect(scheduleError(custom("0 0 9 * * *"), "UTC", NOW)).toBe(
      "Use exactly 5 fields: minute hour day-of-month month day-of-week."
    );
    for (const cron of ["0 9 * * MON", "0 9 L * *", "0 9 ? * *", "@daily"]) {
      expect(scheduleError(custom(cron), "UTC", NOW)).not.toBeNull();
    }
    expect(scheduleError(custom("0 99 * * *"), "UTC", NOW)).toStartWith(
      "Invalid cron expression"
    );
    expect(scheduleError(custom("0 0 31 2 *"), "UTC", NOW)).toBe(
      "This schedule never runs."
    );
  });

  test("custom crons run at most once an hour", () => {
    expect(scheduleError(custom("*/30 * * * *"), "UTC", NOW)).toBe(
      "Routines run at most once an hour."
    );
    expect(scheduleError(custom("0,59 * * * *"), "UTC", NOW)).toBe(
      "Routines run at most once an hour."
    );
    expect(scheduleError(custom("0 * * * *"), "UTC", NOW)).toBeNull();
    expect(MIN_INTERVAL_MS).toBe(HOUR);
  });

  test("timezones must be IANA names", () => {
    expect(isTimeZone("Europe/Paris")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
    expect(scheduleError(daily(9, 0), "Mars/Olympus", NOW)).toBe(
      "Pick a valid timezone."
    );
  });
});

describe("next runs", () => {
  test("strictly after `from`, in the timezone", () => {
    expect(nextRuns(daily(9, 0), "Europe/Paris", NOW, 2)).toEqual([
      Date.UTC(2026, 10, 25, 8),
      Date.UTC(2026, 10, 26, 8),
    ]);
    const at = Date.UTC(2026, 10, 25, 8);
    expect(nextRuns(daily(9, 0), "Europe/Paris", at, 1)).toEqual([
      Date.UTC(2026, 10, 26, 8),
    ]);
  });

  test("weekdays skip the weekend", () => {
    // Fri Nov 27 2026, 10:00 UTC: next are Mon Nov 30 and Tue Dec 1.
    const friday = Date.UTC(2026, 10, 27, 10);
    expect(
      nextRuns({ kind: "weekdays", hour: 9, minute: 0 }, "UTC", friday, 2)
    ).toEqual([Date.UTC(2026, 10, 30, 9), Date.UTC(2026, 11, 1, 9)]);
  });

  test("a daily time follows the wall clock across DST", () => {
    // New York leaves DST on Sun Nov 1 2026: 09:00 is 13:00Z, then 14:00Z.
    const before = Date.UTC(2026, 9, 31, 12);
    expect(nextRuns(daily(9, 0), "America/New_York", before, 2)).toEqual([
      Date.UTC(2026, 9, 31, 13),
      Date.UTC(2026, 10, 1, 14),
    ]);
  });

  test("a time in the repeated hour runs once; hourly stays an hour apart", () => {
    const start = Date.UTC(2026, 10, 1, 4);
    const runs = nextRuns(daily(1, 30), "America/New_York", start, 2);
    expect(runs).toEqual([
      Date.UTC(2026, 10, 1, 5, 30),
      Date.UTC(2026, 10, 2, 6, 30),
    ]);
    const hourly = nextRuns(
      { kind: "hourly", minute: 15 },
      "America/New_York",
      start,
      4
    );
    for (let index = 1; index < hourly.length; index += 1) {
      expect(hourly[index] - hourly[index - 1]).toBe(HOUR);
    }
  });

  test("a time skipped by spring-forward runs once that day", () => {
    // New York springs forward on Sun Mar 8 2026: 02:30 doesn't exist.
    const start = Date.UTC(2026, 2, 8, 0);
    const [first] = nextRuns(daily(2, 30), "America/New_York", start, 1);
    expect(first).toBeGreaterThan(start);
    expect(first).toBeLessThan(Date.UTC(2026, 2, 9, 0));
  });

  test("invalid input gives no runs", () => {
    expect(nextRuns(daily(9, 0), "Mars/Olympus", NOW, 3)).toEqual([]);
    expect(nextRuns(custom("nope"), "UTC", NOW, 3)).toEqual([]);
    expect(nextRuns(daily(9, 0), "UTC", NOW, 0)).toEqual([]);
  });
});
