import { z } from "zod";
import type {
  FolderChange,
  FolderFileType,
  FolderTrigger,
  RoutineTrigger,
} from "./routineModel";
import {
  FOLDER_CHANGES,
  FOLDER_FILE_TYPES,
  MAX_PER_MINUTE_DEFAULT,
  SETTLE_SECONDS_DEFAULT,
  WATCH_COOLDOWN_DEFAULT,
  WATCH_EVERY_DEFAULT,
  WATCH_EVERY_MAX,
  WATCH_EVERY_MIN,
  WATCHER_CODE_MAX,
  WHEN_PREVIEW_MAX,
  WHEN_TEXT_MAX,
} from "./routineModel";
import type { RoutineSchedule } from "./routineSchedule";
import { isTimeZone } from "./routineSchedule";

// "When should this run?" in the person's own words -> what Handoff watches
// (docs/triggers.md). One mechanism for every condition:
//
// 1. `understandLocally` maps the common sentences onto a built-in detector
//    with no model call: a schedule ("every weekday at 9am"), a folder ("when
//    a PDF lands in Downloads"), a finished task, the Inbox, a form entry.
// 2. Anything else goes to the trigger builder (routineWhen.ts): a model
//    answering a strict JSON schema (`builderReplySchema`) that either picks
//    a built-in or writes a small check (`script`) against the watcher's
//    ctx (probes for Wi-Fi, battery, power, running apps, USB, files, web
//    pages). The desktop host test-runs it in its sandbox before the person
//    sees it. Or it says plainly that Handoff can't notice that, with the
//    nearest thing it can.
//
// Every plan carries a plain preview ("I'll watch Downloads and start each
// time a PDF is added") the person approves once. Pure module: the web app
// and the tests import it.

/** A trigger the builder chose, with what the person sees and approves. */
export interface WhenPlan {
  /** What to do, when the sentence also said it ("…, rename and file it"). */
  instruction?: string;
  /** The folder isn't known yet ("this folder"): the person picks it. */
  needsFolder?: boolean;
  /** For `script`: what the check saw on its test run ("Right now: …"). */
  now?: string;
  /** "I'll watch Downloads and start each time a PDF is added." */
  preview: string;
  /** Schedule routines: when to run (the routine's `schedule`). */
  schedule?: RoutineSchedule;
  /** `built_in`: a detector Handoff has; `check`: one the builder wrote. */
  source: "built_in" | "check";
  /** Schedule routines: the zone it's read in. */
  timezone?: string;
  trigger: RoutineTrigger;
}

export interface WhenUnsupported {
  message: string;
  /** The nearest thing Handoff can watch, as a "When…" sentence. */
  suggestion?: string;
}

export interface WhenContext {
  /** False on the website: nothing on a computer can be watched. */
  desktop: boolean;
  /** This computer's usual folders: downloads, desktop, documents, pictures, home. */
  places: Readonly<Partial<Record<string, string>>>;
  timezone: string;
}

/** Chips under the "When…" box. */
export const WHEN_EXAMPLES: readonly string[] = [
  "When a file lands in Downloads",
  "When I join the office Wi-Fi",
  "Every weekday at 9am",
  "When my battery drops below 20%",
  "When a task finishes",
];

/** Chips for the website (no computer to watch). */
export const WHEN_EXAMPLES_WEB: readonly string[] = [
  "Every weekday at 9am",
  "Every Monday at 8:30am",
  "When a task finishes",
  "When something lands in my Inbox",
];

// ---- Splitting "when" from "what" -----------------------------------------------

const LEADING_WHEN =
  /^(?:only\s+)?(?:when(?:ever)?|every\s+time|each\s+time|as\s+soon\s+as|any\s*time|if|once)\s+/iu;
const CONDITION_START =
  /^(?:only\s+)?(?:when(?:ever)?|every|each|as\s+soon\s+as|any\s*time|if|once|on|at|daily|hourly|weekly|monthly)\b/iu;
/** A comma that continues a list ("every Monday, Wednesday at 9"), not a new clause. */
const LIST_CONTINUES =
  /^(?:and\b|or\b|at\b|in\b|on\b|from\b|\d|mon|tue|wed|thu|fri|sat|sun)/iu;
const LATER_WHEN =
  /\s+(?:when(?:ever)?|every\s+time|each\s+time|as\s+soon\s+as)\s+/iu;
const CLAUSE_BREAK = /[,;]|\sthen\s/u;
const CLAUSE_LEAD = /^(?:[,;]|\sthen)\s*/u;
const THEN_LEAD = /^then\s+/iu;
const TRAILING_DOT = /[.!]+$/u;
const SPACES = /\s+/gu;

