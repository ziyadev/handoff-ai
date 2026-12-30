import { v } from "convex/values";

// An app's life after it's made (appLifecycle.ts): renamed, given another
// icon, duplicated, archived (hidden from Apps, kept until restored) and
// deleted (its records, versions and settings removed in batches, a
// tombstone kept so chats and routines that name it say so). Pure: the
// schema and the web app import it.

/** A delete of an app with more records than this asks for its name to be typed. */
export const TYPED_CONFIRM_OVER = 100;
/** Records or versions removed per batch of a delete (and copied per batch of a duplicate). */
export const CASCADE_BATCH = 200;
/** Records per page of an export. */
export const EXPORT_PAGE_MAX = 500;
/** What a duplicate is called: "Gym members (copy)". */
export const COPY_SUFFIX = " (copy)";

export const deletedAppFields = {
  organizationId: v.string(),
  /** The deleted artifact's id (the row itself is gone once `done`). */
  artifactId: v.string(),
  title: v.string(),
  /** `user:<id>` who deleted it. */
  deletedBy: v.string(),
  deletedAt: v.number(),
  /** Records it held when deleted. */
  records: v.number(),
  /** Every record, version and setting is gone. */
  done: v.boolean(),
};

/** Whether people still see it at all (not being deleted). */
export const isLive = (artifact: { deletingAt?: number }): boolean =>
  artifact.deletingAt === undefined;

/** Whether it's listed (Apps, Results, the agent's lists): live and not archived. */
export const isListed = (artifact: {
  archivedAt?: number;
  deletingAt?: number;
}): boolean => isLive(artifact) && artifact.archivedAt === undefined;

/** Whether a delete must have the app's name typed (many records). */
export const needsTypedConfirm = (records: number): boolean =>
  records > TYPED_CONFIRM_OVER;

/** What the typed confirmation is compared on: trimmed, case and spaces ignored. */
export const confirmMatches = (typed: string, title: string): boolean => {
  const norm = (text: string) =>
    text.trim().replace(/\s+/gu, " ").toLocaleLowerCase();
  return norm(typed) === norm(title);
};

/** A duplicate's name, within `max` characters. */
export const copyName = (name: string, max: number): string =>
  `${name.slice(0, Math.max(1, max - COPY_SUFFIX.length)).trimEnd()}${COPY_SUFFIX}`;
