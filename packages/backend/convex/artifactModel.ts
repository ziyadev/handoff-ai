import type { Infer } from "convex/values";
import { v } from "convex/values";
import { isAbsolutePath, isWebUrl } from "./linkModel";

// Artifacts: what agents make for people inside Handoff, beside the chat
// (artifacts.ts, the web app's artifact panel). A document, a table, images,
// a page, a file on this computer, or a form people fill in every day (a
// mini-app: "Daily sales"). Every change by an agent is a new version; a
// form's entries live in `artifactRows` and are not versioned. Kept free of
// server imports: the web app uses the same types and checks.

export const ARTIFACT_KINDS = [
  "document",
  "table",
  "images",
  "page",
  "file",
  "form",
  "checklist",
  "app",
] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export const artifactKindValidator = v.union(
  v.literal("document"),
  v.literal("table"),
  v.literal("images"),
  v.literal("page"),
  v.literal("file"),
  v.literal("form"),
  v.literal("checklist"),
  v.literal("app")
);

/** What people call each kind (chips, the panel, Results). */
export const ARTIFACT_KIND_LABELS: Record<ArtifactKind, string> = {
  document: "Document",
  table: "Table",
  images: "Images",
  page: "Page",
  file: "File",
  form: "App",
  checklist: "Your steps",
  app: "App",
};

// ---- Limits ----------------------------------------------------------------------

export const ARTIFACT_TITLE_MAX = 120;
export const DOCUMENT_MAX = 100_000;
export const PAGE_MAX = 200_000;
/** An app's definition as JSON (a custom app's HTML is most of it). */
export const APP_DEFINITION_MAX = 600_000;
export const TABLE_COLUMNS_MAX = 30;
export const TABLE_ROWS_MAX = 1000;
export const CELL_MAX = 2000;
export const IMAGES_MAX = 24;
export const CAPTION_MAX = 300;
export const FIELDS_MAX = 20;
export const FIELD_LABEL_MAX = 60;
export const CHOICE_OPTIONS_MAX = 20;
export const CHOICE_OPTION_MAX = 60;
export const NOTE_MAX = 200;
export const PATH_MAX = 1024;
export const VERSION_NOTE_MAX = 200;
export const SUMMARY_MAX = 240;
/** A checklist's steps: only what truly needs the person, so a few. */
export const STEPS_MAX = 7;
export const STEP_TITLE_MAX = 80;
export const STEP_HINT_MAX = 160;
/** Rows read_artifact / query_artifact_rows show an agent at most. */
export const AGENT_ROWS_MAX = 200;

// ---- Fields (tables and forms) -----------------------------------------------------