/** "when a PDF lands in X, rename it" -> condition + instruction. */
export const splitWhen = (
  text: string
): { condition: string; instruction?: string } => {
  const clean = text.replace(SPACES, " ").trim().replace(TRAILING_DOT, "");
  if (CONDITION_START.test(clean)) {
    let from = 0;
    while (from < clean.length) {
      const at = clean.slice(from).search(CLAUSE_BREAK);
      if (at < 0) {
        break;
      }
      const cut = from + at;
      const rest = clean
        .slice(cut)
        .replace(CLAUSE_LEAD, "")
        .replace(THEN_LEAD, "");
      if (rest && !LIST_CONTINUES.test(rest)) {
        return { condition: clean.slice(0, cut).trim(), instruction: rest };
      }
      from = cut + 1;
    }
    return { condition: clean };
  }
  const later = LATER_WHEN.exec(clean);
  if (later && later.index > 0) {
    return {
      condition: clean.slice(later.index).trim(),
      instruction: clean.slice(0, later.index).trim(),
    };
  }
  return { condition: clean };
};

const conditionWords = (condition: string): string =>
  condition.replace(LEADING_WHEN, "").trim();

// ---- Schedules -------------------------------------------------------------------

const DAY_NAMES: readonly [RegExp, number][] = [
  [/\bsun(?:day)?s?\b/iu, 0],
  [/\bmon(?:day)?s?\b/iu, 1],
  [/\btue(?:s|sday)?s?\b/iu, 2],
  [/\bwed(?:nesday)?s?\b/iu, 3],
  [/\bthu(?:rs?|rsday)?s?\b/iu, 4],
  [/\bfri(?:day)?s?\b/iu, 5],
  [/\bsat(?:urday)?s?\b/iu, 6],
];
const DAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
const AT_TIME =
  /\bat\s+(?<hour>\d{1,2})(?::(?<minute>\d{2}))?\s*(?<mer>a\.?m\.?|p\.?m\.?)?(?!\S)/iu;
const AM_PM_TIME =
  /\b(?<hour>\d{1,2})(?::(?<minute>\d{2}))?\s*(?<mer>a\.?m\.?|p\.?m\.?)(?!\w)/iu;
const CLOCK_TIME = /\b(?<hour>\d{1,2}):(?<minute>\d{2})\b/u;
const HOURLY_MINUTE = /:(?<minute>\d{2})\b/u;
const NOON = /\bnoon\b|\bmidday\b/iu;
const MIDNIGHT = /\bmidnight\b/iu;
const EVERY_N_MINUTES = /\bevery\s+(?<count>\d+)\s*(?:min|mins|minutes)\b/iu;
const EVERY_N_HOURS = /\bevery\s+(?<count>\d+)\s*(?:h|hrs?|hours)\b/iu;
const HOURLY = /\b(?:every\s+hour|hourly|each\s+hour|once\s+an\s+hour)\b/iu;
const WEEKDAYS =
  /\b(?:every\s+weekday|weekdays|on\s+weekdays|working\s+days?|work\s*days?|business\s+days?|mon(?:day)?\s*(?:-|to|through|thru)\s*fri(?:day)?)\b/iu;
const WEEKENDS = /\bweekends?\b/iu;
const DAILY =
  /\b(?:every\s*day|daily|each\s+day|every\s+(?:morning|evening|night|afternoon)|each\s+(?:morning|evening|night)|once\s+a\s+day)\b/iu;
const WEEKLY = /\b(?:every\s+week|weekly|once\s+a\s+week)\b/iu;
const MONTHLY =
  /\b(?:every\s+month|monthly|each\s+month|of\s+(?:every|each|the)\s+month)\b/iu;
const MONTH_DAY = /\b(?:on\s+)?(?:the\s+)?(?<day>\d{1,2})(?:st|nd|rd|th)\b/iu;
const SCHEDULE_CUE =
  /\b(?:every|each|daily|hourly|weekly|monthly|weekdays?|weekends?|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|once\s+a)\b/iu;
const ON_DAYS = /\bon\s+\w+days?\b/iu;
const STARTS_AT = /^at\b/iu;
const EVENTFUL_EVERY = /\b(?:every|each)\s+(?:time|new)\b/iu;
const PART_OF_DAY: readonly [RegExp, number][] = [
  [/\bmorning\b/iu, 8],
  [/\bafternoon\b/iu, 14],
  [/\bevening\b/iu, 18],
  [/\bnight\b/iu, 21],
];
const DEFAULT_HOUR = 9;
const NOON_HOUR = 12;
const HALF_DAY = 12;
const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const LAST_MONTH_DAY = 28;

interface Clock {
  explicit: boolean;
  hour: number;
  minute: number;
}

const toHour = (raw: number, meridiem: string | undefined): number => {
  const mark = meridiem?.toLowerCase().replaceAll(".", "");
  if (mark === "pm" && raw < HALF_DAY) {
    return raw + HALF_DAY;
  }
  if (mark === "am" && raw === HALF_DAY) {
    return 0;
  }
  return raw;
};

const validClock = (hour: number, minute: number): boolean =>
  hour < HOURS_PER_DAY && minute < MINUTES_PER_HOUR;

