import type {
  AppInputs,
  EvalContext,
  Row,
} from "@handoff/backend/convex/appData";
import { formatValue, resolveValue } from "@handoff/backend/convex/appData";
import type {
  AppActionRef,
  AppGroup,
  Measure,
  Scalar,
  SpecApp,
  Value,
  ValueFormat,
} from "@handoff/backend/convex/appModel";
import type { CellValue } from "@handoff/backend/convex/artifactModel";
import type { ReactNode } from "react";
import { createContext, useContext } from "react";
import type { WordOf } from "#/lib/app-words.ts";
import type { IntegrationSourceState } from "#/lib/apps.ts";
import { isBlocked } from "#/lib/apps.ts";

// What every component of a spec app reads while it draws (app-view.tsx
// SpecAppView provides it): the definition, the sources' rows as they are
// now, the state, and `run` for actions. Data views never call Convex
// themselves: the handlers come from the page (or a test).

/** What an app can do outside itself; app-view.tsx wires them to Convex. */
export interface AppHandlers {
  addRecord: (
    collection: string,
    values: Record<string, CellValue>
  ) => Promise<void>;
  /** Runs a named ask_agent action; answers what to tell the person. */
  ask: (
    actionId: string,
    input: { recordIds: string[]; text?: string }
  ) => Promise<string>;
  deleteRecords: (recordIds: string[]) => Promise<void>;
  openUrl: (url: string) => Promise<void>;
  /** Reads a source again (the computer or a live integration now; a synced one: ask to sync). */
  refresh: (sourceId: string) => Promise<void>;
  updateRecord: (
    recordId: string,
    values: Record<string, CellValue>
  ) => Promise<void>;
}

export interface RunContext {
  /** The row an action was started from (a table row, a list item). */
  row?: Row;
  /** The rows picked in a table (its bulk actions). */
  rows?: Row[];
  /** Text typed into a chat input. */
  text?: string;
}

export interface AppRuntime {
  /** The app as drawn now: its texts in the current language. */
  app: SpecApp;
  /** A note shown where computer data would be (not in the desktop app...). */
  computerMessage: string | null;
  handlers: AppHandlers;
  inputs: AppInputs;
  /** Live integration sources as read now, by source id. */
  integrations: Record<string, IntegrationSourceState>;
  /** The current language (null: the app has one). */
  language: string | null;
  /** A choice option's label in the current language (its value stays). */
  optionLabel: (option: string) => string;
  /** The component under an id (containers draw their children with it). */
  render: (id: string) => ReactNode;
  run: (ref: AppActionRef, context?: RunContext) => Promise<void>;
  setState: (key: string, value: Scalar) => void;
  sources: Record<string, Row[]>;
  state: Record<string, Scalar>;
  today: string;
  /** Handoff's own words in the current language. */
  word: WordOf;
}

const RuntimeContext = createContext<AppRuntime | null>(null);

export const RuntimeProvider = RuntimeContext.Provider;

export const useRuntime = (): AppRuntime => {
  const runtime = useContext(RuntimeContext);
  if (!runtime) {
    throw new Error("An app component was drawn outside its app.");
  }
  return runtime;
};

export const evalContext = (runtime: AppRuntime, row?: Row): EvalContext => ({
  sources: runtime.sources,
  state: runtime.state,
  today: runtime.today,
  ...(row ? { row } : {}),
});

/** A value as it is now (state, a total, today, the row). */
export const useValue = (raw: Value | undefined, row?: Row): Scalar => {
  const runtime = useRuntime();
  return resolveValue(raw, evalContext(runtime, row));
};

type GroupAggregate = AppGroup["values"][string]["agg"];

interface SourceField {
  currency?: string;
  /** A group's value: how it is worked out from the rows. */
  groupAgg?: GroupAggregate;
  label?: string;
  measure?: Measure;
  options?: string[];
  type?: string;
}

/** A grouped source's value column, described from the field it totals. */
const groupValueOf = (
  app: SpecApp,
  sourceId: string,
  key: string
): SourceField | null => {
  const source = app.sources?.[sourceId];
  const group = source && "group" in source ? source.group : undefined;
  const item = group?.values[key];
  if (!item) {
    return null;
  }
  if (item.agg === "count") {
    return { type: "number", groupAgg: "count" };
  }
  const from = item.field ? fieldOf(app, sourceId, item.field, false) : null;
  return {
    type: from?.type ?? "number",
    groupAgg: item.agg,
    ...(from?.currency ? { currency: from.currency } : {}),
    ...(from?.measure && item.agg === "sum" ? { measure: from.measure } : {}),
  };
};

