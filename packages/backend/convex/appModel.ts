import { z } from "zod";
import {
  CUSTOM_FILES_MAX,
  CUSTOM_FILES_TOTAL_MAX,
  DEFAULT_ENTRY,
  fileErrors,
} from "./appFiles";
import type { ArtifactField } from "./artifactModel";
import { FIELD_TYPES } from "./artifactModel";

// Apps: what agents build for people inside Handoff (Apps in the sidebar).
// An app is one definition, stored as a new artifact version at every
// change (artifactModel "app"), in one of two kinds:
//
// - `spec` (the default): a declarative app over Handoff's own component
//   catalog: pages, a flat map of components by id, state, named data
//   sources and actions. The web app draws it with the design system's
//   components (components/apps), so every app looks like Handoff, light
//   and dark, and the agent can patch any part of it later.
// - `custom`: the agent's own HTML/CSS/JS, for something truly different.
//   It runs in a sandboxed iframe (no network, no same-origin) and reaches
//   the same records, sources and actions through a small postMessage
//   bridge; Handoff's tokens and a tiny component kit are injected so it
//   can still look like Handoff.
//
// Both kinds share the app's identity (name, description, icon, accent),
// its record collections (artifactRows, by `collection`), its data sources
// and its actions. This file is the schema (the catalog the agent is given
// as its tool's input schema), the cross-reference checks and JSON-patch
// updates. Kept free of server imports: the web app uses it too.

export const APP_SCHEMA_VERSION = 1;

// ---- Limits --------------------------------------------------------------------------

export const APP_NAME_MAX = 60;
export const APP_DESCRIPTION_MAX = 160;
const LABEL_MAX = 80;
const TEXT_MAX = 2000;
const PROMPT_MAX = 2000;
export const PAGES_MAX = 12;
export const COMPONENTS_MAX = 200;
export const COLLECTIONS_MAX = 10;
export const COLLECTION_FIELDS_MAX = 30;
export const SOURCES_MAX = 30;
export const ACTIONS_MAX = 40;
export const STATE_MAX = 40;
export const CHILDREN_MAX = 40;
export const STATIC_ROWS_MAX = 200;
export const CUSTOM_HTML_MAX = 300_000;
export const PATCH_OPS_MAX = 100;
/** Rows one records source reads at most (newest first). */
export const SOURCE_ROWS_MAX = 1000;
/** Snapshots a computer source's history keeps (one per refresh). */
export const HISTORY_MAX = 120;
/** How often a live integration source reads again (seconds). */
export const INTEGRATION_REFRESH_MIN = 15;
export const INTEGRATION_REFRESH_MAX = 86_400;
export const INTEGRATION_REFRESH_DEFAULT = 300;
/** How often a database source reads again while open (seconds). */
export const DATABASE_REFRESH_MIN = 30;
export const DATABASE_REFRESH_MAX = 86_400;
export const DATABASE_REFRESH_DEFAULT = 120;
/** Rows one database query hands an app at most. */
export const DATABASE_ROWS_MAX = 5000;
export const DATABASE_QUERY_MAX = 20_000;
/** Databases an app may read. */
export const DATABASES_MAX = 4;

// ---- Vocabulary -------------------------------------------------------------------------

/**
 * Icons an app, page, stat or button may use: Handoff's icon set (the web
 * app maps each name to its Hugeicons glyph, components/apps/app-icon.tsx).
 */
export const APP_ICONS = [
  "activity",
  "analytics",
  "award",
  "battery",
  "book",
  "briefcase",
  "building",
  "calendar",
  "camera",
  "car",
  "cart",
  "chart",
  "chat",
  "check",
  "checklist",
  "clock",
  "coffee",
  "computer",
  "cpu",
  "dashboard",
  "database",
  "dumbbell",
  "folder",
  "gift",
  "globe",
  "graduation",
  "heart",
  "home",
  "invoice",
  "laptop",
  "leaf",
  "location",
  "mail",
  "megaphone",
  "message",
  "money",
  "music",
  "note",
  "package",
  "paw",
  "pie-chart",
  "plane",
  "plant",
  "plus",
  "qr",
  "restaurant",
  "rocket",
  "school",
  "search",
  "settings",
  "sparkles",
  "star",
  "storage",
  "store",
  "sun",
  "tag",
  "target",
  "tasks",
  "ticket",
  "truck",
  "user",
  "users",
  "wallet",
  "wrench",
] as const;
export type AppIcon = (typeof APP_ICONS)[number];

/** An app's colour: one of the theme's hues (never a raw colour). */
export const APP_ACCENTS = [
  "brand",
  "green",
  "amber",
  "red",
  "blue",
  "violet",
  "teal",
  "rose",
  "orange",
  "gray",
] as const;
export type AppAccent = (typeof APP_ACCENTS)[number];

/** A badge's, stat's or alert's tone; `accent` is the app's own colour. */
export const TONES = [
  "neutral",
  "accent",
  "green",
  "amber",
  "red",
  "blue",
  "violet",
  "teal",
  "rose",
] as const;
export type Tone = (typeof TONES)[number];

export const FORMATS = [
  "text",
  "number",
  "integer",
  "money",
  "percent",
  "date",
  "relative_date",
  "yesno",
] as const;
export type ValueFormat = (typeof FORMATS)[number];

export const CONDITION_OPS = [
  "eq",
  "neq",
  "lt",
  "lte",
  "gt",
  "gte",
  "contains",
  "in",
  "empty",
  "not_empty",
] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

/** What a computer source reads (the desktop host's metrics). */
export const COMPUTER_VIEWS = ["now", "history", "disks", "cores"] as const;
export type ComputerView = (typeof COMPUTER_VIEWS)[number];

/** The columns each computer view's rows have. */
export const COMPUTER_FIELDS: Record<ComputerView, readonly string[]> = {
  now: [
    "time",
    "battery_percent",
    "charging",
    "cpu_percent",
    "memory_percent",
    "memory_used_gb",
    "memory_total_gb",
    "storage_percent",
    "storage_used_gb",
    "storage_total_gb",
    "uptime_hours",
  ],
  history: [
    "time",
    "battery_percent",
    "cpu_percent",
    "memory_percent",
    "storage_percent",
  ],
  disks: ["name", "used_gb", "free_gb", "total_gb", "percent"],
  cores: ["core", "percent"],
};

/** Every record has these besides its collection's fields. */
export const RECORD_META_FIELDS = ["_id", "_created", "_updated"] as const;

// ---- Building blocks ----------------------------------------------------------------------