const clockOf = (text: string): Clock => {
  if (NOON.test(text)) {
    return { hour: NOON_HOUR, minute: 0, explicit: true };
  }
  if (MIDNIGHT.test(text)) {
    return { hour: 0, minute: 0, explicit: true };
  }
  const match = AT_TIME.exec(text) ?? AM_PM_TIME.exec(text);
  if (match) {
    const hour = toHour(Number(match.groups?.hour), match.groups?.mer);
    const minute = Number(match.groups?.minute ?? 0);
    if (validClock(hour, minute)) {
      return { hour, minute, explicit: true };
    }
  }
  const clock = CLOCK_TIME.exec(text);
  if (clock) {
    const hour = Number(clock.groups?.hour);
    const minute = Number(clock.groups?.minute);
    if (validClock(hour, minute)) {
      return { hour, minute, explicit: true };
    }
  }
  for (const [pattern, hour] of PART_OF_DAY) {
    if (pattern.test(text)) {
      return { hour, minute: 0, explicit: false };
    }
  }
  return { hour: DEFAULT_HOUR, minute: 0, explicit: false };
};

const pad = (value: number): string => String(value).padStart(2, "0");

/** "9:00", "17:30". */
const clockText = ({ hour, minute }: { hour: number; minute: number }) =>
  `${hour}:${pad(minute)}`;

const joinWords = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** "every weekday at 9:00": the schedule as the preview says it. */
export const schedulePhrase = (schedule: RoutineSchedule): string => {
  switch (schedule.kind) {
    case "hourly":
      return `every hour at :${pad(schedule.minute)}`;
    case "daily":
      return `every day at ${clockText(schedule)}`;
    case "weekdays":
      return `every weekday at ${clockText(schedule)}`;
    case "weekly": {
      const days = [...new Set(schedule.days)].sort((a, b) => a - b);
      if (days.join(",") === "0,6") {
        return `every weekend day at ${clockText(schedule)}`;
      }
      return `every ${joinWords(days.map((day) => DAY_LABELS[day] ?? "day"))} at ${clockText(schedule)}`;
    }
    default:
      return `on the schedule ${schedule.cron}`;
  }
};

type ScheduleMatch =
  | { preview: string; schedule: RoutineSchedule }
  | { unsupported: WhenUnsupported };

const daysIn = (text: string): number[] =>
  DAY_NAMES.filter(([pattern]) => pattern.test(text)).map(([, day]) => day);

const TEEN_LOW = 11;
const TEEN_HIGH = 13;
const DECIMAL = 10;
const HUNDRED = 100;

const ordinal = (day: number): string => {
  const tens = day % HUNDRED;
  if (tens >= TEEN_LOW && tens <= TEEN_HIGH) {
    return `${day}th`;
  }
  const suffixes = ["th", "st", "nd", "rd"];
  return `${day}${suffixes[day % DECIMAL] ?? "th"}`;
};

const monthlySchedule = (text: string, clock: Clock): ScheduleMatch => {
  const day = Math.min(
    LAST_MONTH_DAY,
    Math.max(1, Number(MONTH_DAY.exec(text)?.groups?.day ?? 1))
  );
  return {
    schedule: {
      kind: "custom",
      cron: `${clock.minute} ${clock.hour} ${day} * *`,
    },
    preview: `on the ${ordinal(day)} of every month at ${clockText(clock)}`,
  };
};

const periodicSchedule = (text: string): ScheduleMatch | null => {
  if (EVERY_N_MINUTES.test(text)) {
    return {
      unsupported: {
        message:
          "A routine on a clock runs at most once an hour, so every few minutes is too often.",
        suggestion: "Every hour",
      },
    };
  }
  const hours = EVERY_N_HOURS.exec(text);
  if (hours) {
    const every = Number(hours.groups?.count);
    if (every <= 1) {
      return { schedule: { kind: "hourly", minute: 0 }, preview: "every hour" };
    }
    if (every < HOURS_PER_DAY) {
      return {
        schedule: { kind: "custom", cron: `0 */${every} * * *` },
        preview: `every ${every} hours`,
      };
    }
  }
  if (HOURLY.test(text)) {
    const minute = Math.min(
      MINUTES_PER_HOUR - 1,
      Number(HOURLY_MINUTE.exec(text)?.groups?.minute ?? 0)
    );
    const schedule: RoutineSchedule = { kind: "hourly", minute };
    return { schedule, preview: schedulePhrase(schedule) };
  }
  return null;
};

const phrased = (schedule: RoutineSchedule): ScheduleMatch => ({
  schedule,
  preview: schedulePhrase(schedule),
});

/** "every weekday at 9am" -> a schedule; null when it isn't a clock time. */
export const parseSchedule = (condition: string): ScheduleMatch | null => {
  const text = conditionWords(condition);
  if (EVENTFUL_EVERY.test(condition)) {
    return null;
  }
  const periodic = periodicSchedule(text);
  if (periodic) {
    return periodic;
  }
  const clock = clockOf(text);
  const time = { hour: clock.hour, minute: clock.minute };
  if (MONTHLY.test(text)) {
    return monthlySchedule(text, clock);
  }
  if (WEEKDAYS.test(text)) {
    return phrased({ kind: "weekdays", ...time });
  }
  if (WEEKENDS.test(text)) {
    return phrased({ kind: "weekly", days: [0, 6], ...time });
  }
  const days = daysIn(text);
  const cue = SCHEDULE_CUE.test(text) || ON_DAYS.test(text);
  if (days.length > 0 && (cue || clock.explicit)) {
    return phrased({ kind: "weekly", days, ...time });
  }
  if (DAILY.test(text) || (clock.explicit && STARTS_AT.test(text))) {
    return phrased({ kind: "daily", ...time });
  }
  if (WEEKLY.test(text)) {
    return phrased({ kind: "weekly", days: [1], ...time });
  }
  return null;
};

