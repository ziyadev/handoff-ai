import { z } from "zod";
import {
  CUSTOM_FILES_TOTAL_MAX,
  FILE_EDITS_MAX,
  fileEditSchema,
} from "./appFiles";
import {
  CUSTOM_HTML_MAX,
  formAppSchema,
  patchOpSchema,
  specAppSchema,
} from "./appModel";
import { startRecordsSchema } from "./appStartRecords";
import { APP_TEMPLATE_IDS } from "./appTemplates";
import type {
  ArtifactContent,
  ArtifactKind,
  ChecklistStep,
  FieldType,
} from "./artifactModel";
import {
  ARTIFACT_KINDS,
  ArtifactInputError,
  DOCUMENT_MAX,
  FIELD_TYPES,
  normalizeFields,
  PAGE_MAX,
} from "./artifactModel";
import { uiBlocksSchema } from "./uiBlockModel";

// Artifact and UI-block tools' inputs and descriptions, shared by the
// orchestrator's tools (artifactTools.ts) and the worker MCP tools
// (handoffTools/worker.ts). Content comes flat (markdown, columns, fields...)
// rather than as a nested union: easier for every model to get right.

const field = z.object({
  label: z.string().min(1).describe('What people see, e.g. "Price".'),
  type: z.enum(FIELD_TYPES),
  options: z
    .array(z.string())
    .optional()
    .describe("choice: the options to pick from."),
  required: z.boolean().optional(),
  currency: z.string().optional().describe('money: e.g. "USD".'),
  key: z.string().optional().describe("Optional stable key (a-z, 0-9, _)."),
});

const step = z.object({
  title: z
    .string()
    .min(1)
    .describe('What to do, short: "Create your Netlify account".'),
  hint: z
    .string()
    .optional()
    .describe(
      'One line: where to click, what to pick ("Choose Sign up with GitHub").'
    ),
  link: z.string().optional().describe("A web page the step's button opens."),
  in_handoff_browser: z
    .boolean()
    .optional()
    .describe(
      "Open the link in the Handoff browser, so you can carry on from the person's login there."
    ),
  file: z
    .string()
    .optional()
    .describe("A file the step's button opens (full path)."),
});

const contentFields = {
  markdown: z
    .string()
    .max(DOCUMENT_MAX)
    .optional()
    .describe("document: the whole text, Markdown."),
  summary: z
    .string()
    .optional()
    .describe(
      "document: one plain sentence shown on top: what this is and what (if anything) the person should do."
    ),
  steps: z
    .array(step)
    .optional()
    .describe(
      'checklist: at most 7 steps only the person can do (sign up, sign in, pay, verify, approve). Each gets a button; without link or file it is "I did it".'
    ),
  notify: z
    .enum(["all", "each"])
    .optional()
    .describe(
      "checklist: wake you when all steps are done (default) or at each one."
    ),
  columns: z.array(field).optional().describe("table: its columns."),
  rows: z
    .array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])))
    .optional()
    .describe("table: rows, one value per column."),
  images: z
    .array(
      z.object({
        path: z.string().optional(),
        url: z.string().optional(),
        caption: z.string().optional(),
      })
    )
    .optional()
    .describe("images: full paths of image files you made, or https links."),
  html: z
    .string()
    .max(PAGE_MAX)
    .optional()
    .describe(
      "page: a whole HTML page. It runs sandboxed with no network: inline its CSS and JS."
    ),
  path: z.string().optional().describe("file: the file's full path."),
  fields: z
    .array(field)
    .optional()
    .describe(
      "form: what people fill in each time (types: text, number, money, date, choice, yesno, phone, email, photo)."
    ),
  note: z
    .string()
    .optional()
    .describe("form: one line on what to fill in and when. file: what it is."),
  submit_label: z
    .string()
    .optional()
    .describe('form: its button, e.g. "Add today\'s sales".'),
};

const artifactId = z.string().min(1).describe("The artifact's id.");
const appId = z
  .string()
  .min(1)
  .describe(
    "The app's id (its artifact id, as read_artifact or an @mention gives it)."
  );

/** What create_artifact makes (apps have their own tools). */
const CREATABLE_KINDS = ARTIFACT_KINDS.filter((kind) => kind !== "app") as [
  Exclude<ArtifactKind, "app">,
  ...Exclude<ArtifactKind, "app">[],
];