const IDENTIFIER = /^[a-z][a-z0-9_]{0,39}$/u;
const id = z
  .string()
  .regex(IDENTIFIER, "lowercase letters, digits and _, starting with a letter");
const label = z.string().trim().min(1).max(LABEL_MAX);
const text = z.string().max(TEXT_MAX);
const icon = z.enum(APP_ICONS);
const tone = z.enum(TONES);
const scalar = z.union([
  z.string().max(TEXT_MAX),
  z.number(),
  z.boolean(),
  z.null(),
]);
export type Scalar = z.infer<typeof scalar>;

/** A value worked out when the app draws (state, a total, today...). */
const expression = z.union([
  z
    .object({ expr: z.literal("state"), key: id })
    .describe("The current value of a state key."),
  z
    .object({ expr: z.literal("count"), source: id })
    .describe("How many rows a source has."),
  z
    .object({
      expr: z.enum(["sum", "avg", "min", "max", "first", "last"]),
      source: id,
      field: z.string(),
    })
    .describe("A field over a source's rows (first/last: of its order)."),
  z
    .object({ expr: z.literal("today"), days: z.number().int().optional() })
    .describe("Today as YYYY-MM-DD, plus `days` (negative: before)."),
  z
    .object({ expr: z.literal("row"), field: z.string() })
    .describe("A field of the row being drawn or clicked (lists, tables)."),
]);
export type Expression = z.infer<typeof expression>;

const value = z.union([scalar, expression]);
export type Value = z.infer<typeof value>;

const condition = z.object({
  field: z.string().describe("A field of the rows (or a derived one)."),
  op: z.enum(CONDITION_OPS),
  value: z
    .union([value, z.array(scalar).max(50)])
    .optional()
    .describe(
      "Compared value. A state value that is empty skips the condition."
    ),
});
export type Condition = z.infer<typeof condition>;

const currencyCode = z
  .string()
  .regex(/^[A-Z]{3}$/u)
  .describe("An ISO 4217 code, e.g. USD, EUR, SAR.");

const field = z.object({
  key: id,
  label,
  type: z.enum(FIELD_TYPES),
  options: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  required: z.boolean().optional(),
  currency: currencyCode.optional(),
});

const collection = z.object({
  label,
  fields: z.array(field).min(1).max(COLLECTION_FIELDS_MAX),
  link: z
    .object({ app: z.string().min(1).max(64), collection: id })
    .optional()
    .describe(
      "Share another app's records instead of keeping its own: that app's id and collection (its fields are copied in)."
    ),
});
export type AppCollection = z.infer<typeof collection>;

const derived = z
  .object({
    cases: z
      .array(z.object({ when: z.array(condition).min(1), value: scalar }))
      .min(1)
      .max(10),
    else: scalar.optional(),
  })
  .describe("A computed field: the first case whose conditions all hold.");

const sort = z.object({
  field: z.string(),
  dir: z.enum(["asc", "desc"]).optional(),
});

// ---- Data sources -------------------------------------------------------------------------

const recordsSource = z
  .object({
    kind: z.literal("records"),
    collection: id,
    where: z.array(condition).max(10).optional(),
    derive: z.record(id, derived).optional(),
    sort: sort.optional(),
    limit: z.number().int().min(1).max(SOURCE_ROWS_MAX).optional(),
  })
  .describe("Rows of one of the app's collections, filtered and sorted.");

const computerSource = z
  .object({
    kind: z.literal("computer"),
    view: z.enum(COMPUTER_VIEWS),
    refresh_seconds: z.number().int().min(2).max(300).optional(),
  })
  .describe(
    "This computer, read by the desktop app: now (battery, CPU, memory, storage), history (those over time), disks, cores."
  );

/** A column of a live integration source: where its value is in each item. */
const integrationField = z.object({
  key: id,
  path: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      "Dotted path to the value in each item, e.g. customer.email or labels.0.name (default: the key)."
    ),
  label: label.optional(),
  type: z
    .enum(["text", "number", "money", "date", "yesno"])
    .optional()
    .describe(
      "date reads ISO times and unix seconds or ms; number and money read numeric text."
    ),
  currency: currencyCode.optional(),
  scale: z
    .number()
    .positive()
    .optional()
    .describe("Multiply numbers by this, e.g. 0.01 for amounts in cents."),
});
export type IntegrationField = z.infer<typeof integrationField>;

/** A param sent with a live integration call (plain JSON, no expressions). */
const integrationParam = z.union([
  scalar,
  z.array(scalar).max(50),
  z.record(z.string(), scalar),
]);

const integrationSource = z
  .object({
    kind: z.literal("integration"),
    integration: id.describe(
      "A connected integration, e.g. linear, stripe, sentry (the <integration> of your mcp__<integration>__<tool> tools)."
    ),
    operation: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe(
        "Live: the integration's read-only tool to call, e.g. list_customers (the <tool> of mcp__<integration>__<tool>). Handoff calls it with the person's own connection when the app opens and every refresh_seconds; an app never calls a tool that changes anything."
      ),
    params: z
      .record(z.string(), integrationParam)
      .optional()
      .describe("Live: the tool's arguments."),
    rows: z
      .string()
      .max(200)
      .optional()
      .describe(
        'Live: dotted path to the list of items in the result, e.g. data or issues.nodes; "." for the result itself as one row (default: the result if it is a list, else its first list, else the result as one row).'
      ),
    fields: z
      .array(integrationField)
      .min(1)
      .max(COLLECTION_FIELDS_MAX)
      .optional()
      .describe("Live: the columns each row has."),
    refresh_seconds: z
      .number()
      .int()
      .min(INTEGRATION_REFRESH_MIN)
      .max(INTEGRATION_REFRESH_MAX)
      .optional()
      .describe(
        `Live: how often it reads again while open (default ${INTEGRATION_REFRESH_DEFAULT}).`
      ),
    limit: z.number().int().min(1).max(SOURCE_ROWS_MAX).optional(),
    collection: id
      .optional()
      .describe("Synced: the collection the agent writes the rows into."),
    instructions: text
      .optional()
      .describe("Synced: what to fetch, for the agent that syncs it."),
    where: z.array(condition).max(10).optional(),
    sort: sort.optional(),
  })
  .describe(
    "Data from a connected integration. Live (operation + fields): Handoff reads it straight from the integration, read-only; people who haven't connected it see a Connect button. Synced (collection + instructions): you write the rows into a collection and Refresh asks you to sync again."
  );
export type IntegrationSource = z.infer<typeof integrationSource>;