// ---- Folders ---------------------------------------------------------------------

const FILE_KINDS: readonly [RegExp, FolderFileType][] = [
  [/\bpdfs?\b/iu, "pdf"],
  [
    /\b(?:images?|photos?|pictures?|pics?|screenshots?|png|jpe?g|heic)\b/iu,
    "images",
  ],
  [/\b(?:documents?|docs?|word\s+files?|spreadsheets?)\b/iu, "documents"],
  [
    /\b(?:files?|downloads?|anything|something|receipts?|invoices?|statements?|contracts?)\b/iu,
    "any",
  ],
];
const EXTENSION_FILE =
  /\b(?<ext>csv|zip|mp3|mp4|mov|wav|docx|xlsx|pptx|txt|json|dmg|exe|msi|epub|svg)\s+(?:files?|downloads?)\b|\.(?<dotted>csv|zip|mp3|mp4|mov|wav|docx|xlsx|pptx|txt|json|dmg|exe|msi|epub|svg)\b/iu;
const ADDED =
  /\b(?:lands?|landed|arrives?|arrived|appears?|added|saved|downloaded|dropped|put|placed|shows?\s+up|comes?\s+in|created|new|gets?\s+(?:added|saved|downloaded))\b/iu;
const CHANGED = /\b(?:changes?|changed|modified|edited|updated)\b/iu;
const DELETED = /\b(?:deleted|removed|disappears?|leaves|trashed)\b/iu;
const DOWNLOADED = /\bdownloaded\b/iu;
const KNOWN_PLACE =
  /\b(?:in|into|to|inside|on|under|from|at)\s+(?:my\s+|the\s+)?(?<place>downloads?|desktop|documents|pictures|photos|home)(?:\s+folder)?\b/iu;
const QUOTED_PATH = /["“'](?<path>[^"”']+)["”']/u;
const BARE_PATH = /(?:^|\s)(?<path>~?\/[^\s,;]+|[A-Za-z]:\\[^\s,;]*)/u;
const SOME_FOLDER =
  /\b(?:this|that|a|the|my|some|one|any)\s+(?:specific\s+|particular\s+|certain\s+)?(?:folder|directory)\b/iu;
const SUBFOLDERS =
  /\b(?:sub-?folders?|anywhere\s+in|inside\s+any|or\s+inside\s+it)\b/iu;
const PATH_SPLIT = /[\\/]/u;
const ABSOLUTE = /^(?:~?\/|[A-Za-z]:\\)/u;

const PLACE_KEYS: Readonly<Record<string, string>> = {
  download: "downloads",
  downloads: "downloads",
  desktop: "desktop",
  documents: "documents",
  pictures: "pictures",
  photos: "pictures",
  home: "home",
};
const PLACE_NAMES: Readonly<Record<string, string>> = {
  downloads: "Downloads",
  desktop: "Desktop",
  documents: "Documents",
  pictures: "Pictures",
  home: "your home folder",
};
const ONE_FILE: Record<FolderFileType, string> = {
  any: "a file",
  pdf: "a PDF",
  images: "an image",
  documents: "a document",
  custom: "a file",
};
const CHANGE_WORDS: Record<FolderChange, string> = {
  added: "added",
  changed: "changed",
  deleted: "removed",
};

const lastName = (path: string): string =>
  path.split(PATH_SPLIT).filter(Boolean).at(-1) ?? path;

const expandHome = (path: string, home: string | undefined): string =>
  path.startsWith("~") && home ? `${home}${path.slice(1)}` : path;

interface FolderPlace {
  /** "Downloads", "Invoices". */
  name: string;
  /** "" when the person picks it. */
  path: string;
}

const placeOf = (text: string, ctx: WhenContext): FolderPlace | null => {
  const quoted = QUOTED_PATH.exec(text)?.groups?.path;
  const raw =
    quoted && ABSOLUTE.test(quoted)
      ? quoted
      : BARE_PATH.exec(text)?.groups?.path;
  if (raw) {
    const path = expandHome(raw, ctx.places.home);
    return { path, name: lastName(path) };
  }
  const known = KNOWN_PLACE.exec(text)?.groups?.place?.toLowerCase();
  const key = known ? PLACE_KEYS[known] : undefined;
  if (key) {
    return { path: ctx.places[key] ?? "", name: PLACE_NAMES[key] ?? key };
  }
  if (SOME_FOLDER.test(text)) {
    return { path: "", name: "the folder you pick" };
  }
  if (DOWNLOADED.test(text)) {
    return { path: ctx.places.downloads ?? "", name: "Downloads" };
  }
  return null;
};