export const FIELD_TYPES = [
  "text",
  "number",
  "money",
  "date",
  "choice",
  "yesno",
  "phone",
  "email",
  "photo",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const fieldTypeValidator = v.union(
  v.literal("text"),
  v.literal("number"),
  v.literal("money"),
  v.literal("date"),
  v.literal("choice"),
  v.literal("yesno"),
  v.literal("phone"),
  v.literal("email"),
  v.literal("photo")
);

export const artifactFieldValidator = v.object({
  /** Stable key the values are stored under (`[a-z][a-z0-9_]*`). */
  key: v.string(),
  label: v.string(),
  type: fieldTypeValidator,
  /** `choice`: the options to pick from. */
  options: v.optional(v.array(v.string())),
  required: v.optional(v.boolean()),
  /** `money`: ISO currency code, e.g. "USD". */
  currency: v.optional(v.string()),
});
export type ArtifactField = Infer<typeof artifactFieldValidator>;

/** One cell: text, a number, yes/no, or empty. */
export const cellValueValidator = v.union(
  v.string(),
  v.number(),
  v.boolean(),
  v.null()
);
export type CellValue = Infer<typeof cellValueValidator>;
export const rowValuesValidator = v.record(v.string(), cellValueValidator);
export type RowValues = Record<string, CellValue>;

// ---- Content (one version) -----------------------------------------------------------

export const imageItemValidator = v.object({
  /** An absolute path on this computer (an agent's file) ... */
  path: v.optional(v.string()),
  /** ... or an https URL. */
  url: v.optional(v.string()),
  caption: v.optional(v.string()),
});
export type ImageItem = Infer<typeof imageItemValidator>;

/**
 * What a checklist step's button does: open a web page (in the person's
 * browser, or in the Handoff browser, where agents can carry on from their
 * logins), or open a file. No action: the step's button is "I did it".
 */
export const stepActionValidator = v.union(
  v.object({ kind: v.literal("open_url"), url: v.string() }),
  v.object({ kind: v.literal("open_browser"), url: v.string() }),
  v.object({ kind: v.literal("open_file"), path: v.string() })
);
export type StepAction = Infer<typeof stepActionValidator>;

export const checklistStepValidator = v.object({
  /** Stable within the checklist (from the title); progress is kept by key. */
  key: v.string(),
  title: v.string(),
  /** One line: where to click, what to type. */
  hint: v.optional(v.string()),
  action: v.optional(stepActionValidator),
});
export type ChecklistStep = Infer<typeof checklistStepValidator>;

/** When ticking steps wakes the agent: once all are done, or at each one. */
export const stepNotifyValidator = v.union(v.literal("all"), v.literal("each"));
export type StepNotify = Infer<typeof stepNotifyValidator>;

export const artifactContentValidator = v.union(
  v.object({
    kind: v.literal("document"),
    markdown: v.string(),
    /** One plain sentence on top: what this is and what to do with it. */
    summary: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("table"),
    columns: v.array(artifactFieldValidator),
    rows: v.array(v.array(cellValueValidator)),
  }),
  v.object({ kind: v.literal("images"), images: v.array(imageItemValidator) }),
  v.object({ kind: v.literal("page"), html: v.string() }),
  v.object({
    kind: v.literal("file"),
    path: v.string(),
    name: v.string(),
    note: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("form"),
    fields: v.array(artifactFieldValidator),
    /** One line under the title: what to fill in and when. */
    note: v.optional(v.string()),
    /** The button people press to add an entry ("Add today's sales"). */
    submitLabel: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("checklist"),
    steps: v.array(checklistStepValidator),
    notify: stepNotifyValidator,
    /** One line on top: why these steps, and what happens after. */
    note: v.optional(v.string()),
  }),
  /**
   * An app (appModel.ts): its whole definition as JSON, checked by
   * appModel.checkApp on every write. JSON because a definition nests deeper
   * than Convex values may, and its expressions are data, not field names.
   */
  v.object({ kind: v.literal("app"), definition: v.string() })
);
export type ArtifactContent = Infer<typeof artifactContentValidator>;

/** A chip on a message: enough to draw it without loading the artifact. */
export const artifactRefValidator = v.object({
  artifactId: v.id("artifacts"),
  title: v.string(),
  kind: artifactKindValidator,
  /** The version the message was about. */
  version: v.number(),
  /** A document's summary line, shown on the chip. */
  summary: v.optional(v.string()),
});
export type ArtifactRef = Infer<typeof artifactRefValidator>;
export const artifactRefsField = v.optional(v.array(artifactRefValidator));

/** What happens when someone adds an entry to a form. */
export const rowAddedActionValidator = v.union(
  v.literal("nothing"),
  v.literal("tell_agent")
);
export type RowAddedAction = Infer<typeof rowAddedActionValidator>;

/** An app's card on the Apps page (from its newest definition). */
export const appCardValidator = v.object({
  kind: v.union(v.literal("spec"), v.literal("custom")),
  description: v.string(),
  icon: v.string(),
  accent: v.string(),
});
export type AppCard = Infer<typeof appCardValidator>;

// ---- Table fields ------------------------------------------------------------------------

export const artifactFields = {
  organizationId: v.string(),
  /** The task or chat it belongs to. */
  threadId: v.id("threads"),
  title: v.string(),
  kind: artifactKindValidator,
  /** Agent key, or `user:<id>`. */
  createdBy: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
  /** The newest version's number (1, 2, ...). */
  latestVersion: v.number(),
  /** Forms: what an added entry does (default nothing). */
  onRowAdded: v.optional(rowAddedActionValidator),
  /** Forms: entries so far and when the last one came in. */
  rowCount: v.optional(v.number()),
  lastRowAt: v.optional(v.number()),
  /** Checklists: the keys of the steps the person ticked off. */
  checked: v.optional(v.array(v.string())),
  /** Apps: what the Apps page shows without loading the definition. */
  app: v.optional(appCardValidator),
  /** Apps: put away by a person (Apps › Archived); kept until restored or deleted. */
  archivedAt: v.optional(v.number()),
  /** `user:<id>` who archived it. */
  archivedBy: v.optional(v.string()),
  /** Apps: deleted; its records and versions are being removed (appLifecycle.ts). */
  deletingAt: v.optional(v.number()),
  /**
   * Apps made from a template: its sample records still there (at most a
   * template's few), which Clear sample records removes.
   */
  sampleRows: v.optional(v.array(v.id("artifactRows"))),
};

export const artifactVersionFields = {
  artifactId: v.id("artifacts"),
  organizationId: v.string(),
  version: v.number(),
  content: artifactContentValidator,
  /** Agent key, or `user:<id>` for an edit made in the panel. */
  authorKey: v.string(),
  /** What changed, in a few words. */
  note: v.optional(v.string()),
  createdAt: v.number(),
};

export const artifactRowFields = {
  artifactId: v.id("artifacts"),
  organizationId: v.string(),
  /** An app's collection (absent: `entries`, a form's own). */
  collection: v.optional(v.string()),
  values: rowValuesValidator,
  /** `user:<id>` or an agent key. */
  createdBy: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
};

// ---- Checks (shared by the tools, the mutations and the web app) ----------------------

const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/u;
const NOT_KEY_CHARS = /[^a-z0-9]+/gu;
const EDGE_UNDERSCORES = /^_+|_+$/gu;
const LEADING_DIGITS = /^[0-9]+/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const PHONE = /^[+()\d\s.-]{3,30}$/u;
const PHONE_DIGITS_MIN = 6;
const NOT_DIGIT = /\D/gu;
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)*\.[^\s@.]{2,}$/u;

