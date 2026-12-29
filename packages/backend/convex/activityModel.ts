import type { Infer } from "convex/values";
import { v } from "convex/values";
import { DAY_MS } from "./retention";

// The Activity timeline (activity.ts, the Activity page's Changes tab): one
// row per thing an agent did that changed something for the person, files
// created, moved, edited or deleted, app records written, messages sent
// through a connection, answers to approvals. Every acting tool writes its
// row through `actingTool` (actingTool.ts), whose result type requires an
// entry with `inverse`: how to put it back, or `{ kind: "none", reason }`
// saying plainly why it can't be. Pure module (validators only) so
// schema.ts and the tests can import it.

/** How a file change is put back (the desktop host runs it, file-actions.ts). */
export const fileUndoValidator = v.union(
  v.object({
    op: v.literal("move_back"),
    /** Where the file is now. */
    from: v.string(),
    /** Where it was. */
    to: v.string(),
    /** Its content fingerprint after the move (changed since: conflict). */
    fingerprint: v.string(),
  }),
  v.object({
    op: v.literal("restore"),
    path: v.string(),
    /** The kept copy of the old content (null: the file was new). */
    snapshot: v.union(v.string(), v.null()),
    /** What must be at `path` now (null: nothing). */
    expect: v.union(v.string(), v.null()),
  })
);
export type FileUndo = Infer<typeof fileUndoValidator>;

const recordValuesValidator = v.record(v.string(), v.any());

export const activityInverseValidator = v.union(
  v.object({
    kind: v.literal("file"),
    undo: fileUndoValidator,
    /** Folders the Undo may touch (the change's own, at the time). */
    roots: v.array(v.string()),
  }),
  v.object({
    kind: v.literal("app_records"),
    artifactId: v.id("artifacts"),
    /** Records the agent added: Undo removes them. */
    added: v.array(v.id("artifactRows")),
    /** Records it changed: their values before and after (just the fields changed). */
    changed: v.array(
      v.object({
        id: v.id("artifactRows"),
        before: recordValuesValidator,
        after: recordValuesValidator,
      })
    ),
    /** Records it removed: Undo adds them back. */
    removed: v.array(
      v.object({
        collection: v.optional(v.string()),
        values: recordValuesValidator,
        createdBy: v.string(),
      })
    ),
  }),
  /** Nothing to put back, and why, in plain words. */
  v.object({ kind: v.literal("none"), reason: v.string() })
);
export type ActivityInverse = Infer<typeof activityInverseValidator>;

export const activityKindValidator = v.union(
  v.literal("file"),
  v.literal("app_records"),
  v.literal("message"),
  v.literal("service"),
  v.literal("browser"),
  v.literal("approval")
);
export type ActivityKind = Infer<typeof activityKindValidator>;

export const agentActionFields = {
  organizationId: v.string(),
  at: v.number(),
  threadId: v.optional(v.id("threads")),
  /** The agent's key in its thread ("handoff", "fixer-2"). */
  agentKey: v.string(),
  /** Its name when it acted: what the timeline shows and filters by. */
  agentName: v.string(),
  /** The tool that did it ("edit_file", "write_app_records"). */
  tool: v.string(),
  kind: activityKindValidator,
  /** One line: "Edited prices.txt", "Moved invoice.pdf to Invoices". */
  summary: v.string(),
  /** A second line: the full path, the app, the service. */
  detail: v.optional(v.string()),
  inverse: activityInverseValidator,
  /** The approval row this entry is the answer to (kind approval). */
  approvalId: v.optional(v.id("threadActivities")),
  undoneAt: v.optional(v.number()),
  undoneBy: v.optional(v.string()),
};

/** What an acting tool hands to the timeline (the rest is filled in). */
export interface ActivityEntry {
  approvalId?: Infer<typeof agentActionFields.approvalId>;
  detail?: string;
  inverse: ActivityInverse;
  kind: ActivityKind;
  summary: string;
}

/** Timeline rows kept this long (activity.sweep). */
export const ACTIVITY_DAYS = 90;
export const ACTIVITY_RETENTION_MS = ACTIVITY_DAYS * DAY_MS;
const SUMMARY_MAX = 200;
const DETAIL_MAX = 500;

export const clipSummary = (text: string): string =>
  text.length > SUMMARY_MAX ? `${text.slice(0, SUMMARY_MAX - 1)}…` : text;
export const clipDetail = (text: string): string =>
  text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text;

/** Whether an entry has a way back at all. */
export const isUndoable = (inverse: ActivityInverse): boolean =>
  inverse.kind !== "none";

/** Plain reasons for the things that can't be taken back. */
export const NO_UNDO = {
  message: (service: string) =>
    `Sent through ${service}. A message that went out can't be taken back from here.`,
  service: (service: string) =>
    `Done in ${service}. Changes made in another service can't be taken back from here.`,
  approval: "An answer can't be taken back; the agent already went on.",
  browser: "Done on a website. Websites don't let Handoff take it back.",
} as const;

const PATH_SEPARATORS = /[\\/]/u;
const SENDS_MESSAGE =
  /send|reply|forward|post|message|email|comment|sms|chat/iu;

/** An integration write's timeline entry (it can't be undone). */
export const serviceEntry = (provider: string, tool: string): ActivityEntry => {
  const sends = SENDS_MESSAGE.test(tool);
  const what = tool.replaceAll("_", " ").trim() || tool;
  return {
    kind: sends ? "message" : "service",
    summary: sends
      ? `Sent with ${provider} (${what})`
      : `Used ${provider}: ${what}`,
    detail: provider,
    inverse: {
      kind: "none",
      reason: sends ? NO_UNDO.message(provider) : NO_UNDO.service(provider),
    },
  };
};

/** "invoice.pdf" from a full path. */
export const fileName = (path: string): string =>
  path.split(PATH_SEPARATORS).filter(Boolean).at(-1) ?? path;

/** The folder part of a path ("" when there is none). */
export const folderOf = (path: string): string => {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut > 0 ? path.slice(0, cut) : "";
};

/** The timeline's line for one file change. */
export const fileSummary = (
  op: "delete" | "edit" | "move" | "write",
  path: string,
  to?: string,
  created?: boolean
): string => {
  if (op === "move" && to) {
    return folderOf(path) === folderOf(to)
      ? `Renamed ${fileName(path)} to ${fileName(to)}`
      : `Moved ${fileName(path)} to ${fileName(folderOf(to)) || folderOf(to)}`;
  }
  if (op === "delete") {
    return `Deleted ${fileName(path)}`;
  }
  if (op === "write") {
    return created ? `Created ${fileName(path)}` : `Replaced ${fileName(path)}`;
  }
  return `Edited ${fileName(path)}`;
};

/**
 * Local day boundaries come from the client (queries can't read the
 * clock): a day filter is `[start, end)` in ms.
 */
export const dayRangeValidator = v.object({
  start: v.number(),
  end: v.number(),
});