/** A live integration binding (Handoff calls the integration itself). */
export const isLiveIntegration = (
  item: AppSource | undefined
): item is IntegrationSource & { operation: string } =>
  item?.kind === "integration" && typeof item.operation === "string";

const databaseParam = z.union([
  scalar,
  z
    .object({ expr: z.literal("state"), key: id })
    .describe("The current value of a state key (a filter, a date)."),
  z
    .object({ expr: z.literal("today"), days: z.number().int().optional() })
    .describe("Today as YYYY-MM-DD, plus `days` (negative: before)."),
]);
export type DatabaseParam = z.infer<typeof databaseParam>;

const databaseSource = z
  .object({
    kind: z.literal("database"),
    database: id.describe(
      'A database on this computer, by its key in the app\'s "databases" (list_databases shows the connected ones).'
    ),
    query: z
      .string()
      .min(1)
      .max(DATABASE_QUERY_MAX)
      .describe(
        "One SELECT (WITH ... SELECT is fine) in the database's own SQL, tried first with query_database. Name values :name and give them in params, never paste them in. Aggregate in SQL (GROUP BY, SUM, COUNT) so few rows come back. Anything but a single read is refused."
      ),
    params: z
      .record(id, databaseParam)
      .optional()
      .describe(
        'Values for the query\'s :names: fixed, a state key ({"expr":"state","key":"from"}) or a day ({"expr":"today","days":-30}). A state change reads again.'
      ),
    fields: z
      .array(integrationField)
      .min(1)
      .max(COLLECTION_FIELDS_MAX)
      .describe(
        "The columns each row has: key (lowercase, as the query names it, or give path: the column's exact name), type number/money/date/yesno/text."
      ),
    refresh_seconds: z
      .number()
      .int()
      .min(DATABASE_REFRESH_MIN)
      .max(DATABASE_REFRESH_MAX)
      .optional()
      .describe(
        `How often it reads again while someone has the app open (default ${DATABASE_REFRESH_DEFAULT}; people can change it). Nothing is read while nobody looks.`
      ),
    limit: z.number().int().min(1).max(DATABASE_ROWS_MAX).optional(),
    where: z.array(condition).max(10).optional(),
    sort: sort.optional(),
  })
  .describe(
    "Live rows from a database on this computer (another app's Postgres, MySQL, SQLite or SQL Server), read-only: Handoff runs your query on a read-only connection with a row limit and a timeout, caches it, and re-reads it while the app is open. People connect the database from the app; you never see its password."
  );
export type DatabaseSource = z.infer<typeof databaseSource>;

/** What the app says about a database it reads, for its Connect card. */
const databaseHint = z
  .object({
    label: label.describe('What people call it, e.g. "Shop database".'),
    kind: z
      .enum(["postgres", "mysql", "sqlite", "sqlserver"])
      .optional()
      .describe("Prefills the Connect card."),
    host: z.string().max(200).optional(),
    port: z.number().int().min(1).max(65_535).optional(),
    database: z.string().max(120).optional(),
    user: z.string().max(120).optional(),
    file: z
      .string()
      .max(500)
      .optional()
      .describe("SQLite: the file's full path, if you found it."),
    note: text
      .optional()
      .describe("One line on where it comes from, e.g. which app uses it."),
  })
  .describe(
    "A database the app reads. People connect it from the app (passwords never reach you); its key is what database sources name."
  );
export type DatabaseHint = z.infer<typeof databaseHint>;

const staticSource = z
  .object({
    kind: z.literal("static"),
    rows: z.array(z.record(z.string(), scalar)).max(STATIC_ROWS_MAX),
  })
  .describe("Fixed rows written into the app.");

const source = z.discriminatedUnion("kind", [
  recordsSource,
  computerSource,
  integrationSource,
  databaseSource,
  staticSource,
]);
export type AppSource = z.infer<typeof source>;

// ---- Actions ------------------------------------------------------------------------------

const actionSpec = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("navigate"), page: id }),
  z.object({ kind: z.literal("set_state"), key: id, value }),
  z.object({
    kind: z.literal("add_record"),
    collection: id,
    values: z.record(id, value),
  }),
  z.object({
    kind: z.literal("update_record"),
    collection: id,
    record: value.optional().describe("The record's _id (default: the row)."),
    values: z.record(id, value),
  }),
  z.object({
    kind: z.literal("delete_record"),
    collection: id,
    record: value.optional(),
    confirm: label.optional(),
  }),
  z
    .object({
      kind: z.literal("ask_agent"),
      prompt: z.string().min(1).max(PROMPT_MAX),
      records: z
        .union([
          z.object({ source: id }),
          z.literal("selected"),
          z.literal("row"),
        ])
        .optional()
        .describe("Rows sent with the ask."),
      output_collection: id
        .optional()
        .describe("Where the agent writes its results (write_app_records)."),
      done_message: label.optional(),
    })
    .describe(
      "Asks the agent that made the app to do work (only as a named action)."
    ),
  z.object({ kind: z.literal("refresh"), source: id }),
  z.object({ kind: z.literal("open_url"), url: z.url() }),
]);
export type AppActionSpec = z.infer<typeof actionSpec>;

const actionRef = z
  .union([id, actionSpec])
  .describe("A named action's id, or an action written in place.");
const actionValue = z.union([actionRef, z.array(actionRef).min(1).max(5)]);
export type AppActionRef = z.infer<typeof actionValue>;

// ---- Components (a flat map by id; containers list their children) ---------------------------

const showIf = z
  .object({ left: value, op: z.enum(CONDITION_OPS), right: value.optional() })
  .describe("Shown only while this holds.");

const base = { show_if: showIf.optional() };
const children = z.array(id).max(CHILDREN_MAX);
const options = z
  .array(z.object({ label, value: z.string().max(LABEL_MAX) }))
  .min(1)
  .max(20);
const column = z.object({
  field: z.string(),
  label: label.optional(),
  format: z.enum(FORMATS).optional(),
  tones: z
    .record(z.string(), tone)
    .optional()
    .describe("Shown as a badge, toned by value."),
});