/** A phone number people can call: digits, spaces, + ( ) . - and enough digits. */
export const isPhone = (text: string): boolean =>
  PHONE.test(text) && text.replaceAll(NOT_DIGIT, "").length >= PHONE_DIGITS_MIN;

/** An email address: name@domain.tld, no spaces. */
export const isEmail = (text: string): boolean => EMAIL.test(text);
const CURRENCY = /^[A-Z]{3}$/u;

export class ArtifactInputError extends Error {}

const fail = (message: string): never => {
  throw new ArtifactInputError(message);
};

/** A field key from its label ("Paid?" -> "paid"). */
export const keyFromLabel = (label: string): string => {
  const base = label
    .toLowerCase()
    .replace(NOT_KEY_CHARS, "_")
    .replace(EDGE_UNDERSCORES, "")
    .replace(LEADING_DIGITS, "")
    .slice(0, 40);
  return FIELD_KEY.test(base) ? base : "field";
};

export interface FieldInput {
  currency?: string;
  key?: string;
  label: string;
  options?: string[];
  required?: boolean;
  type: FieldType;
}

const choiceOptions = (field: FieldInput, label: string): string[] => {
  const options = [
    ...new Set(
      (field.options ?? [])
        .map((option) => option.trim().slice(0, CHOICE_OPTION_MAX))
        .filter(Boolean)
    ),
  ].slice(0, CHOICE_OPTIONS_MAX);
  if (options.length === 0) {
    fail(`"${label}" is a choice: give its options.`);
  }
  return options;
};

const currencyOf = (field: FieldInput): string | undefined => {
  const currency = (field.currency ?? "").trim().toUpperCase();
  if (currency && !CURRENCY.test(currency)) {
    fail(`"${currency}" isn't a currency code like USD.`);
  }
  return currency || undefined;
};

const uniqueKey = (field: FieldInput, label: string, used: Set<string>) => {
  let key = field.key?.trim() ? field.key.trim() : keyFromLabel(label);
  if (!FIELD_KEY.test(key)) {
    fail(`Field key "${key}" must be lowercase letters, digits and _.`);
  }
  const base = key;
  for (let n = 2; used.has(key); n += 1) {
    key = `${base}_${n}`;
  }
  used.add(key);
  return key;
};

const normalizeField = (
  field: FieldInput,
  used: Set<string>
): ArtifactField => {
  const label = field.label.trim().slice(0, FIELD_LABEL_MAX);
  if (!label) {
    fail("Every field needs a label.");
  }
  if (!FIELD_TYPES.includes(field.type)) {
    fail(`Unknown field type "${field.type}".`);
  }
  const out: ArtifactField = {
    key: uniqueKey(field, label, used),
    label,
    type: field.type,
  };
  if (field.type === "choice") {
    out.options = choiceOptions(field, label);
  }
  const currency = field.type === "money" ? currencyOf(field) : undefined;
  if (currency) {
    out.currency = currency;
  }
  if (field.required) {
    out.required = true;
  }
  return out;
};