const changesOf = (text: string): FolderChange[] => {
  const changes: FolderChange[] = [];
  if (ADDED.test(text)) {
    changes.push("added");
  }
  if (CHANGED.test(text)) {
    changes.push("changed");
  }
  if (DELETED.test(text)) {
    changes.push("deleted");
  }
  return changes;
};

const fileKindOf = (
  text: string
): { glob?: string; type: FolderFileType } | null => {
  const extension = EXTENSION_FILE.exec(text);
  const ext = (
    extension?.groups?.ext ?? extension?.groups?.dotted
  )?.toLowerCase();
  if (ext) {
    return { type: "custom", glob: `*.${ext}` };
  }
  for (const [pattern, type] of FILE_KINDS) {
    if (pattern.test(text)) {
      return { type };
    }
  }
  return null;
};

/** "a PDF lands in Downloads" -> a folder trigger; null when it isn't about files. */
export const parseFolder = (
  condition: string,
  ctx: WhenContext
): { plan: WhenPlan } | { unsupported: WhenUnsupported } | null => {
  const text = conditionWords(condition);
  const kind = fileKindOf(text);
  const changes = changesOf(text);
  const place = placeOf(text, ctx);
  if (!(kind && place) || changes.length === 0) {
    return null;
  }
  if (!ctx.desktop) {
    return {
      unsupported: {
        message:
          "Watching a folder needs the Handoff desktop app: it watches the folder on your computer.",
        suggestion: "Every weekday at 9am",
      },
    };
  }
  const trigger: FolderTrigger = {
    kind: "folder",
    path: place.path,
    fileTypes: kind.type,
    ...(kind.glob ? { glob: kind.glob } : {}),
    changes,
    subfolders: SUBFOLDERS.test(text),
    settleSeconds: SETTLE_SECONDS_DEFAULT,
    catchUp: true,
    maxPerMinute: MAX_PER_MINUTE_DEFAULT,
  };
  return {
    plan: {
      source: "built_in",
      trigger,
      preview: folderPreview(trigger, place.name),
      ...(place.path ? {} : { needsFolder: true }),
    },
  };
};

/** "I'll watch Downloads and start each time a PDF is added (…)." */
export const folderPreview = (
  trigger: FolderTrigger,
  name?: string
): string => {
  const one = trigger.glob
    ? `a ${trigger.glob.replace("*", "")} file`
    : ONE_FILE[trigger.fileTypes];
  const verbs = joinWords(
    trigger.changes.map((change) => CHANGE_WORDS[change])
  );
  const settled = trigger.changes.includes("added")
    ? " (once it has finished saving)"
    : "";
  const where =
    name ?? (trigger.path ? lastName(trigger.path) : "the folder you pick");
  return `I'll watch ${where} and start each time ${one} is ${verbs}${settled}.`;
};

// ---- Handoff's own events --------------------------------------------------------

const MANUAL =
  /\b(?:only\s+when\s+i\s+(?:press|click|hit|tap|ask|say)|manually|on\s+demand|run\s+now)\b/iu;
const TASK = /\b(?:tasks?|jobs?)\b/iu;
const TASK_FAILED = /\b(?:fails?|failed|breaks?|errors?)\b/iu;
const TASK_DONE = /\b(?:is\s+done|gets\s+done|done|completes?|completed)\b/iu;
const TASK_FINISHED = /\b(?:finish(?:es|ed)?|ends?|ended|closes?|closed)\b/iu;
const INBOX = /\binbox\b/iu;
const INBOX_ARRIVES =
  /\b(?:lands?|arrives?|new|gets?|comes?\s+in|something|message|item)\b/iu;
const EMAIL = /\b(?:e-?mails?|gmail|outlook|mail)\b/iu;
const FORM = /\b(?:forms?|tables?|surveys?)\b/iu;
const FORM_ENTRY =
  /\b(?:entry|entries|rows?|responses?|submissions?|submitted|fills?\s+in|filled|answers?)\b/iu;