const component = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stack"),
    children,
    direction: z.enum(["vertical", "horizontal"]).optional(),
    gap: z.enum(["sm", "md", "lg"]).optional(),
    align: z.enum(["start", "center", "end", "between"]).optional(),
    ...base,
  }),
  z.object({
    type: z.literal("grid"),
    children,
    columns: z.number().int().min(1).max(4),
    ...base,
  }),
  z.object({
    type: z.literal("card"),
    children,
    title: label.optional(),
    description: text.optional(),
    icon: icon.optional(),
    variant: z.enum(["plain", "tinted", "sunken"]).optional(),
    ...base,
  }),
  z.object({
    type: z.literal("tabs"),
    tabs: z.array(z.object({ label, children })).min(1).max(8),
    ...base,
  }),
  z.object({
    type: z.literal("heading"),
    text: value,
    subtitle: value.optional(),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    ...base,
  }),
  z.object({
    type: z.literal("text"),
    text: value,
    tone: z.enum(["default", "muted"]).optional(),
    ...base,
  }),
  z.object({ type: z.literal("markdown"), text, ...base }),
  z.object({
    type: z.literal("stat"),
    label,
    value,
    format: z.enum(FORMATS).optional(),
    currency: currencyCode
      .optional()
      .describe("For money: the currency (default: the field's own)."),
    unit: z.string().max(12).optional(),
    icon: icon.optional(),
    tone: tone.optional(),
    hint: value.optional(),
    ...base,
  }),
  z.object({
    type: z.literal("progress"),
    label,
    value,
    max: value.optional(),
    format: z.enum(FORMATS).optional(),
    ...base,
  }),
  z.object({
    type: z.literal("badge"),
    text: value,
    tone: tone.optional(),
    ...base,
  }),
  z.object({
    type: z.literal("alert"),
    title: label,
    text: value.optional(),
    tone: z.enum(["info", "success", "warning", "danger"]).optional(),
    ...base,
  }),
  z.object({
    type: z.literal("key_value"),
    items: z
      .array(z.object({ label, value, format: z.enum(FORMATS).optional() }))
      .min(1)
      .max(16),
    ...base,
  }),
  z.object({
    type: z.literal("table"),
    source: id,
    columns: z.array(column).min(1).max(12),
    title: label.optional(),
    empty_text: label.optional(),
    totals: z.boolean().optional().describe("A totals row for number/money."),
    selectable: id.optional().describe("A state key holding the picked _ids."),
    row_actions: z
      .array(z.object({ label, action: actionValue, icon: icon.optional() }))
      .max(3)
      .optional(),
    on_row_click: actionValue.optional(),
    ...base,
  }),
  z.object({
    type: z.literal("list"),
    source: id,
    title: z.string(),
    subtitle: z.string().optional(),
    meta: z.string().optional(),
    meta_format: z.enum(FORMATS).optional(),
    badge: z
      .object({
        field: z.string(),
        tones: z.record(z.string(), tone).optional(),
      })
      .optional(),
    icon: icon.optional(),
    empty_text: label.optional(),
    item_actions: z
      .array(z.object({ label, action: actionValue, icon: icon.optional() }))
      .max(3)
      .optional(),
    on_item_click: actionValue.optional(),
    ...base,
  }),
  z.object({
    type: z.literal("chart"),
    source: id,
    chart: z.enum(["line", "area", "bar", "donut"]),
    x: z.string().describe("The field along the bottom (or the slices)."),
    y: z.array(z.string()).min(1).max(4).describe("Number fields plotted."),
    title: label.optional(),
    format: z.enum(FORMATS).optional(),
    currency: currencyCode
      .optional()
      .describe("For money: the currency (default: the y field's own)."),
    unit: z.string().max(12).optional(),
    y_max: z.number().optional(),
    height: z.enum(["sm", "md", "lg"]).optional(),
    ...base,
  }),
  z.object({
    type: z.literal("form"),
    collection: id,
    fields: z.array(id).max(COLLECTION_FIELDS_MAX).optional(),
    title: label.optional(),
    description: text.optional(),
    submit_label: label.optional(),
    defaults: z.record(id, value).optional(),
    after_submit: actionValue.optional(),
    ...base,
  }),
  z.object({
    type: z.literal("input"),
    state: id,
    label,
    input: z.enum(["text", "search", "number", "date"]).optional(),
    placeholder: label.optional(),
    ...base,
  }),
  z.object({ type: z.literal("select"), state: id, label, options, ...base }),
  z.object({ type: z.literal("segmented"), state: id, options, ...base }),
  z.object({
    type: z.literal("button"),
    label,
    action: actionValue,
    variant: z
      .enum(["primary", "secondary", "ghost", "destructive"])
      .optional(),
    icon: icon.optional(),
    ...base,
  }),
  z.object({
    type: z.literal("chat_input"),
    action: id.describe("A named ask_agent action; the typed text is added."),
    placeholder: label.optional(),
    ...base,
  }),
  z.object({ type: z.literal("image"), url: z.url(), alt: label, ...base }),
  z.object({ type: z.literal("divider"), ...base }),
]);
export type AppComponent = z.infer<typeof component>;
export type AppComponentType = AppComponent["type"];

const page = z.object({
  id,
  title: label,
  icon: icon.optional(),
  children: children.min(1),
});
export type AppPage = z.infer<typeof page>;

// ---- The definition -----------------------------------------------------------------------

const identity = {
  schema: z.literal(APP_SCHEMA_VERSION).optional(),
  name: z.string().trim().min(1).max(APP_NAME_MAX),
  description: z
    .string()
    .trim()
    .min(1)
    .max(APP_DESCRIPTION_MAX)
    .describe("One plain sentence: what it's for."),
  icon,
  accent: z.enum(APP_ACCENTS),
  collections: z
    .record(id, collection)
    .optional()
    .describe("Where the app's records live (people and agents add them)."),
  sources: z.record(id, source).optional(),
  databases: z
    .record(id, databaseHint)
    .optional()
    .describe(
      "Databases on this computer the app reads (another app's Postgres, MySQL, SQLite, SQL Server), by key. Each gets a Connect card; database sources name the key."
    ),
  actions: z.record(id, actionSpec).optional(),
};

export const specAppSchema = z.object({
  kind: z.literal("spec"),
  ...identity,
  state: z
    .record(id, scalar)
    .optional()
    .describe("State keys and their first values."),
  nav: z.enum(["tabs", "sidebar"]).optional(),
  pages: z.array(page).min(1).max(PAGES_MAX),
  components: z.record(id, component),
});