/** Fields as stored: trimmed, keyed (unique), choices with options. */
export const normalizeFields = (
  input: readonly FieldInput[]
): ArtifactField[] => {
  if (input.length === 0) {
    fail("Give at least one field.");
  }
  if (input.length > FIELDS_MAX) {
    fail(`At most ${FIELDS_MAX} fields.`);
  }
  const used = new Set<string>();
  return input.map((field) => normalizeField(field, used));
};

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || value === "";

const numberValue = (field: ArtifactField, raw: unknown): number => {
  const value =
    typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
  if (!Number.isFinite(value)) {
    fail(`${field.label} must be a number.`);
  }
  return field.type === "money" ? Math.round(value * 100) / 100 : value;
};

const YES = new Set(["yes", "true", "y", "1"]);
const NO = new Set(["no", "false", "n", "0"]);

const yesNoValue = (field: ArtifactField, raw: unknown): boolean => {
  if (typeof raw === "boolean") {
    return raw;
  }
  const text = String(raw).trim().toLowerCase();
  if (YES.has(text)) {
    return true;
  }
  if (NO.has(text)) {
    return false;
  }
  return fail(`${field.label} must be yes or no.`);
};

/** A text value that must match `ok`, else `message`. */
const textValue = (
  raw: unknown,
  ok: (text: string) => boolean,
  message: string
): string => {
  const text = String(raw).trim();
  if (!ok(text)) {
    fail(message);
  }
  return text;
};

const TEXT_CHECKS: Partial<
  Record<FieldType, (field: ArtifactField, raw: unknown) => CellValue>
> = {
  number: numberValue,
  money: numberValue,
  yesno: yesNoValue,
  date: (field, raw) =>
    textValue(
      raw,
      (text) => DATE.test(text) && Number.isFinite(Date.parse(text)),
      `${field.label} must be a date like 2026-12-28.`
    ),
  choice: (field, raw) =>
    textValue(
      raw,
      (text) => field.options?.includes(text) ?? false,
      `${field.label} must be one of: ${field.options?.join(", ")}.`
    ),
  phone: (field, raw) =>
    textValue(raw, isPhone, `${field.label} must be a phone number.`),
  email: (field, raw) =>
    textValue(
      raw,
      isEmail,
      `${field.label} must be an email address like name@example.com.`
    ),
  photo: (field, raw) =>
    textValue(
      raw,
      (text) => isAbsolutePath(text) || isWebUrl(text),
      `${field.label} must be a photo's path or link.`
    ).slice(0, PATH_MAX),
};

/** One value for a field, checked and converted; null when empty. */
export const checkFieldValue = (
  field: ArtifactField,
  raw: unknown
): CellValue => {
  if (isEmpty(raw)) {
    if (field.required) {
      fail(`${field.label} is required.`);
    }
    return null;
  }
  const check = TEXT_CHECKS[field.type];
  return check ? check(field, raw) : String(raw).slice(0, CELL_MAX);
};

/** A whole entry: every field checked; unknown keys dropped. */
export const checkRowValues = (
  fields: readonly ArtifactField[],
  raw: Record<string, unknown>
): RowValues => {
  const values: RowValues = {};
  for (const field of fields) {
    values[field.key] = checkFieldValue(field, raw[field.key]);
  }
  if (Object.values(values).every((value) => value === null)) {
    fail("The entry is empty.");
  }
  return values;
};

export const checkTitle = (title: string): string => {
  const text = title.trim().replace(/\s+/gu, " ");
  if (!text) {
    fail("Give it a title.");
  }
  return text.slice(0, ARTIFACT_TITLE_MAX);
};

const checkCell = (value: unknown): CellValue => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "boolean") {
    return value;
  }
  return String(value).slice(0, CELL_MAX);
};

/** A table's rows, as many cells as columns each. */
export const checkTableRows = (
  columns: readonly ArtifactField[],
  rows: readonly (readonly unknown[])[]
): CellValue[][] => {
  if (rows.length > TABLE_ROWS_MAX) {
    fail(`At most ${TABLE_ROWS_MAX} rows.`);
  }
  return rows.map((row, index) => {
    if (row.length > columns.length) {
      fail(
        `Row ${index + 1} has ${row.length} values for ${columns.length} columns.`
      );
    }
    return columns.map((_, column) => checkCell(row[column]));
  });
};