/** A source's field as its collection (or integration) describes it. */
export const fieldOf = (
  app: SpecApp,
  sourceId: string,
  key: string,
  grouped = true
): SourceField | null => {
  const source = app.sources?.[sourceId];
  const value = grouped ? groupValueOf(app, sourceId, key) : null;
  if (value) {
    return value;
  }
  if (
    (source?.kind === "integration" || source?.kind === "database") &&
    source.fields
  ) {
    return source.fields.find((each) => each.key === key) ?? null;
  }
  if (!(source && "collection" in source && source.collection)) {
    return null;
  }
  const own = app.collections?.[source.collection]?.fields.find(
    (each) => each.key === key
  );
  if (own) {
    return own;
  }
  // A looked-up field is described where it comes from (its label, format).
  const join =
    source.kind === "records"
      ? source.join?.find((each) => key in each.fields)
      : undefined;
  const from = join?.fields[key];
  return join && from && join.source !== sourceId
    ? fieldOf(app, join.source, from)
    : null;
};

const FIELD_FORMATS: Record<string, ValueFormat> = {
  money: "money",
  number: "number",
  date: "date",
  yesno: "yesno",
};

/** How a source's field shows: as written, else from its collection field. */
export const fieldFormat = (
  app: SpecApp,
  sourceId: string,
  key: string,
  format: ValueFormat | undefined
): { currency?: string; format?: ValueFormat } => {
  if (key === "_created" || key === "_updated") {
    return { format: format ?? "relative_date" };
  }
  const found = fieldOf(app, sourceId, key);
  const shape = format ?? (found?.type ? FIELD_FORMATS[found.type] : undefined);
  return {
    ...(shape ? { format: shape } : {}),
    ...(found?.currency ? { currency: found.currency } : {}),
  };
};

const isRecord = (raw: unknown): raw is Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw);

/** Every source id a component or expression names (`source` keys), deep. */
export const sourcesIn = (node: unknown, found = new Set<string>()) => {
  if (Array.isArray(node)) {
    for (const item of node) {
      sourcesIn(item, found);
    }
    return found;
  }
  if (!isRecord(node)) {
    return found;
  }
  for (const [key, raw] of Object.entries(node)) {
    if (key === "source" && typeof raw === "string") {
      found.add(raw);
    } else {
      sourcesIn(raw, found);
    }
  }
  return found;
};

/** A live integration source this component reads that can't be read now. */
export const blockedSourceOf = (runtime: AppRuntime, node: unknown) => {
  for (const sourceId of sourcesIn(node)) {
    const state = runtime.integrations[sourceId];
    if (isBlocked(state)) {
      return state;
    }
  }
  return null;
};

/**
 * How a computed value shows: its own format and currency first, else the
 * field it reads (`{ "expr": "sum", "source": "payments", "field":
 * "amount" }` takes the amount field's money format and currency).
 */
export const valueFormat = (
  app: SpecApp,
  raw: unknown,
  own: { currency?: string; format?: ValueFormat }
): { currency?: string; format?: ValueFormat } => {
  const read =
    isRecord(raw) &&
    typeof raw.source === "string" &&
    typeof raw.field === "string"
      ? fieldFormat(app, raw.source, raw.field, undefined)
      : {};
  const format = own.format ?? read.format;
  const currency = own.currency ?? read.currency;
  return {
    ...(format ? { format } : {}),
    ...(currency ? { currency } : {}),
  };
};

const COMPUTER_LABELS: Record<string, string> = {
  battery_percent: "Battery",
  cpu_percent: "CPU",
  memory_percent: "Memory",
  storage_percent: "Storage",
  used_gb: "Used",
  free_gb: "Free",
  total_gb: "Total",
  percent: "In use",
  time: "Time",
  core: "Core",
  name: "Disk",
};

/** A field's label for a column header or a legend, from its collection. */
export const fieldLabel = (
  app: SpecApp,
  sourceId: string,
  key: string,
  word?: WordOf
): string => {
  if (key === "_created") {
    return word ? word("addedColumn") : "Added";
  }
  if (key === "_updated") {
    return word ? word("changedColumn") : "Changed";
  }
  const found = fieldOf(app, sourceId, key)?.label;
  if (found) {
    return found;
  }
  if (app.sources?.[sourceId]?.kind === "computer" && COMPUTER_LABELS[key]) {
    return COMPUTER_LABELS[key];
  }
  const words = key.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const showValue = (
  runtime: AppRuntime,
  raw: Scalar | undefined,
  options: { currency?: string; format?: ValueFormat; unit?: string }
): string =>
  formatValue(raw ?? null, options.format, {
    today: runtime.today,
    ...(runtime.language ? { locale: runtime.language } : {}),
    ...(options.currency ? { currency: options.currency } : {}),
    ...(options.unit ? { unit: options.unit } : {}),
  });

/** Selected record ids live in state as one comma-separated string. */
export const selectedIds = (raw: Scalar | undefined): string[] =>
  typeof raw === "string" && raw ? raw.split(",") : [];