export const customAppSchema = z.object({
  kind: z.literal("custom"),
  ...identity,
  html: z
    .string()
    .min(1)
    .max(CUSTOM_HTML_MAX)
    .optional()
    .describe(
      "One page: a whole HTML page with inline CSS/JS. Or give files instead. No network. window.handoff: records.list/add/update/remove(collection...), source(id), run(actionId, {recordIds, text}), onChange(fn). Handoff's CSS (tokens, .hx-* kit) is already loaded."
    ),
  // Per-file limit: fileErrors (CUSTOM_FILE_MAX, with a clearer message).
  files: z
    .record(z.string(), z.string().max(CUSTOM_FILES_TOTAL_MAX))
    .optional()
    .describe(
      `Several files instead of html, by relative path: pages (.html), .css, .js modules, .svg, .json; .png/.jpg/.woff2 as base64. Relative links between pages, <link> stylesheets, <script src>, module imports and images work. Also window.handoff.navigate(href), .page, .asset(path). At most ${CUSTOM_FILES_MAX} files, ${CUSTOM_FILES_TOTAL_MAX.toLocaleString("en-US")} characters in all.`
    ),
  entry: z
    .string()
    .optional()
    .describe(`With files: the first page (default ${DEFAULT_ENTRY}).`),
});

export const appDefinitionSchema = z.discriminatedUnion("kind", [
  specAppSchema,
  customAppSchema,
]);
export type AppDefinition = z.infer<typeof appDefinitionSchema>;
export type SpecApp = z.infer<typeof specAppSchema>;
export type CustomApp = z.infer<typeof customAppSchema>;

export const patchOpSchema = z.object({
  op: z.enum(["add", "replace", "remove"]),
  path: z
    .string()
    .describe('A JSON pointer, e.g. "/components/members/columns/0".'),
  // Any value; a string (a custom app's whole html) at most CUSTOM_HTML_MAX.
  value: z.union([z.string().max(CUSTOM_HTML_MAX), z.unknown()]).optional(),
});
export type PatchOp = z.infer<typeof patchOpSchema>;

// ---- Checks ---------------------------------------------------------------------------------

export type AppCheck =
  | { app: AppDefinition; ok: true }
  | { error: string; ok: false };

const ISSUES_SHOWN = 6;

const issuePath = (path: readonly PropertyKey[]): string =>
  path.map((part) => String(part)).join(".") || "(app)";

const zodMessage = (error: z.ZodError): string =>
  error.issues
    .slice(0, ISSUES_SHOWN)
    .map((issue) => `${issuePath(issue.path)}: ${issue.message}`)
    .join("; ");

interface RefContext {
  actions: Set<string>;
  askActions: Set<string>;
  collections: Map<string, Set<string>>;
  components: Set<string>;
  databases: Set<string>;
  errors: string[];
  pages: Set<string>;
  sourceFields: Map<string, Set<string> | null>;
  state: Set<string>;
}

const listOf = (names: Iterable<string>): string => {
  const all = [...names];
  return all.length > 0 ? all.join(", ") : "none";
};

const want = (
  ctx: RefContext,
  at: string,
  kind: "action" | "collection" | "component" | "page" | "source" | "state key",
  name: string
): boolean => {
  const pool: Record<typeof kind, Iterable<string>> = {
    action: ctx.actions,
    collection: ctx.collections.keys(),
    component: ctx.components,
    page: ctx.pages,
    source: ctx.sourceFields.keys(),
    "state key": ctx.state,
  };
  const names = new Set(pool[kind]);
  if (names.has(name)) {
    return true;
  }
  ctx.errors.push(`${at}: no ${kind} "${name}" (there are: ${listOf(names)})`);
  return false;
};

const wantField = (
  ctx: RefContext,
  at: string,
  sourceId: string,
  name: string
): void => {
  const fields = ctx.sourceFields.get(sourceId);
  if (!fields || fields.has(name)) {
    return;
  }
  ctx.errors.push(
    `${at}: source "${sourceId}" has no field "${name}" (it has: ${listOf(fields)})`
  );
};

const checkValue = (ctx: RefContext, at: string, raw: unknown): void => {
  if (typeof raw !== "object" || raw === null || !("expr" in raw)) {
    return;
  }
  const expr = raw as Expression;
  if (expr.expr === "state") {
    want(ctx, at, "state key", expr.key);
  } else if (expr.expr === "count") {
    want(ctx, at, "source", expr.source);
  } else if ("source" in expr && want(ctx, at, "source", expr.source)) {
    wantField(ctx, at, expr.source, expr.field);
  }
};

const checkConditions = (
  ctx: RefContext,
  at: string,
  conditions: readonly Condition[] | undefined,
  fields: Set<string> | null
): void => {
  for (const [index, item] of (conditions ?? []).entries()) {
    if (fields && !fields.has(item.field)) {
      ctx.errors.push(
        `${at}.${index}: no field "${item.field}" (there are: ${listOf(fields)})`
      );
    }
    if (!Array.isArray(item.value)) {
      checkValue(ctx, `${at}.${index}.value`, item.value);
    }
  }
};

const collectionFields = (
  ctx: RefContext,
  at: string,
  name: string
): Set<string> | null => {
  const fields = ctx.collections.get(name);
  if (fields) {
    return new Set([...fields, ...RECORD_META_FIELDS]);
  }
  want(ctx, at, "collection", name);
  return null;
};

/** The fields a source's rows have (null: unknown, e.g. static rows vary). */
const fieldsOfSource = (
  ctx: RefContext,
  sourceId: string,
  item: AppSource
): Set<string> | null => {
  const at = `sources.${sourceId}`;
  if (item.kind === "computer") {
    return new Set(COMPUTER_FIELDS[item.view]);
  }
  if (item.kind === "static") {
    const keys = new Set(item.rows.flatMap((row) => Object.keys(row)));
    return keys.size > 0 ? keys : null;
  }
  if (item.kind === "integration") {
    return integrationFields(ctx, at, item);
  }
  if (item.kind === "database") {
    return databaseFields(ctx, at, item);
  }
  const fields = collectionFields(ctx, `${at}.collection`, item.collection);
  if (!fields) {
    return null;
  }
  checkConditions(ctx, `${at}.where`, item.where, fields);
  const derive = item.kind === "records" ? (item.derive ?? {}) : {};
  for (const [key, rule] of Object.entries(derive)) {
    for (const [index, each] of rule.cases.entries()) {
      checkConditions(
        ctx,
        `${at}.derive.${key}.cases.${index}.when`,
        each.when,
        fields
      );
    }
    fields.add(key);
  }
  return fields;
};

