import { describeSchedule } from "@handoff/backend/convex/routineSchedule";
import { describeTrigger } from "@handoff/backend/convex/routineTriggers";
import { formatAgo } from "#/lib/repositories.ts";
import type { RoutineRow } from "#/lib/routines.ts";

// How a routine starts and how it's doing, in plain words, for the routine
// list and page: "When a PDF is added to Downloads", "Watching · last run
// 2m ago · 14 files handled". Kept out of lib/routines.ts so the trigger
// module loads with the routine pages only.

/** The routine runs on events (not a schedule, not only Run now). */
export const isEventRoutine = (routine: RoutineRow): boolean => {
  const kind = routine.trigger?.kind ?? "schedule";
  return kind !== "schedule" && kind !== "manual";
};

/** "Weekdays at 09:00 (Europe/Paris)" or "When a PDF is added to Downloads". */
export const routineWhen = (routine: RoutineRow): string =>
  describeTrigger(
    routine.trigger ?? { kind: "schedule" },
    describeSchedule(routine.schedule, routine.timezone)
  );

export type WatchTone = "ok" | "error" | "off";

/** "Watching", "Listening", "Can't watch the folder" or "Paused". */
export const watchState = (
  routine: RoutineRow
): { label: string; message?: string; tone: WatchTone } => {
  if (routine.status !== "active") {
    return { label: "Paused", tone: "off" };
  }
  if (routine.trigger?.kind !== "folder") {
    return { label: "Listening", tone: "ok" };
  }
  if (routine.watch?.state === "error") {
    return {
      label: "Can't watch the folder",
      message: routine.watch.message,
      tone: "error",
    };
  }
  if (routine.watch?.state === "watching") {
    return { label: "Watching", tone: "ok" };
  }
  return {
    label: "Starting to watch",
    message: "Handoff starts watching within a few seconds while it's open.",
    tone: "ok",
  };
};

const handledLine = (routine: RoutineRow): string | null => {
  const count = routine.eventsHandled ?? 0;
  if (count === 0) {
    return null;
  }
  if (routine.trigger?.kind === "folder") {
    return `${count} ${count === 1 ? "file" : "files"} handled`;
  }
  return `${count} handled`;
};

/** "Watching · last run 2m ago · 14 files handled". */
export const watchLine = (routine: RoutineRow, now: number): string => {
  const last = routine.lastEventAt ?? routine.lastRunAt;
  return [
    watchState(routine).label,
    last === undefined ? "no runs yet" : `last run ${formatAgo(last, now)}`,
    handledLine(routine),
  ]
    .filter(Boolean)
    .join(" · ");
};
