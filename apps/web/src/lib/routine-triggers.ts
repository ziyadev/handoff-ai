import type {
  FolderChange,
  FolderFileType,
  RoutineTrigger,
} from "@handoff/backend/convex/routineModel";

// What starts a routine ("When…" in the routine sheet): a schedule, a file
// in a folder (desktop app), a new form entry, a finished task, an Inbox
// message, or only Run now. The draft keeps every kind's fields, so
// switching back and forth doesn't lose what was typed.

export type TriggerKind = RoutineTrigger["kind"];
export type TaskOutcome = Extract<
  RoutineTrigger,
  { kind: "task_finished" }
>["outcome"];
export type {
  FolderChange,
  FolderFileType,
} from "@handoff/backend/convex/routineModel";

export interface FolderDraft {
  catchUp: boolean;
  changes: FolderChange[];
  destination: string;
  fileTypes: FolderFileType;
  glob: string;
  maxPerMinute: number;
  path: string;
  settleSeconds: number;
  subfolders: boolean;
}

export interface TriggerDraft {
  folder: FolderDraft;
  formTitle: string;
  kind: TriggerKind;
  outcome: TaskOutcome;
  /** Templates: fill an empty folder path with this computer's folder (`downloads`, `pictures`…). */
  place?: string;
}

export const DEFAULT_FOLDER: FolderDraft = {
  path: "",
  fileTypes: "any",
  glob: "",
  changes: ["added"],
  subfolders: false,
  settleSeconds: 3,
  catchUp: true,
  destination: "",
  maxPerMinute: 10,
};

export const DEFAULT_TRIGGER: TriggerDraft = {
  kind: "schedule",
  folder: DEFAULT_FOLDER,
  formTitle: "",
  outcome: "any",
};

/** The trigger a draft saves as. */
export const toTrigger = (draft: TriggerDraft): RoutineTrigger => {
  const { folder } = draft;
  switch (draft.kind) {
    case "folder":
      return {
        kind: "folder",
        path: folder.path.trim(),
        fileTypes: folder.fileTypes,
        ...(folder.fileTypes === "custom" ? { glob: folder.glob.trim() } : {}),
        changes: folder.changes,
        subfolders: folder.subfolders,
        settleSeconds: folder.settleSeconds,
        catchUp: folder.catchUp,
        ...(folder.destination.trim()
          ? { destination: folder.destination.trim() }
          : {}),
        maxPerMinute: folder.maxPerMinute,
      };
    case "form_entry":
      return draft.formTitle.trim()
        ? { kind: "form_entry", artifactTitle: draft.formTitle.trim() }
        : { kind: "form_entry" };
    case "task_finished":
      return { kind: "task_finished", outcome: draft.outcome };
    case "inbox_message":
      return { kind: "inbox_message" };
    case "manual":
      return { kind: "manual" };
    default:
      return { kind: "schedule" };
  }
};

/** A draft that edits `trigger` (other kinds keep the defaults). */
export const draftFromTrigger = (
  trigger: RoutineTrigger | undefined
): TriggerDraft => {
  if (!trigger) {
    return DEFAULT_TRIGGER;
  }
  switch (trigger.kind) {
    case "folder":
      return {
        ...DEFAULT_TRIGGER,
        kind: "folder",
        folder: {
          path: trigger.path,
          fileTypes: trigger.fileTypes,
          glob: trigger.glob ?? "",
          changes: trigger.changes,
          subfolders: trigger.subfolders,
          settleSeconds: trigger.settleSeconds,
          catchUp: trigger.catchUp,
          destination: trigger.destination ?? "",
          maxPerMinute: trigger.maxPerMinute,
        },
      };
    case "form_entry":
      return {
        ...DEFAULT_TRIGGER,
        kind: "form_entry",
        formTitle: trigger.artifactTitle ?? "",
      };
    case "task_finished":
      return {
        ...DEFAULT_TRIGGER,
        kind: "task_finished",
        outcome: trigger.outcome,
      };
    default:
      return { ...DEFAULT_TRIGGER, kind: trigger.kind };
  }
};

/** Why the draft can't be saved yet, or null. */
export const triggerDraftError = (draft: TriggerDraft): string | null => {
  if (draft.kind !== "folder") {
    return null;
  }
  const { folder } = draft;
  if (folder.path.trim() === "") {
    return "Choose the folder to watch.";
  }
  if (folder.changes.length === 0) {
    return "Pick at least one kind of change.";
  }
  if (folder.fileTypes === "custom" && folder.glob.trim() === "") {
    return "Type a pattern, e.g. *.csv or invoice-*.pdf.";
  }
  return null;
};

/** JSON with sorted keys, so key order doesn't matter when comparing. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) => a.localeCompare(b))
        )
      : inner
  );

/** The saved trigger equals the draft's (unset = a schedule). */
export const sameTrigger = (
  a: RoutineTrigger | undefined,
  b: RoutineTrigger
): boolean => canonical(a ?? { kind: "schedule" }) === canonical(b);