/** A database source's columns; its database must be one the app declares. */
const databaseFields = (
  ctx: RefContext,
  at: string,
  item: DatabaseSource
): Set<string> => {
  if (!ctx.databases.has(item.database)) {
    ctx.errors.push(
      `${at}.database: no database "${item.database}" in the app's "databases" (there are: ${listOf(ctx.databases)}); declare it there so people can connect it`
    );
  }
  const fields = new Set(item.fields.map((each) => each.key));
  if (fields.size !== item.fields.length) {
    ctx.errors.push(`${at}.fields: a key is there twice`);
  }
  for (const name of Object.keys(item.params ?? {})) {
    if (!item.query.includes(`:${name}`)) {
      ctx.errors.push(`${at}.params.${name}: the query has no :${name}`);
    }
  }
  for (const [name, param] of Object.entries(item.params ?? {})) {
    if (typeof param === "object" && param !== null && param.expr === "state") {
      want(ctx, `${at}.params.${name}`, "state key", param.key);
    }
  }
  checkConditions(ctx, `${at}.where`, item.where, fields);
  return fields;
};

/** A live binding's columns, or a synced one's collection fields. */
const integrationFields = (
  ctx: RefContext,
  at: string,
  item: IntegrationSource
): Set<string> | null => {
  const live = item.operation !== undefined;
  const synced =
    item.collection !== undefined || item.instructions !== undefined;
  if (live === synced) {
    ctx.errors.push(
      `${at}: give operation and fields (live: Handoff reads the integration) or collection and instructions (synced: you write the rows), not ${live ? "both" : "neither"}`
    );
    return null;
  }
  let fields: Set<string> | null;
  if (live) {
    if (!item.fields) {
      ctx.errors.push(`${at}.fields: say which columns each row has`);
      return null;
    }
    fields = new Set(item.fields.map((each) => each.key));
    if (fields.size !== item.fields.length) {
      ctx.errors.push(`${at}.fields: a key is there twice`);
    }
  } else {
    if (!(item.collection && item.instructions)) {
      ctx.errors.push(
        `${at}: a synced source needs both collection and instructions`
      );
      return null;
    }
    fields = collectionFields(ctx, `${at}.collection`, item.collection);
  }
  if (fields) {
    checkConditions(ctx, `${at}.where`, item.where, fields);
  }
  return fields;
};

const checkAskAgent = (
  ctx: RefContext,
  at: string,
  action: Extract<AppActionSpec, { kind: "ask_agent" }>,
  named: boolean
): void => {
  if (!named) {
    ctx.errors.push(
      `${at}: ask_agent must be a named action (put it in "actions" and use its id)`
    );
  }
  if (typeof action.records === "object") {
    want(ctx, `${at}.records`, "source", action.records.source);
  }
  if (action.output_collection) {
    want(
      ctx,
      `${at}.output_collection`,
      "collection",
      action.output_collection
    );
  }
};

const checkRecordAction = (
  ctx: RefContext,
  at: string,
  action: Extract<
    AppActionSpec,
    { kind: "add_record" | "update_record" | "delete_record" }
  >
): void => {
  const fields = collectionFields(ctx, at, action.collection);
  const values = "values" in action ? action.values : {};
  for (const [key, raw] of Object.entries(values)) {
    if (fields && !fields.has(key)) {
      ctx.errors.push(
        `${at}.values: no field "${key}" in "${action.collection}"`
      );
    }
    checkValue(ctx, `${at}.values.${key}`, raw);
  }
  if ("record" in action) {
    checkValue(ctx, `${at}.record`, action.record);
  }
};

const checkAction = (
  ctx: RefContext,
  at: string,
  action: AppActionSpec,
  named: boolean
): void => {
  if (action.kind === "navigate") {
    want(ctx, at, "page", action.page);
  } else if (action.kind === "set_state") {
    want(ctx, at, "state key", action.key);
    checkValue(ctx, `${at}.value`, action.value);
  } else if (action.kind === "refresh") {
    want(ctx, at, "source", action.source);
  } else if (action.kind === "ask_agent") {
    checkAskAgent(ctx, at, action, named);
  } else if (action.kind !== "open_url") {
    checkRecordAction(ctx, at, action);
  }
};

const checkActionValue = (
  ctx: RefContext,
  at: string,
  raw: AppActionRef | undefined
): void => {
  if (raw === undefined) {
    return;
  }
  const items = Array.isArray(raw) ? raw : [raw];
  for (const [index, item] of items.entries()) {
    const where = items.length > 1 ? `${at}.${index}` : at;
    if (typeof item === "string") {
      want(ctx, where, "action", item);
    } else {
      checkAction(ctx, where, item, false);
    }
  }
};

const sourceRef = (ctx: RefContext, at: string, sourceId: string) =>
  want(ctx, `${at}.source`, "source", sourceId);

const checkDataComponent = (
  ctx: RefContext,
  at: string,
  item: Extract<AppComponent, { type: "table" | "list" | "chart" }>
): void => {
  if (!sourceRef(ctx, at, item.source)) {
    return;
  }
  if (item.type === "table") {
    for (const [index, col] of item.columns.entries()) {
      wantField(ctx, `${at}.columns.${index}`, item.source, col.field);
    }
    if (item.selectable) {
      want(ctx, `${at}.selectable`, "state key", item.selectable);
    }
    for (const [index, each] of (item.row_actions ?? []).entries()) {
      checkActionValue(ctx, `${at}.row_actions.${index}.action`, each.action);
    }
    checkActionValue(ctx, `${at}.on_row_click`, item.on_row_click);
    return;
  }
  if (item.type === "list") {
    for (const name of [
      item.title,
      item.subtitle,
      item.meta,
      item.badge?.field,
    ]) {
      if (name) {
        wantField(ctx, at, item.source, name);
      }
    }
    for (const [index, each] of (item.item_actions ?? []).entries()) {
      checkActionValue(ctx, `${at}.item_actions.${index}.action`, each.action);
    }
    checkActionValue(ctx, `${at}.on_item_click`, item.on_item_click);
    return;
  }
  for (const name of [item.x, ...item.y]) {
    wantField(ctx, at, item.source, name);
  }
};

const childrenOf = (item: AppComponent): string[] => {
  if (item.type === "tabs") {
    return item.tabs.flatMap((tab) => tab.children);
  }
  return "children" in item ? item.children : [];
};

const valuesOf = (item: AppComponent): [string, unknown][] => {
  const keys = ["text", "subtitle", "value", "hint", "max"] as const;
  const found: [string, unknown][] = keys
    .filter((key) => key in item)
    .map((key) => [key, (item as Record<string, unknown>)[key]]);
  if (item.type === "key_value") {
    found.push(
      ...item.items.map((entry, index): [string, unknown] => [
        `items.${index}.value`,
        entry.value,
      ])
    );
  }
  if (item.show_if) {
    found.push(
      ["show_if.left", item.show_if.left],
      ["show_if.right", item.show_if.right]
    );
  }
  return found;
};