const FORM_TITLE =
  /\b(?:my|the|our)\s+(?<title>[\p{L}\d][\p{L}\d' -]{0,60}?)\s+(?:form|table|survey)\b/iu;
const GENERIC_TITLE = /^(?:new|a|an|any|one)$/iu;

const taskPlan = (text: string): WhenPlan | null => {
  if (!TASK.test(text)) {
    return null;
  }
  if (TASK_FAILED.test(text)) {
    return {
      source: "built_in",
      trigger: { kind: "task_finished", outcome: "failed" },
      preview: "I'll start each time one of your tasks fails.",
    };
  }
  if (TASK_DONE.test(text)) {
    return {
      source: "built_in",
      trigger: { kind: "task_finished", outcome: "done" },
      preview: "I'll start each time one of your tasks is done.",
    };
  }
  if (TASK_FINISHED.test(text)) {
    return {
      source: "built_in",
      trigger: { kind: "task_finished", outcome: "any" },
      preview: "I'll start each time one of your tasks finishes.",
    };
  }
  return null;
};

const formPlan = (text: string): WhenPlan | null => {
  if (!(FORM.test(text) && FORM_ENTRY.test(text))) {
    return null;
  }
  const title = FORM_TITLE.exec(text)?.groups?.title?.trim();
  const named = title && !GENERIC_TITLE.test(title) ? title : undefined;
  return {
    source: "built_in",
    trigger: {
      kind: "form_entry",
      ...(named ? { artifactTitle: named } : {}),
    },
    preview: named
      ? `I'll start each time ${named} gets a new entry.`
      : "I'll start each time one of your forms or tables gets a new entry.",
  };
};

/** "a task finishes", "something lands in my Inbox", "my Receipts form gets an entry". */
export const parseHandoffEvent = (condition: string): WhenPlan | null => {
  const text = conditionWords(condition);
  if (MANUAL.test(text)) {
    return {
      source: "built_in",
      trigger: { kind: "manual" },
      preview:
        "I won't start it by myself: press Run now whenever you want it.",
    };
  }
  const task = taskPlan(text);
  if (task) {
    return task;
  }
  if (INBOX.test(text) && INBOX_ARRIVES.test(text) && !EMAIL.test(text)) {
    return {
      source: "built_in",
      trigger: { kind: "inbox_message" },
      preview: "I'll start each time something lands in your Handoff Inbox.",
    };
  }
  return formPlan(text);
};

// ---- Routines saved before "When…" (migration, fallbacks) ------------------------

const capitalize = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1);

const TASK_PREVIEWS = {
  any: "I'll start each time one of your tasks finishes.",
  done: "I'll start each time one of your tasks is done.",
  failed: "I'll start each time one of your tasks fails.",
} as const;
const TASK_WORDS = {
  any: "When a task finishes",
  done: "When a task is done",
  failed: "When a task fails",
} as const;

/** "When…" words and a preview for a routine saved before people wrote them. */
export const describeWhen = (
  trigger: RoutineTrigger,
  schedule: RoutineSchedule
): { preview: string; when: string } => {
  switch (trigger.kind) {
    case "schedule":
      return {
        when: capitalize(schedulePhrase(schedule)),
        preview: `I'll start it ${schedulePhrase(schedule)}.`,
      };
    case "folder":
      return {
        when: `When ${trigger.glob ? `a ${trigger.glob.replace("*", "")} file` : ONE_FILE[trigger.fileTypes]} is ${joinWords(trigger.changes.map((change) => CHANGE_WORDS[change]))} in ${lastName(trigger.path)}`,
        preview: folderPreview(trigger),
      };
    case "task_finished":
      return {
        when: TASK_WORDS[trigger.outcome],
        preview: TASK_PREVIEWS[trigger.outcome],
      };
    case "inbox_message":
      return {
        when: "When something lands in my Inbox",
        preview: "I'll start each time something lands in your Handoff Inbox.",
      };
    case "form_entry": {
      const title = trigger.artifactTitle;
      return title
        ? {
            when: `When ${title} gets a new entry`,
            preview: `I'll start each time ${title} gets a new entry.`,
          }
        : {
            when: "When a form or table gets a new entry",
            preview:
              "I'll start each time one of your forms or tables gets a new entry.",
          };
    }
    case "script":
      return {
        when: "When the condition I described comes true",
        preview: `I'll check every ${trigger.everySeconds} s and start when it comes true.`,
      };
    default:
      return {
        when: "Only when I press Run now",
        preview:
          "I won't start it by myself: press Run now whenever you want it.",
      };
  }
};

// ---- Putting it together ---------------------------------------------------------

export type LocalResult =
  | { plan: WhenPlan; status: "ready" }
  | ({ status: "unsupported" } & WhenUnsupported)
  /** Not a sentence Handoff knows by heart: ask the trigger builder. */
  | { condition: string; instruction?: string; status: "ask_builder" };

const withInstruction = (
  plan: WhenPlan,
  instruction: string | undefined
): WhenPlan => (instruction ? { ...plan, instruction } : plan);

/** The person's "When…" mapped onto a built-in detector, when one fits. */
export const understandLocally = (
  text: string,
  ctx: WhenContext
): LocalResult => {
  const trimmed = text.trim().slice(0, WHEN_TEXT_MAX);
  if (trimmed.length === 0) {
    return {
      status: "unsupported",
      message: "Say when it should run, e.g. “Every weekday at 9am”.",
    };
  }
  const { condition, instruction } = splitWhen(trimmed);
  const event = parseHandoffEvent(condition);
  if (event) {
    return { status: "ready", plan: withInstruction(event, instruction) };
  }
  const folder = parseFolder(condition, ctx);
  if (folder) {
    return "plan" in folder
      ? { status: "ready", plan: withInstruction(folder.plan, instruction) }
      : { status: "unsupported", ...folder.unsupported };
  }
  const scheduled = parseSchedule(condition);
  if (scheduled) {
    if ("unsupported" in scheduled) {
      return { status: "unsupported", ...scheduled.unsupported };
    }
    return {
      status: "ready",
      plan: withInstruction(
        {
          source: "built_in",
          trigger: { kind: "schedule" },
          schedule: scheduled.schedule,
          timezone: isTimeZone(ctx.timezone) ? ctx.timezone : "UTC",
          preview: `I'll start it ${scheduled.preview}.`,
        },
        instruction
      ),
    };
  }
  return {
    status: "ask_builder",
    condition,
    ...(instruction ? { instruction } : {}),
  };
};

// ---- Built-in detectors the builder may pick (create_routine's old shape too) ------

export const whenSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("folder"),
    folder: z.string().min(1).describe("Full path of the folder to watch."),
    file_types: z.enum(FOLDER_FILE_TYPES).optional(),
    pattern: z.string().optional().describe('With "custom": e.g. "*.csv".'),
    destination: z.string().optional(),
    subfolders: z.boolean().optional(),
    changes: z.array(z.enum(FOLDER_CHANGES)).optional(),
  }),
  z.object({
    kind: z.literal("schedule"),
    every: z.enum(["hour", "day", "weekday", "week"]),
    hour: z.number().int().min(0).max(23).optional(),
    minute: z.number().int().min(0).max(59).optional(),
    days: z
      .array(z.number().int().min(0).max(6))
      .optional()
      .describe("0 = Sunday … 6 = Saturday."),
    timezone: z.string().optional(),
  }),
  z.object({
    kind: z.literal("form_entry"),
    artifact_id: z.string().optional(),
    artifact_title: z.string().optional(),
  }),
  z.object({
    kind: z.literal("task_finished"),
    outcome: z.enum(["any", "done", "failed"]).optional(),
  }),
  z.object({ kind: z.literal("inbox_message") }),
]);
export type BuiltInWhen = z.infer<typeof whenSchema>;