const checkImage = (image: ImageItem): ImageItem => {
  const path = image.path?.trim();
  const url = image.url?.trim();
  if (path && !isAbsolutePath(path)) {
    fail(`"${path}" isn't a full path.`);
  }
  if (url && !isWebUrl(url)) {
    fail(`"${url}" isn't a web link.`);
  }
  if (!(path || url)) {
    fail("Each image needs a path or a link.");
  }
  const caption = image.caption?.trim().slice(0, CAPTION_MAX);
  return {
    ...(path ? { path: path.slice(0, PATH_MAX) } : {}),
    ...(url && !path ? { url } : {}),
    ...(caption ? { caption } : {}),
  };
};

type ContentOf<K extends ArtifactKind> = Extract<ArtifactContent, { kind: K }>;

const checkText = (text: string, max: number, what: string): void => {
  if (!text.trim()) {
    fail(`The ${what} is empty.`);
  }
  if (text.length > max) {
    fail(`A ${what} is at most ${max} characters.`);
  }
};

const checkImages = (content: ContentOf<"images">): ArtifactContent => {
  if (content.images.length === 0) {
    fail("Give at least one image.");
  }
  if (content.images.length > IMAGES_MAX) {
    fail(`At most ${IMAGES_MAX} images.`);
  }
  return { kind: "images", images: content.images.map(checkImage) };
};

const checkFile = (content: ContentOf<"file">): ArtifactContent => {
  const path = content.path.trim();
  if (!isAbsolutePath(path) || path.length > PATH_MAX) {
    fail("Give the file's full path.");
  }
  const name =
    content.name.trim() || path.split("/").filter(Boolean).at(-1) || path;
  const note = content.note?.trim().slice(0, NOTE_MAX);
  return {
    kind: "file",
    path,
    name: name.slice(0, 255),
    ...(note ? { note } : {}),
  };
};

const checkForm = (content: ContentOf<"form">): ArtifactContent => {
  const note = content.note?.trim().slice(0, NOTE_MAX);
  const submitLabel = content.submitLabel?.trim().slice(0, 40);
  return {
    kind: "form",
    fields: normalizeFields(content.fields),
    ...(note ? { note } : {}),
    ...(submitLabel ? { submitLabel } : {}),
  };
};

const checkTable = (content: ContentOf<"table">): ArtifactContent => {
  if (content.columns.length > TABLE_COLUMNS_MAX) {
    fail(`At most ${TABLE_COLUMNS_MAX} columns.`);
  }
  const columns = normalizeFields(content.columns);
  return {
    kind: "table",
    columns,
    rows: checkTableRows(columns, content.rows),
  };
};

const checkStepAction = (action: StepAction): StepAction => {
  if (action.kind === "open_file") {
    const path = action.path.trim();
    return isAbsolutePath(path)
      ? { kind: "open_file", path: path.slice(0, PATH_MAX) }
      : fail(`"${path}" isn't a full path.`);
  }
  const url = action.url.trim();
  return isWebUrl(url)
    ? { kind: action.kind, url }
    : fail(`"${url}" isn't a web link.`);
};

const checkStep = (step: ChecklistStep, used: Set<string>): ChecklistStep => {
  const title = step.title.trim().slice(0, STEP_TITLE_MAX);
  if (!title) {
    fail("Each step needs a title.");
  }
  const key = uniqueKey(
    { label: title, key: keyFromLabel(step.key.trim() || title), type: "text" },
    title,
    used
  );
  const hint = step.hint?.trim().slice(0, STEP_HINT_MAX);
  return {
    key,
    title,
    ...(hint ? { hint } : {}),
    ...(step.action ? { action: checkStepAction(step.action) } : {}),
  };
};

const checkChecklist = (content: ContentOf<"checklist">): ArtifactContent => {
  if (content.steps.length === 0) {
    fail("A checklist needs at least one step.");
  }
  if (content.steps.length > STEPS_MAX) {
    fail(
      `At most ${STEPS_MAX} steps: only what the person must do themselves (sign up, sign in, pay, verify). Do the rest yourself.`
    );
  }
  const used = new Set<string>();
  const note = content.note?.trim().slice(0, NOTE_MAX);
  return {
    kind: "checklist",
    steps: content.steps.map((step) => checkStep(step, used)),
    notify: content.notify,
    ...(note ? { note } : {}),
  };
};

const checkDocument = (content: ContentOf<"document">): ArtifactContent => {
  checkText(content.markdown, DOCUMENT_MAX, "document");
  const summary = content.summary?.trim().slice(0, SUMMARY_MAX);
  return {
    kind: "document",
    markdown: content.markdown,
    ...(summary ? { summary } : {}),
  };
};