const checkComponent = (
  ctx: RefContext,
  componentId: string,
  item: AppComponent
): void => {
  const at = `components.${componentId}`;
  for (const child of childrenOf(item)) {
    want(ctx, `${at}.children`, "component", child);
  }
  for (const [key, raw] of valuesOf(item)) {
    checkValue(ctx, `${at}.${key}`, raw);
  }
  switch (item.type) {
    case "table":
    case "list":
    case "chart":
      checkDataComponent(ctx, at, item);
      return;
    case "form": {
      const fields = collectionFields(ctx, `${at}.collection`, item.collection);
      for (const name of [
        ...(item.fields ?? []),
        ...Object.keys(item.defaults ?? {}),
      ]) {
        if (fields && !fields.has(name)) {
          ctx.errors.push(`${at}: no field "${name}" in "${item.collection}"`);
        }
      }
      checkActionValue(ctx, `${at}.after_submit`, item.after_submit);
      return;
    }
    case "input":
    case "select":
    case "segmented":
      want(ctx, `${at}.state`, "state key", item.state);
      return;
    case "button":
      checkActionValue(ctx, `${at}.action`, item.action);
      return;
    case "chat_input":
      if (want(ctx, `${at}.action`, "action", item.action)) {
        const named = ctx.actions.has(item.action);
        if (named && !ctx.askActions.has(item.action)) {
          ctx.errors.push(
            `${at}.action: "${item.action}" must be an ask_agent action`
          );
        }
      }
      return;
    default:
      return;
  }
};

/** Components reachable from more than one parent, or from themselves. */
const treeErrors = (app: SpecApp): string[] => {
  const errors: string[] = [];
  const parent = new Map<string, string>();
  const claim = (child: string, owner: string) => {
    const before = parent.get(child);
    if (before && before !== owner) {
      errors.push(
        `components.${child}: used by both ${before} and ${owner}; give each place its own component`
      );
    }
    parent.set(child, owner);
  };
  for (const item of app.pages) {
    for (const child of item.children) {
      claim(child, `pages.${item.id}`);
    }
  }
  for (const [componentId, item] of Object.entries(app.components)) {
    for (const child of childrenOf(item)) {
      claim(child, `components.${componentId}`);
    }
  }
  for (const start of Object.keys(app.components)) {
    const seen = new Set<string>();
    let at: string | undefined = start;
    while (at && parent.get(at)?.startsWith("components.")) {
      if (seen.has(at)) {
        errors.push(`components.${start}: is inside itself`);
        break;
      }
      seen.add(at);
      at = parent.get(at)?.slice("components.".length);
    }
  }
  return errors;
};

const refContext = (app: AppDefinition): RefContext => {
  const actions = app.actions ?? {};
  const ctx: RefContext = {
    actions: new Set(Object.keys(actions)),
    askActions: new Set(
      Object.entries(actions)
        .filter(([, action]) => action.kind === "ask_agent")
        .map(([name]) => name)
    ),
    collections: new Map(
      Object.entries(app.collections ?? {}).map(([name, item]) => [
        name,
        new Set(item.fields.map((each) => each.key)),
      ])
    ),
    components: new Set(app.kind === "spec" ? Object.keys(app.components) : []),
    databases: new Set(Object.keys(app.databases ?? {})),
    errors: [],
    pages: new Set(app.kind === "spec" ? app.pages.map((item) => item.id) : []),
    sourceFields: new Map(),
    state: new Set(app.kind === "spec" ? Object.keys(app.state ?? {}) : []),
  };
  for (const [sourceId, item] of Object.entries(app.sources ?? {})) {
    ctx.sourceFields.set(sourceId, null);
    ctx.sourceFields.set(sourceId, fieldsOfSource(ctx, sourceId, item));
  }
  return ctx;
};

const sizeErrors = (app: AppDefinition): string[] => {
  const errors: string[] = [];
  const limits: [string, number, number][] = [
    ["collections", Object.keys(app.collections ?? {}).length, COLLECTIONS_MAX],
    ["sources", Object.keys(app.sources ?? {}).length, SOURCES_MAX],
    ["actions", Object.keys(app.actions ?? {}).length, ACTIONS_MAX],
    ["databases", Object.keys(app.databases ?? {}).length, DATABASES_MAX],
  ];
  if (app.kind === "spec") {
    limits.push(
      ["components", Object.keys(app.components).length, COMPONENTS_MAX],
      ["state", Object.keys(app.state ?? {}).length, STATE_MAX]
    );
  }
  for (const [name, count, max] of limits) {
    if (count > max) {
      errors.push(`${name}: at most ${max} (has ${count})`);
    }
  }
  return errors;
};

const duplicateKeys = (app: AppDefinition): string[] =>
  Object.entries(app.collections ?? {}).flatMap(([name, item]) => {
    const keys = item.fields.map((each) => each.key);
    const twice = keys.filter((key, index) => keys.indexOf(key) !== index);
    const choiceless = item.fields
      .filter((each) => each.type === "choice" && !each.options?.length)
      .map(
        (each) =>
          `collections.${name}: "${each.key}" is a choice: give its options`
      );
    return [
      ...twice.map(
        (key) => `collections.${name}: field "${key}" is there twice`
      ),
      ...choiceless,
    ];
  });

const crossErrors = (app: AppDefinition): string[] => {
  const ctx = refContext(app);
  for (const [name, action] of Object.entries(app.actions ?? {})) {
    checkAction(ctx, `actions.${name}`, action, true);
  }
  if (app.kind === "spec") {
    for (const item of app.pages) {
      for (const child of item.children) {
        want(ctx, `pages.${item.id}.children`, "component", child);
      }
    }
    for (const [componentId, item] of Object.entries(app.components)) {
      checkComponent(ctx, componentId, item);
    }
    ctx.errors.push(...treeErrors(app));
    const pageIds = app.pages.map((item) => item.id);
    const twice = pageIds.filter(
      (name, index) => pageIds.indexOf(name) !== index
    );
    ctx.errors.push(...twice.map((name) => `pages: "${name}" is there twice`));
  } else {
    ctx.errors.push(...fileErrors(app));
  }
  return [...sizeErrors(app), ...duplicateKeys(app), ...ctx.errors];
};