const recordValues = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()])
);

export const artifactToolSchemas = {
  create_artifact: z.object({
    title: z.string().min(1).describe('Short and plain, e.g. "Launch plan".'),
    kind: z.enum(CREATABLE_KINDS),
    ...contentFields,
    tell_me_on_new_entry: z
      .boolean()
      .optional()
      .describe(
        "form: wake you in this thread each time someone adds an entry."
      ),
  }),
  update_artifact: z.object({
    artifact_id: artifactId,
    title: z.string().optional(),
    ...contentFields,
    change: z
      .string()
      .optional()
      .describe('What changed, in a few words ("Added the budget").'),
    tell_me_on_new_entry: z.boolean().optional(),
  }),
  read_artifact: z.object({
    artifact_id: artifactId.optional().describe("Omit to list them."),
    version: z.number().int().min(1).optional(),
  }),
  query_artifact_rows: z.object({
    artifact_id: artifactId,
    from: z.string().optional().describe("First day, YYYY-MM-DD."),
    to: z.string().optional().describe("Last day, YYYY-MM-DD."),
    limit: z.number().int().min(1).max(200).optional(),
    collection: z
      .string()
      .optional()
      .describe("An app's collection (default: its first)."),
  }),
  create_app: z.object({
    form_app: formAppSchema
      .optional()
      .describe(
        "For a form people fill in and the records it collects (sign-ups, contacts, orders, requests): just its fields; Handoff lays it out."
      ),
    app: specAppSchema
      .optional()
      .describe(
        "The whole definition, for anything more (pages, lists, stats, charts, actions). Custom code only as a custom component on a page."
      ),
    template: z
      .enum(APP_TEMPLATE_IDS)
      .optional()
      .describe(
        "Start from a template (list_app_templates), then update_app to fit the business."
      ),
    name: z
      .string()
      .optional()
      .describe('With template: the app\'s name, e.g. "Iron House Members".'),
    description: z
      .string()
      .max(160)
      .optional()
      .describe(
        "With template and name: one plain sentence on what it's for, in this business's words."
      ),
    records: startRecordsSchema
      .optional()
      .describe(
        "With app or form_app: records it starts with, by collection (e.g. what the person already gave you)."
      ),
    tell_me_on_new_entry: z
      .boolean()
      .optional()
      .describe("Wake you each time a person adds a record."),
  }),
  list_app_templates: z.object({}),
  update_app: z.object({
    app_id: appId,
    patch: z
      .array(patchOpSchema)
      .optional()
      .describe(
        "JSON-patch operations on the current definition (read_artifact shows it)."
      ),
    // Checked whole by update_app; declared here only for the length limits.
    app: z
      .looseObject({
        html: z.string().max(CUSTOM_HTML_MAX).optional(),
        files: z
          .record(z.string(), z.string().max(CUSTOM_FILES_TOTAL_MAX))
          .optional(),
      })
      .optional()
      .describe("Or a whole new definition, same shape as create_app's app."),
    files: z
      .array(fileEditSchema)
      .max(FILE_EDITS_MAX)
      .optional()
      .describe(
        "A custom component's files, one at a time without resending the rest: write (add or replace a file), edit (replace exact text found once), delete, rename. A one-page component becomes files with its page as index.html."
      ),
    component: z
      .string()
      .optional()
      .describe(
        "With files: the custom component they're in (default: the app's only one)."
      ),
    change: z.string().optional().describe("What changed, in a few words."),
    tell_me_on_new_entry: z.boolean().optional(),
  }),
  write_app_records: z.object({
    app_id: appId,
    collection: z
      .string()
      .optional()
      .describe("Default: its first collection."),
    add: z
      .array(recordValues)
      .optional()
      .describe("New records: field key -> value."),
    update: z
      .array(z.object({ id: z.string(), values: recordValues }))
      .optional()
      .describe("Changes to records by _id (only the fields given)."),
    remove: z.array(z.string()).optional().describe("Record _ids to remove."),
  }),
  show_ui: z.object({ blocks: uiBlocksSchema }),
  list_databases: z.object({}),
  read_database_schema: z.object({
    database: z.string().describe("Its key, from list_databases."),
    tables: z
      .array(z.string())
      .max(20)
      .optional()
      .describe(
        "Only these tables (default: all, with a few sample rows each)."
      ),
  }),
  query_database: z.object({
    database: z.string().describe("Its key, from list_databases."),
    sql: z
      .string()
      .min(1)
      .max(20_000)
      .describe(
        "One SELECT (or WITH ... SELECT) in the database's SQL; values as :name."
      ),
    params: z
      .record(
        z.string(),
        z.union([z.string(), z.number(), z.boolean(), z.null()])
      )
      .optional()
      .describe("Values for the :names."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe("Rows to show (default 20)."),
  }),
};

export type CreateArtifactInput = z.output<
  typeof artifactToolSchemas.create_artifact
>;
export type UpdateArtifactInput = z.output<
  typeof artifactToolSchemas.update_artifact
>;

export const ARTIFACT_TOOL_DESCRIPTIONS = {
  create_artifact:
    "Make something people open beside the chat instead of reading it in a message: a document (plans, reports, drafts, anything over ~5 lines; give it a one-sentence summary), a table, images, a page (sandboxed HTML), a file you made (path), a simple form people fill in again and again (for anything more, create_app), or a checklist of the few steps only the person can do (sign up, sign in, pay, verify) with a button each. Do everything else yourself: never hand people a how-to guide to follow. Your next message shows it as a chip: then say in one line what it is.",
  update_artifact:
    "Change one of your artifacts: a new version people can step back through. Pass the whole new content for its kind (a form keeps its entries).",
  read_artifact:
    "Read an artifact (its newest version, or one version), or list this thread's artifacts and the workspace's forms. A form shows its fields and newest entries.",
  query_artifact_rows:
    "An app's records (a form's entries) between two dates, with totals of its number, money and yes/no fields and each record's _id.",
  create_app:
    "Build an app people use from Apps, full page, drawn with Handoff's own components and colours (light and dark): records they keep, forms (validated as typed: email, phone, numbers, dates, choices), tables, lists, charts, stats, pages with navigation and state, buttons that ask you to do work with the records, data from this computer or an integration, and several languages with a switcher (right-to-left too). A form and its records: form_app, one call. A common business app: a template (list_app_templates). Anything else: app. Your own HTML/CSS/JS goes only in a custom component on one of its pages, for what no component can draw.",
  list_app_templates:
    "Starting apps for common businesses (gym members, shop orders and stock, leads, bookings): their pages and records. Start from one with create_app's template when it fits what people asked for.",
  update_app:
    "Change or redesign an app: patch its definition (layout, colours, components, pages, actions, languages), edit a custom component's files one at a time, or replace it whole. Its records stay. A new version people can step back through.",
  write_app_records:
    "Add, change or remove an app's records, e.g. results of an ask (drafted messages) or rows synced from an integration.",
  show_ui:
    "Put a few buttons or quick replies under your message so people can do the next step in one click: open an artifact, file, folder or link, run a routine, reply, create a manager for their business (create_manager), or do something on this computer (run_on_computer: a plain sentence for the person plus the command for this computer's shell, e.g. lock the screen, join a Wi-Fi network, open an app). Also a key-value summary, a small table, a checklist, images or a link card. Nothing runs until a person clicks; Handoff asks them to confirm.",
  list_databases:
    'The databases on this computer people connected for apps (another app\'s Postgres, MySQL/MariaDB, SQLite or SQL Server), read-only. None yet: make an app that names one in "databases" and people connect it from the app (you never see the password).',
  read_database_schema:
    "A connected database's tables: columns, types, about how many rows, and a few sample rows. Read-only.",
  query_database:
    "Try a read on a connected database and see the rows, before putting it in an app's database source. One SELECT only (WITH is fine); writes, DDL, locks and several statements are refused. Read-only, with a row limit and a timeout.",
} as const;

/**
 * What each tool shows while it runs, in the chat's step list ("Designing
 * the app", "Saving records ×3"): set on the tool's definition as
 * `metadata.activity` (orchestratorProgress.ts activityOf reads it).
 */
export const ARTIFACT_TOOL_ACTIVITY: Record<
  keyof typeof ARTIFACT_TOOL_DESCRIPTIONS,
  string
> = {
  create_artifact: "Making a document",
  update_artifact: "Updating a document",
  read_artifact: "Reading a document",
  query_artifact_rows: "Looking through records",
  create_app: "Designing the app",
  list_app_templates: "Looking at app templates",
  update_app: "Updating the app",
  write_app_records: "Saving records",
  show_ui: "Adding next steps",
  list_databases: "Looking at your databases",
  read_database_schema: "Reading a database's tables",
  query_database: "Querying a database",
};

const fail = (message: string): never => {
  throw new ArtifactInputError(message);
};

type ContentInput = Partial<
  Pick<
    CreateArtifactInput,
    | "markdown"
    | "columns"
    | "rows"
    | "images"
    | "html"
    | "path"
    | "fields"
    | "note"
    | "submit_label"
    | "summary"
    | "steps"
    | "notify"
  >
>;

const fieldsOf = (input: ContentInput["fields"]) =>
  normalizeFields(
    (input ?? []).map((item) => ({
      label: item.label,
      type: item.type as FieldType,
      ...(item.options ? { options: item.options } : {}),
      ...(item.required ? { required: true } : {}),
      ...(item.currency ? { currency: item.currency } : {}),
      ...(item.key ? { key: item.key } : {}),
    }))
  );

const NAME_OF_PATH = /[^/\\]+$/u;

type StepInput = NonNullable<ContentInput["steps"]>[number];

const actionOfStep = (input: StepInput): ChecklistStep["action"] => {
  if (input.link) {
    return {
      kind: input.in_handoff_browser ? "open_browser" : "open_url",
      url: input.link,
    };
  }
  return input.file ? { kind: "open_file", path: input.file } : undefined;
};

const stepFromInput = (input: StepInput): ChecklistStep => {
  const action = actionOfStep(input);
  return {
    key: "",
    title: input.title,
    ...(input.hint ? { hint: input.hint } : {}),
    ...(action ? { action } : {}),
  };
};

const documentFromInput = (input: ContentInput): ArtifactContent => ({
  kind: "document",
  markdown: input.markdown ?? fail("Pass markdown."),
  ...(input.summary ? { summary: input.summary } : {}),
});

const checklistFromInput = (input: ContentInput): ArtifactContent => ({
  kind: "checklist",
  steps: (input.steps ?? fail("Pass the steps.")).map(stepFromInput),
  notify: input.notify ?? "all",
  ...(input.note ? { note: input.note } : {}),
});

/** The flat tool input as one version's content (checked later). */
export const contentFromInput = (
  kind: ArtifactKind,
  input: ContentInput
): ArtifactContent => {
  switch (kind) {
    case "document":
      return documentFromInput(input);
    case "checklist":
      return checklistFromInput(input);
    case "page":
      return { kind, html: input.html ?? fail("Pass html.") };
    case "table":
      return {
        kind,
        columns: fieldsOf(input.columns ?? fail("Pass columns.")),
        rows: input.rows ?? [],
      };
    case "images":
      return { kind, images: input.images ?? fail("Pass images.") };
    case "file": {
      const path = input.path ?? fail("Pass the file's path.");
      return {
        kind,
        path,
        name: NAME_OF_PATH.exec(path)?.[0] ?? path,
        ...(input.note ? { note: input.note } : {}),
      };
    }
    default:
      return {
        kind: "form",
        fields: fieldsOf(input.fields ?? fail("Pass the form's fields.")),
        ...(input.note ? { note: input.note } : {}),
        ...(input.submit_label ? { submitLabel: input.submit_label } : {}),
      };
  }
};

const CONTENT_KEYS = [
  "markdown",
  "columns",
  "rows",
  "images",
  "html",
  "path",
  "fields",
  "steps",
] as const;

/** Whether an update passes new content (else only the title changes). */
export const hasContent = (input: ContentInput): boolean =>
  CONTENT_KEYS.some((key) => input[key] !== undefined);

const KIND_OF_KEY: Record<(typeof CONTENT_KEYS)[number], ArtifactKind> = {
  markdown: "document",
  columns: "table",
  rows: "table",
  images: "images",
  html: "page",
  path: "file",
  fields: "form",
  steps: "checklist",
};

/** The kind an update's content is for (by the keys it passes). */
export const kindOfInput = (input: ContentInput): ArtifactKind | undefined => {
  const key = CONTENT_KEYS.find((name) => input[name] !== undefined);
  return key ? KIND_OF_KEY[key] : undefined;
};