/** Content as stored, checked for its kind. */
export const checkContent = (content: ArtifactContent): ArtifactContent => {
  switch (content.kind) {
    case "document":
      return checkDocument(content);
    case "checklist":
      return checkChecklist(content);
    case "page":
      checkText(content.html, PAGE_MAX, "page");
      return content;
    case "table":
      return checkTable(content);
    case "images":
      return checkImages(content);
    case "file":
      return checkFile(content);
    case "app":
      // Its structure is checked by appModel.checkApp where it is written.
      checkText(content.definition, APP_DEFINITION_MAX, "app definition");
      return content;
    default:
      return checkForm(content);
  }
};

/** Local paths a version shows (the panel signs URLs for these). */
export const contentPaths = (content: ArtifactContent): string[] => {
  if (content.kind === "images") {
    return content.images.flatMap((image) => (image.path ? [image.path] : []));
  }
  if (content.kind === "file") {
    return [content.path];
  }
  return [];
};

// ---- As text (agents read artifacts; Copy and export in the panel) ----------------------

const CSV_QUOTE = /[",\n\r]/u;

/** An amount in its currency ("$12.50"); no currency, just the amount. */
const moneyText = (value: number, currency: string | undefined): string => {
  if (!currency) {
    return value.toFixed(2);
  }
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
};

export const cellText = (
  field: ArtifactField | undefined,
  value: CellValue
) => {
  if (value === null) {
    return "";
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  if (field?.type === "money" && typeof value === "number") {
    return moneyText(value, field.currency);
  }
  return String(value);
};

const csvCell = (text: string): string =>
  CSV_QUOTE.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

/** Rows as CSV, a header line first. */
export const toCsv = (
  columns: readonly ArtifactField[],
  rows: readonly (readonly CellValue[])[]
): string =>
  [
    columns.map((column) => csvCell(column.label)).join(","),
    ...rows.map((row) =>
      row
        .map((value, index) => csvCell(cellText(columns[index], value)))
        .join(",")
    ),
  ].join("\n");

/** A form's entries as table rows, in field order. */
export const entryCells = (
  fields: readonly ArtifactField[],
  values: RowValues
): CellValue[] => fields.map((field) => values[field.key] ?? null);

export interface Totals {
  /** Sum of each number / money field over the rows. */
  sums: Record<string, number>;
  /** How many rows said yes, per yes/no field. */
  yes: Record<string, number>;
}

/**
 * Whether a number field's values add up: an app's field can say it is a
 * rate (a unit price), a score or an id instead (appModel MEASURES).
 */
const addsUp = (field: ArtifactField & { measure?: string }): boolean =>
  (field.type === "number" || field.type === "money") &&
  (field.measure === undefined || field.measure === "amount");

export const totalsOf = (
  fields: readonly (ArtifactField & { measure?: string })[],
  rows: readonly RowValues[]
): Totals => {
  const sums: Record<string, number> = {};
  const yes: Record<string, number> = {};
  for (const field of fields) {
    if (addsUp(field)) {
      sums[field.key] =
        Math.round(
          rows.reduce((total, row) => {
            const value = row[field.key];
            return typeof value === "number" ? total + value : total;
          }, 0) * 100
        ) / 100;
    }
    if (field.type === "yesno") {
      yes[field.key] = rows.filter((row) => row[field.key] === true).length;
    }
  }
  return { sums, yes };
};

/** The version as text for an agent (or Copy): markdown, CSV, a list. */
export const contentText = (content: ArtifactContent): string => {
  switch (content.kind) {
    case "document":
      return content.summary
        ? `Summary: ${content.summary}\n\n${content.markdown}`
        : content.markdown;
    case "checklist":
      return content.steps
        .map(
          (step) =>
            `- ${step.title} [${step.key}]${step.hint ? `: ${step.hint}` : ""}`
        )
        .join("\n");
    case "page":
      return content.html;
    case "table":
      return toCsv(content.columns, content.rows);
    case "images":
      return content.images
        .map(
          (image) =>
            `- ${image.path ?? image.url ?? ""}${image.caption ? ` (${image.caption})` : ""}`
        )
        .join("\n");
    case "file":
      return `${content.name}: ${content.path}${content.note ? `\n${content.note}` : ""}`;
    case "app":
      return content.definition;
    default:
      return content.fields
        .map(
          (field) =>
            `- ${field.label} [${field.key}]: ${field.type}${field.options ? ` (${field.options.join(" / ")})` : ""}${field.required ? ", required" : ""}`
        )
        .join("\n");
  }
};