/** A definition from anywhere (a tool call, storage), fully checked. */
export const checkApp = (raw: unknown): AppCheck => {
  const parsed = appDefinitionSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: zodMessage(parsed.error) };
  }
  const errors = crossErrors(parsed.data);
  if (errors.length > 0) {
    return {
      ok: false,
      error: errors.slice(0, ISSUES_SHOWN).join("; "),
    };
  }
  return {
    ok: true,
    app: { ...parsed.data, schema: APP_SCHEMA_VERSION },
  };
};

/** A stored definition (JSON) read back; a bad one says why. */
export const parseAppJson = (json: string): AppCheck => {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: "The app's definition isn't valid JSON." };
  }
  return checkApp(raw);
};

// ---- Patches (RFC 6902: add / replace / remove) ---------------------------------------------

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const unescapePointer = (part: string): string =>
  part.replaceAll("~1", "/").replaceAll("~0", "~");

const pointerParts = (path: string): string[] => {
  if (path === "") {
    return [];
  }
  if (!path.startsWith("/")) {
    throw new Error(`"${path}" isn't a JSON pointer (start it with /).`);
  }
  return path.slice(1).split("/").map(unescapePointer);
};

const isContainer = (raw: unknown): raw is Json[] | Record<string, Json> =>
  typeof raw === "object" && raw !== null;

const childOf = (
  holder: Json[] | Record<string, Json>,
  key: string
): Json | undefined =>
  Array.isArray(holder) ? holder[Number(key)] : holder[key];

const holderAt = (doc: Json, parts: readonly string[], path: string) => {
  let holder: Json = doc;
  for (const part of parts) {
    const next: Json | undefined = isContainer(holder)
      ? childOf(holder, part)
      : undefined;
    if (next === undefined || !isContainer(next)) {
      throw new Error(`${path}: nothing at /${parts.join("/")}.`);
    }
    holder = next;
  }
  if (!isContainer(holder)) {
    throw new Error(`${path}: its parent isn't an object or a list.`);
  }
  return holder;
};

const applyToList = (holder: Json[], last: string, op: PatchOp): void => {
  const index = last === "-" ? holder.length : Number(last);
  const limit = op.op === "add" ? holder.length : holder.length - 1;
  if (!Number.isInteger(index) || index < 0 || index > limit) {
    throw new Error(`${op.path}: no index ${last}.`);
  }
  if (op.op === "add") {
    holder.splice(index, 0, op.value as Json);
  } else if (op.op === "replace") {
    holder[index] = op.value as Json;
  } else {
    holder.splice(index, 1);
  }
};

const applyToObject = (
  holder: Record<string, Json>,
  last: string,
  op: PatchOp
): void => {
  if (op.op !== "add" && !(last in holder)) {
    throw new Error(`${op.path}: nothing there to ${op.op}.`);
  }
  if (op.op === "remove") {
    delete holder[last];
  } else {
    holder[last] = op.value as Json;
  }
};

const applyOp = (doc: Json, op: PatchOp): Json => {
  const parts = pointerParts(op.path);
  const last = parts.pop();
  if (last === undefined) {
    if (op.op === "remove") {
      throw new Error("Can't remove the whole app.");
    }
    return op.value as Json;
  }
  const holder = holderAt(doc, parts, op.path);
  if (Array.isArray(holder)) {
    applyToList(holder, last, op);
  } else {
    applyToObject(holder, last, op);
  }
  return doc;
};

/** A definition with patch operations applied (not yet checked). */
export const applyPatch = (
  app: AppDefinition,
  ops: readonly PatchOp[]
): unknown => {
  if (ops.length > PATCH_OPS_MAX) {
    throw new Error(`At most ${PATCH_OPS_MAX} operations at once.`);
  }
  let doc = structuredClone(app) as unknown as Json;
  for (const op of ops) {
    if (op.op !== "remove" && op.value === undefined) {
      throw new Error(`${op.path}: ${op.op} needs a value.`);
    }
    doc = applyOp(doc, op);
  }
  return doc;
};

// ---- Forms become apps ---------------------------------------------------------------------

/** The collection a form's entries are in (and a records call's default). */
export const DEFAULT_COLLECTION = "entries";

/**
 * A form (the first kind of app) as an app definition: its fields as the
 * `entries` collection, a page with the form and its entries below, with
 * totals. Existing entries (artifactRows without a collection) are in
 * `entries`, so nothing else moves.
 */
export const formToApp = (input: {
  fields: readonly ArtifactField[];
  note?: string;
  submitLabel?: string;
  title: string;
}): SpecApp => {
  const name = input.title.trim().slice(0, APP_NAME_MAX) || "App";
  const description = (
    input.note?.trim() || `Add ${name.toLowerCase()} one entry at a time.`
  ).slice(0, APP_DESCRIPTION_MAX);
  return {
    kind: "spec",
    schema: APP_SCHEMA_VERSION,
    name,
    description,
    icon: "note",
    accent: "brand",
    collections: {
      [DEFAULT_COLLECTION]: { label: name, fields: [...input.fields] },
    },
    sources: {
      [DEFAULT_COLLECTION]: {
        kind: "records",
        collection: DEFAULT_COLLECTION,
        sort: { field: "_created", dir: "desc" },
      },
    },
    pages: [{ id: "home", title: name, children: ["new_entry", "entries"] }],
    components: {
      new_entry: {
        type: "form",
        collection: DEFAULT_COLLECTION,
        ...(input.note ? { description: input.note.slice(0, TEXT_MAX) } : {}),
        ...(input.submitLabel
          ? { submit_label: input.submitLabel.slice(0, LABEL_MAX) }
          : {}),
      },
      entries: {
        type: "table",
        source: DEFAULT_COLLECTION,
        title: "Entries",
        totals: true,
        empty_text: "Nothing added yet. Your first entry shows up here.",
        columns: [
          ...input.fields.map((each) => ({ field: each.key })),
          {
            field: "_created",
            label: "Added",
            format: "relative_date" as const,
          },
        ],
      },
    },
  };
};

/** The fields of one of the app's collections (forms: `entries`). */
export const collectionOf = (
  app: AppDefinition,
  name: string | undefined
): { fields: ArtifactField[]; label: string; name: string } | null => {
  const collections = app.collections ?? {};
  const wanted =
    name ??
    (DEFAULT_COLLECTION in collections
      ? DEFAULT_COLLECTION
      : Object.keys(collections)[0]);
  const found = wanted ? collections[wanted] : undefined;
  return found && wanted
    ? { name: wanted, label: found.label, fields: found.fields }
    : null;
};