const DEFAULT_SCHEDULE: RoutineSchedule = { kind: "daily", hour: 9, minute: 0 };

const scheduleOf = (
  when: Extract<BuiltInWhen, { kind: "schedule" }>
): RoutineSchedule => {
  const time = { hour: when.hour ?? DEFAULT_HOUR, minute: when.minute ?? 0 };
  switch (when.every) {
    case "hour":
      return { kind: "hourly", minute: time.minute };
    case "weekday":
      return { kind: "weekdays", ...time };
    case "week":
      return {
        kind: "weekly",
        days: when.days?.length ? when.days : [1],
        ...time,
      };
    default:
      return { kind: "daily", ...time };
  }
};

/** The stored trigger, schedule and timezone a built-in `when` stands for. */
export const fromWhen = (
  when: BuiltInWhen,
  timezone = "UTC"
): { schedule: RoutineSchedule; timezone: string; trigger: RoutineTrigger } => {
  const zone = isTimeZone(timezone) ? timezone : "UTC";
  switch (when.kind) {
    case "folder":
      return {
        schedule: DEFAULT_SCHEDULE,
        timezone: zone,
        trigger: {
          kind: "folder",
          path: when.folder,
          fileTypes: when.file_types ?? "any",
          ...(when.pattern ? { glob: when.pattern } : {}),
          changes: when.changes?.length ? when.changes : ["added"],
          subfolders: when.subfolders ?? false,
          settleSeconds: SETTLE_SECONDS_DEFAULT,
          catchUp: false,
          ...(when.destination ? { destination: when.destination } : {}),
          maxPerMinute: MAX_PER_MINUTE_DEFAULT,
        },
      };
    case "schedule":
      return {
        schedule: scheduleOf(when),
        timezone:
          when.timezone && isTimeZone(when.timezone) ? when.timezone : zone,
        trigger: { kind: "schedule" },
      };
    case "form_entry":
      return {
        schedule: DEFAULT_SCHEDULE,
        timezone: zone,
        trigger: {
          kind: "form_entry",
          ...(when.artifact_id ? { artifactId: when.artifact_id } : {}),
          ...(when.artifact_title
            ? { artifactTitle: when.artifact_title }
            : {}),
        },
      };
    case "task_finished":
      return {
        schedule: DEFAULT_SCHEDULE,
        timezone: zone,
        trigger: { kind: "task_finished", outcome: when.outcome ?? "any" },
      };
    default:
      return {
        schedule: DEFAULT_SCHEDULE,
        timezone: zone,
        trigger: { kind: "inbox_message" },
      };
  }
};

// ---- The trigger builder: a model answering a strict schema ------------------------

/** The builder's one-line instruction; the schema below carries the rest. */
export const BUILDER_SYSTEM_PROMPT =
  "Turn the person's “When…” into a watcher for Handoff on their computer: prefer a built-in, else write a check, else say it's unsupported; answer only with the JSON schema.";

/** The response format's name (the desktop e2e's fake model knows it by this). */
export const BUILDER_SCHEMA_NAME = "watcher";

const CHECK_CODE_DESCRIPTION =
  "Body of `async (ctx) => {…}` returning { fired: boolean, details: string, key?: string }. fired = the condition holds now (Handoff starts once each time it turns true). details = one plain line on what it saw. key = only for 'each new thing' (newest id). No imports/require/process/Bun/globalThis/eval. ctx: platform ('windows'|'mac'|'linux'), home; await ctx.wifi() -> { name|null, note? }; ctx.battery() -> { percent|null, charging|null }; ctx.apps() -> running app names; ctx.usb() -> device names; ctx.exists(path), ctx.stat(path) -> { size, modifiedAt, isFolder }|null, ctx.list(folder), ctx.readText(path); ctx.run(cmd, args) read-only system tools only; ctx.fetch(url) -> { status, text } only with network; ctx.state: object kept between checks.";

const builderReplySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("check"),
    preview: z
      .string()
      .min(1)
      .describe(
        "One plain sentence starting with I'll: how often, what you look at, when it starts. E.g. I'll check every 30 s which Wi-Fi you're on, and start when it's “Office-5G”."
      ),
    everySeconds: z
      .number()
      .int()
      .min(WATCH_EVERY_MIN)
      .max(WATCH_EVERY_MAX)
      .optional()
      .describe("How often to check (30 is a good default)."),
    network: z
      .boolean()
      .optional()
      .describe("True only when the check must fetch a web page."),
    code: z
      .string()
      .min(1)
      .max(WATCHER_CODE_MAX)
      .describe(CHECK_CODE_DESCRIPTION),
    instruction: z
      .string()
      .optional()
      .describe("What to do when it fires, only if the person said it."),
  }),
  z.object({
    kind: z.literal("built_in"),
    preview: z.string().optional().describe("One plain I'll … sentence."),
    when: whenSchema,
    instruction: z.string().optional(),
  }),
  z.object({
    kind: z.literal("unsupported"),
    message: z
      .string()
      .min(1)
      .describe("Plainly why Handoff can't notice it from this computer."),
    suggestion: z
      .string()
      .optional()
      .describe("The nearest thing it can watch, as a When… sentence."),
  }),
]);
export type BuilderReply = z.infer<typeof builderReplySchema>;

/** The JSON schema the builder answers with (response_format). */
export const builderJsonSchema = (): Record<string, unknown> =>
  z.toJSONSchema(builderReplySchema, { io: "input" }) as Record<
    string,
    unknown
  >;

/** What the builder is asked: the words, the computer, and a failed try to fix. */
export const builderPrompt = (input: {
  condition: string;
  failure?: { code: string; error: string };
  platform?: string;
  places: Readonly<Partial<Record<string, string>>>;
}): string => {
  const lines = [
    `When: ${input.condition}`,
    `Computer: ${input.platform ?? "unknown"}`,
    ...Object.entries(input.places).map(
      ([name, path]) => `Folder ${name}: ${path ?? ""}`
    ),
  ];
  if (input.failure) {
    lines.push(
      `Your last check failed when run: ${input.failure.error}`,
      `It was: ${input.failure.code}`
    );
  }
  return lines.join("\n");
};

const FENCE = /^```(?:json)?\s*|\s*```$/gu;

/** The model's answer as a reply, or null when it isn't one. */
export const parseBuilderReply = (text: string): BuilderReply | null => {
  const unfenced = text.trim().replace(FENCE, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }
  try {
    const parsed = builderReplySchema.safeParse(
      JSON.parse(unfenced.slice(start, end + 1))
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

const clip = (text: string, max: number): string => {
  const clean = text.replace(SPACES, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

/** A check reply -> the trigger and plan (bounds applied). */
export const checkPlan = (
  reply: Extract<BuilderReply, { kind: "check" }>
): WhenPlan => ({
  source: "check",
  trigger: {
    kind: "script",
    code: reply.code.trim(),
    everySeconds: reply.everySeconds ?? WATCH_EVERY_DEFAULT,
    network: reply.network ?? false,
    cooldownSeconds: WATCH_COOLDOWN_DEFAULT,
  },
  preview: clip(reply.preview, WHEN_PREVIEW_MAX),
  ...(reply.instruction?.trim()
    ? { instruction: reply.instruction.trim() }
    : {}),
});

/** A built-in reply -> the plan. */
export const builtInPlan = (
  reply: Extract<BuilderReply, { kind: "built_in" }>,
  timezone: string
): WhenPlan => {
  const { schedule, timezone: zone, trigger } = fromWhen(reply.when, timezone);
  const scheduled = trigger.kind === "schedule";
  const fallback = scheduled
    ? `I'll start it ${schedulePhrase(schedule)}.`
    : "I'll start it each time that happens.";
  return {
    source: "built_in",
    trigger,
    ...(scheduled ? { schedule, timezone: zone } : {}),
    preview: clip(reply.preview ?? fallback, WHEN_PREVIEW_MAX),
    ...(reply.instruction?.trim()
      ? { instruction: reply.instruction.trim() }
      : {}),
  };
};

/** "Right now: Connected to Home-WiFi." from a test run. */
export const nowLine = (result: { details?: string; fired: boolean }): string =>
  clip(
    result.details?.trim()
      ? `Right now: ${result.details.trim().replace(TRAILING_DOT, "")}.`
      : `Right now: ${result.fired ? "it's true" : "not yet"}.`,
    WHEN_PREVIEW_MAX
  );

export const clipWhen = (text: string): string => clip(text, WHEN_TEXT_MAX);
export const clipPreview = (text: string): string =>
  clip(text, WHEN_PREVIEW_MAX);
