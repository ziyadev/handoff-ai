import { z } from "zod";
import { addDays } from "./appData";
import type { RowValues } from "./artifactModel";
import { ArtifactInputError } from "./artifactModel";

// The records an app starts with (create_app's `records`): a few rows per
// collection, written with the app in one go. A date can be relative to
// the day it's made ({"expr": "today", "days": -3}), so a template's sample
// records stay current: a renewal "due soon" is due soon on any day.
// Kept free of server imports: the web app reads templates' records.

export const START_RECORDS_MAX = 50;
const COLLECTION_KEY = /^[a-z][a-z0-9_]*$/u;
const TEXT_MAX = 2000;

const startValue = z.union([
  z.string().max(TEXT_MAX),
  z.number(),
  z.boolean(),
  z.null(),
  z
    .object({ expr: z.literal("today"), days: z.number().int().optional() })
    .describe(
      "A date: the day the app is made, plus `days` (negative: before)."
    ),
]);
export type StartValue = z.infer<typeof startValue>;

export const startRecordsSchema = z
  .record(
    z.string().regex(COLLECTION_KEY),
    z.array(z.record(z.string(), startValue)).max(START_RECORDS_MAX)
  )
  .describe(
    'Records to start with, by collection: field key -> value, each checked like a person\'s entry. A date may be {"expr": "today", "days": -3}.'
  );
export type StartRecords = z.infer<typeof startRecordsSchema>;

/** One starting record's values on `today` (YYYY-MM-DD). */
export const startRowValues = (
  values: Readonly<Record<string, StartValue>>,
  today: string
): RowValues => {
  const out: RowValues = {};
  for (const [key, value] of Object.entries(values)) {
    out[key] =
      value !== null && typeof value === "object"
        ? addDays(today, value.days ?? 0)
        : value;
  }
  return out;
};

/** How many records there are, over every collection. */
export const startRecordCount = (records: StartRecords | undefined): number =>
  Object.values(records ?? {}).reduce((sum, rows) => sum + rows.length, 0);

/** Starting records sent as JSON (create_app's tool call), checked. */
export const parseStartRecords = (json: string): StartRecords => {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (error) {
    throw new ArtifactInputError("The records aren't valid JSON.", {
      cause: error,
    });
  }
  const parsed = startRecordsSchema.safeParse(raw);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new ArtifactInputError(
      `The records aren't valid: ${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}`.trim()
    );
  }
  return parsed.data;
};
