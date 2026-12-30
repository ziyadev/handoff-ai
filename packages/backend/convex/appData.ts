import type {
  AppDefinition,
  AppGroup,
  AppJoin,
  AppSource,
  ColumnAggregate,
  ComputerView,
  Condition,
  ConditionOp,
  DatabaseSource,
  Expression,
  GroupBucket,
  IntegrationField,
  IntegrationSource,
  Measure,
  Scalar,
  Value,
  ValueFormat,
} from "./appModel";
import {
  DATABASE_REFRESH_DEFAULT,
  GROUP_OTHER,
  HISTORY_MAX,
  INTEGRATION_REFRESH_DEFAULT,
  SOURCE_ROWS_MAX,
} from "./appModel";

// An app's data, worked out the same way wherever it is read: the web app's
// renderer (each draw), a custom app's bridge, and agents reading a source.
// Rows come in (records, the computer's metrics, fixed rows), sources filter,
// derive and sort them, and expressions read state, totals and today. Pure:
// no Convex, no React.

export type Row = Record<string, Scalar>;

/** A stored record as a source row: its values plus _id, _created, _updated. */
export interface StoredRecord {
  _id: string;
  createdAt: number;
  updatedAt: number;
  values: Record<string, Scalar>;
}

export const recordRow = (record: StoredRecord): Row => ({
  ...record.values,
  _id: record._id,
  _created: record.createdAt,
  _updated: record.updatedAt,
});

// ---- The computer -------------------------------------------------------------------------

/** One reading of this computer (the desktop host's /computer/metrics). */
export interface ComputerSnapshot {
  battery: { charging: boolean; percent: number } | null;
  cores: { core: string; percent: number }[];
  cpuPercent: number;
  disks: { free_gb: number; name: string; total_gb: number; used_gb: number }[];
  memory: { total_gb: number; used_gb: number };
  time: number;
  uptimeHours: number;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

const percentOf = (part: number, whole: number): number =>
  whole > 0 ? round1((part / whole) * 100) : 0;

const storageTotals = (snapshot: ComputerSnapshot) => {
  const used = snapshot.disks.reduce((sum, disk) => sum + disk.used_gb, 0);
  const total = snapshot.disks.reduce((sum, disk) => sum + disk.total_gb, 0);
  return { used: round1(used), total: round1(total) };
};

const clock = (time: number): string => {
  const date = new Date(time);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const nowRow = (snapshot: ComputerSnapshot): Row => {
  const storage = storageTotals(snapshot);
  return {
    time: clock(snapshot.time),
    battery_percent: snapshot.battery?.percent ?? null,
    charging: snapshot.battery?.charging ?? null,
    cpu_percent: round1(snapshot.cpuPercent),
    memory_percent: percentOf(
      snapshot.memory.used_gb,
      snapshot.memory.total_gb
    ),
    memory_used_gb: round1(snapshot.memory.used_gb),
    memory_total_gb: round1(snapshot.memory.total_gb),
    storage_percent: percentOf(storage.used, storage.total),
    storage_used_gb: storage.used,
    storage_total_gb: storage.total,
    uptime_hours: round1(snapshot.uptimeHours),
  };
};

/** A computer source's rows from the readings so far (newest last). */
export const computerRows = (
  view: ComputerView,
  snapshots: readonly ComputerSnapshot[]
): Row[] => {
  const latest = snapshots.at(-1);
  if (!latest) {
    return [];
  }
  if (view === "now") {
    return [nowRow(latest)];
  }
  if (view === "disks") {
    return latest.disks.map((disk) => ({
      ...disk,
      percent: percentOf(disk.used_gb, disk.total_gb),
    }));
  }
  if (view === "cores") {
    return latest.cores.map((core) => ({
      core: core.core,
      percent: round1(core.percent),
    }));
  }
  return snapshots.slice(-HISTORY_MAX).map((snapshot) => {
    const row = nowRow(snapshot);
    return {
      time: row.time ?? null,
      battery_percent: row.battery_percent ?? null,
      cpu_percent: row.cpu_percent ?? null,
      memory_percent: row.memory_percent ?? null,
      storage_percent: row.storage_percent ?? null,
    };
  });
};

// ---- Dates ----------------------------------------------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const DAY_MS = 86_400_000;

/** A local date as YYYY-MM-DD. */
export const isoDay = (date: Date): string => {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

export const addDays = (day: string, days: number): string => {
  const base = new Date(`${day}T12:00:00Z`);
  return new Date(base.getTime() + days * DAY_MS).toISOString().slice(0, 10);
};

/** Days from `today` to `day` (negative: in the past). */
export const daysBetween = (today: string, day: string): number =>
  Math.round(
    (Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY_MS
  );

// ---- Expressions and conditions ------------------------------------------------------------

export interface EvalContext {
  /** The row being drawn or clicked (lists, tables, row actions). */
  row?: Row;
  sources: Record<string, Row[]>;
  state: Record<string, Scalar>;
  /** Today as YYYY-MM-DD (passed in: the same day for one draw). */
  today: string;
}

const isExpression = (raw: unknown): raw is Expression =>
  typeof raw === "object" && raw !== null && "expr" in raw;

const numbers = (rows: readonly Row[], field: string): number[] =>
  rows.flatMap((row) => {
    const item = row[field];
    return typeof item === "number" && Number.isFinite(item) ? [item] : [];
  });

const roundTotal = (total: number): number => Math.round(total * 100) / 100;

const AGGREGATES: Record<
  "sum" | "avg" | "min" | "max",
  (items: number[]) => number | null
> = {
  sum: (items) => roundTotal(items.reduce((total, item) => total + item, 0)),
  avg: (items) =>
    items.length > 0
      ? roundTotal(
          items.reduce((total, item) => total + item, 0) / items.length
        )
      : null,
  min: (items) => (items.length > 0 ? Math.min(...items) : null),
  max: (items) => (items.length > 0 ? Math.max(...items) : null),
};

const evalExpression = (expr: Expression, ctx: EvalContext): Scalar => {
  switch (expr.expr) {
    case "state":
      return ctx.state[expr.key] ?? null;
    case "today":
      return addDays(ctx.today, expr.days ?? 0);
    case "row":
      return ctx.row?.[expr.field] ?? null;
    case "count":
      return ctx.sources[expr.source]?.length ?? 0;
    case "first":
      return ctx.sources[expr.source]?.[0]?.[expr.field] ?? null;
    case "last":
      return ctx.sources[expr.source]?.at(-1)?.[expr.field] ?? null;
    default:
      return AGGREGATES[expr.expr](
        numbers(ctx.sources[expr.source] ?? [], expr.field)
      );
  }
};

// ---- Column totals ------------------------------------------------------------------------

/** What a column's values mean, as its field (or a group's value) says. */
export interface ColumnMeaning {
  /** A group's value: how it was worked out from the rows. */
  groupAgg?: AppGroup["values"][string]["agg"];
  measure?: Measure;
  type?: string;
}

const MEASURE_AGGREGATES: Record<Measure, ColumnAggregate> = {
  amount: "sum",
  rate: "none",
  score: "avg",
  id: "none",
};

const ADDITIVE_FORMATS = new Set<ValueFormat>(["money", "number", "integer"]);
const ADDITIVE_TYPES = new Set(["money", "number"]);

/**
 * How a totals row totals a column: as the column says, else from what its
 * values mean. Amounts and money add up; a rate (a unit price), a percent,
 * a score and an id don't (a score is averaged); a group's count or sum adds
 * up, its average, min or max doesn't.
 */
export const columnAggregate = (
  column: { aggregate?: ColumnAggregate; format?: ValueFormat },
  meaning: ColumnMeaning | null
): ColumnAggregate => {
  if (column.aggregate) {
    return column.aggregate;
  }
  if (meaning?.measure) {
    return MEASURE_AGGREGATES[meaning.measure];
  }
  if (column.format === "percent") {
    return "none";
  }
  if (meaning?.groupAgg) {
    return meaning.groupAgg === "count" || meaning.groupAgg === "sum"
      ? "sum"
      : "none";
  }
  if (meaning?.type) {
    return ADDITIVE_TYPES.has(meaning.type) &&
      (column.format === undefined || ADDITIVE_FORMATS.has(column.format))
      ? "sum"
      : "none";
  }
  return column.format && ADDITIVE_FORMATS.has(column.format) ? "sum" : "none";
};

const isFilled = (item: Scalar | undefined): boolean =>
  item !== null && item !== undefined && item !== "" && item !== false;

/** A column's total over the rows by its aggregate (null: nothing to show). */
export const totalOf = (
  rows: readonly Row[],
  field: string,
  aggregate: ColumnAggregate
): number | null => {
  if (aggregate === "none") {
    return null;
  }
  if (aggregate === "count") {
    return rows.filter((row) => isFilled(row[field])).length;
  }
  const items = numbers(rows, field);
  return items.length > 0 ? AGGREGATES[aggregate](items) : null;
};

/** A value as it is now. */
export const resolveValue = (
  raw: Value | undefined,
  ctx: EvalContext
): Scalar => {
  if (raw === undefined) {
    return null;
  }
  return isExpression(raw) ? evalExpression(raw, ctx) : raw;
};

const isBlank = (item: Scalar | undefined): boolean =>
  item === null || item === undefined || item === "";

/** A record time (ms) compared with a date compares its day. */
const comparable = (left: Scalar, right: Scalar): [Scalar, Scalar] => {
  if (
    typeof left === "number" &&
    typeof right === "string" &&
    DATE.test(right)
  ) {
    return [isoDay(new Date(left)), right];
  }
  return [left, right];
};

const order = (left: Scalar, right: Scalar): number => {
  const [a, b] = comparable(left, right);
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  return String(a ?? "").localeCompare(String(b ?? ""));
};

const COMPARE: Record<
  Exclude<ConditionOp, "empty" | "not_empty" | "in" | "contains">,
  (diff: number) => boolean
> = {
  eq: (diff) => diff === 0,
  neq: (diff) => diff !== 0,
  lt: (diff) => diff < 0,
  lte: (diff) => diff <= 0,
  gt: (diff) => diff > 0,
  gte: (diff) => diff >= 0,
};

/** Whether `left op right` holds. */
export const holds = (
  left: Scalar,
  op: ConditionOp,
  right: Scalar | Scalar[]
): boolean => {
  if (op === "empty") {
    return isBlank(left);
  }
  if (op === "not_empty") {
    return !isBlank(left);
  }
  if (op === "in") {
    const pool = Array.isArray(right) ? right : [right];
    return pool.some((item) => order(left, item) === 0);
  }
  const single = Array.isArray(right) ? (right[0] ?? null) : right;
  if (op === "contains") {
    return String(left ?? "")
      .toLowerCase()
      .includes(String(single ?? "").toLowerCase());
  }
  if (isBlank(left) && op !== "neq") {
    return op === "eq" && isBlank(single);
  }
  return COMPARE[op](order(left, single));
};

const NEEDS_VALUE = new Set<ConditionOp>(["empty", "not_empty"]);

/** Whether a row passes every condition (an empty state value skips one). */
export const matches = (
  row: Row,
  conditions: readonly Condition[] | undefined,
  ctx: EvalContext
): boolean =>
  (conditions ?? []).every((item) => {
    if (NEEDS_VALUE.has(item.op)) {
      return holds(row[item.field] ?? null, item.op, null);
    }
    const right = Array.isArray(item.value)
      ? item.value
      : resolveValue(item.value, { ...ctx, row });
    const fromState = isExpression(item.value) && item.value.expr === "state";
    if (fromState && !Array.isArray(right) && isBlank(right)) {
      return true;
    }
    return holds(row[item.field] ?? null, item.op, right);
  });

// ---- Sources ------------------------------------------------------------------------------

/** The rows behind an app's sources, before filtering. */
export interface AppInputs {
  /** Each collection's records, newest first. */
  collections: Record<string, readonly StoredRecord[]>;
  /** The computer's readings this session, newest last. */
  computer: readonly ComputerSnapshot[];
  /** Each live source's rows as last read (integrations, databases), by source id. */
  integrations?: Record<string, readonly Row[]>;
}

const derivedRows = (
  rows: Row[],
  source: AppSource,
  ctx: EvalContext
): Row[] => {
  if (source.kind !== "records" || !source.derive) {
    return rows;
  }
  const rules = Object.entries(source.derive);
  return rows.map((row) => {
    const out: Row = { ...row };
    for (const [key, rule] of rules) {
      const hit = rule.cases.find((each) => matches(out, each.when, ctx));
      out[key] = hit ? hit.value : (rule.else ?? null);
    }
    return out;
  });
};

const sortedRows = (rows: Row[], source: AppSource): Row[] => {
  if (!("sort" in source && source.sort)) {
    return rows;
  }
  const { field, dir } = source.sort;
  const sign = dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const left = a[field] ?? null;
    const right = b[field] ?? null;
    if (isBlank(left) !== isBlank(right)) {
      return isBlank(left) ? 1 : -1;
    }
    return sign * order(left, right);
  });
};

const baseRows = (
  source: AppSource,
  inputs: AppInputs,
  sourceId: string
): Row[] => {
  if (source.kind === "static") {
    return source.rows.map((row) => ({ ...row }));
  }
  if (source.kind === "computer") {
    return computerRows(source.view, inputs.computer);
  }
  const live =
    (source.kind === "integration" && source.operation !== undefined) ||
    source.kind === "database";
  if (live) {
    return (inputs.integrations?.[sourceId] ?? []).map((row) => ({ ...row }));
  }
  return source.collection
    ? (inputs.collections[source.collection] ?? []).map(recordRow)
    : [];
};

// ---- Groups -------------------------------------------------------------------------------

const MONDAY_OFFSET = 6;

/** The day a value falls on (a record time in ms, or a date or time text). */
const dayOf = (item: Scalar): string | null => {
  if (typeof item === "number" && Number.isFinite(item)) {
    return isoDay(new Date(item));
  }
  if (typeof item === "string" && DATE.test(item.slice(0, 10))) {
    return item.slice(0, 10);
  }
  return null;
};

/** The group a row's value goes in. */
const groupKey = (item: Scalar, bucket: AppGroup["bucket"]): Scalar => {
  if (!bucket) {
    return item ?? null;
  }
  const day = dayOf(item);
  if (day === null) {
    return null;
  }
  if (bucket === "month") {
    return day.slice(0, 7);
  }
  if (bucket === "year") {
    return day.slice(0, 4);
  }
  if (bucket === "quarter") {
    return `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
  }
  if (bucket === "week") {
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    return addDays(day, -((weekday + MONDAY_OFFSET) % 7));
  }
  return day;
};

const groupTotals = (group: AppGroup, rows: readonly Row[]): Row => {
  const out: Row = {};
  for (const [key, item] of Object.entries(group.values)) {
    out[key] =
      item.agg === "count"
        ? rows.length
        : AGGREGATES[item.agg](numbers(rows, item.field ?? ""));
  }
  return out;
};

const firstTotal = (group: AppGroup, row: Row): number => {
  const [first] = Object.keys(group.values);
  const item = first === undefined ? null : row[first];
  return typeof item === "number" ? item : 0;
};

/**
 * One row per group: the group's value and its totals. Dates (or a
 * bucket) come in order, other groups biggest first; past `top`, the rest
 * are added up as one "Other" row.
 */
export const groupRows = (rows: readonly Row[], group: AppGroup): Row[] => {
  const groups = new Map<string, { key: Scalar; rows: Row[] }>();
  for (const row of rows) {
    const key = groupKey(row[group.by] ?? null, group.bucket);
    const name = JSON.stringify(key);
    const found = groups.get(name);
    if (found) {
      found.rows.push(row);
    } else {
      groups.set(name, { key, rows: [row] });
    }
  }
  const all = [...groups.values()];
  const dated =
    group.bucket !== undefined ||
    all.every((each) => typeof each.key === "string" && DATE.test(each.key));
  const totalled = all.map((each) => ({
    rows: each.rows,
    row: { [group.by]: each.key, ...groupTotals(group, each.rows) },
  }));
  totalled.sort((a, b) =>
    dated
      ? order(a.row[group.by] ?? null, b.row[group.by] ?? null)
      : firstTotal(group, b.row) - firstTotal(group, a.row)
  );
  if (group.top === undefined || totalled.length <= group.top) {
    return totalled.map((each) => each.row);
  }
  const kept = totalled.slice(0, group.top);
  const rest = totalled.slice(group.top).flatMap((each) => each.rows);
  return [
    ...kept.map((each) => each.row),
    { [group.by]: GROUP_OTHER, ...groupTotals(group, rest) },
  ];
};

// ---- Lookups ------------------------------------------------------------------------------

const keyText = (item: Scalar | undefined): string =>
  item === null || item === undefined ? "" : String(item).trim().toLowerCase();

/**
 * Each row with fields of its match in an earlier source (a relation): an
 * order's customer city, a product's sales total from a grouped source.
 */
export const joinRows = (
  rows: Row[],
  joins: readonly AppJoin[] | undefined,
  sources: Record<string, Row[]>
): Row[] => {
  if (!joins || joins.length === 0) {
    return rows;
  }
  const lookups = joins.map((join) => {
    const byKey = new Map<string, Row>();
    for (const other of sources[join.source] ?? []) {
      const key = keyText(other[join.key ?? "_id"]);
      if (key && !byKey.has(key)) {
        byKey.set(key, other);
      }
    }
    return { join, byKey };
  });
  return rows.map((row) => {
    const out: Row = { ...row };
    for (const { join, byKey } of lookups) {
      const match = byKey.get(keyText(row[join.on]));
      for (const [name, field] of Object.entries(join.fields)) {
        out[name] = match?.[field] ?? null;
      }
    }
    return out;
  });
};

/** One source's rows: read, derived, filtered, grouped, sorted, limited. */
export const sourceRows = (
  source: AppSource,
  inputs: AppInputs,
  ctx: EvalContext,
  sourceId = ""
): Row[] => {
  const joined =
    source.kind === "records"
      ? joinRows(baseRows(source, inputs, sourceId), source.join, ctx.sources)
      : baseRows(source, inputs, sourceId);
  const derived = derivedRows(joined, source, ctx);
  const where = "where" in source ? source.where : undefined;
  const filtered = derived.filter((row) => matches(row, where, ctx));
  const kept =
    "group" in source && source.group
      ? groupRows(filtered, source.group)
      : filtered;
  const limit =
    source.kind === "records" ||
    source.kind === "integration" ||
    source.kind === "database"
      ? source.limit
      : undefined;
  return sortedRows(kept, source).slice(0, limit ?? SOURCE_ROWS_MAX);
};

/** Every source of an app, in the order written (later ones may total earlier ones). */
export const evaluateSources = (
  app: AppDefinition,
  inputs: AppInputs,
  state: Record<string, Scalar>,
  today: string
): Record<string, Row[]> => {
  const sources: Record<string, Row[]> = {};
  for (const [name, source] of Object.entries(app.sources ?? {})) {
    sources[name] = sourceRows(source, inputs, { sources, state, today }, name);
  }
  return sources;
};

/** The collections an app reads records from (to load them). */
export const collectionsRead = (app: AppDefinition): string[] => [
  ...new Set([
    ...Object.keys(app.collections ?? {}),
    ...Object.values(app.sources ?? {}).flatMap((source) =>
      "collection" in source && source.collection ? [source.collection] : []
    ),
  ]),
];

/** The fastest refresh any computer source asks for (seconds), if any. */
export const computerRefreshSeconds = (app: AppDefinition): number | null => {
  const asks = Object.values(app.sources ?? {}).flatMap((source) =>
    source.kind === "computer" ? [source.refresh_seconds ?? 5] : []
  );
  return asks.length > 0 ? Math.min(...asks) : null;
};

// ---- Live integration sources ---------------------------------------------------------------

/** Characters one integration value keeps. */
export const INTEGRATION_TEXT_MAX = 500;
const PATH_PARTS_MAX = 12;
/** `rows: "."`: the result itself (an object is one row). */
const WHOLE_RESULT = ".";
const UNIX_SECONDS_BELOW = 100_000_000_000;
const NUMERIC = /^-?\d+(?:\.\d+)?$/u;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T/u;

const isObject = (raw: unknown): raw is Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw);

/** The value at a dotted path ("customer.email", "labels.0.name"). */
export const valueAt = (raw: unknown, path: string): unknown => {
  let at: unknown = raw;
  for (const part of path.split(".").slice(0, PATH_PARTS_MAX)) {
    if (Array.isArray(at) && NUMERIC.test(part)) {
      at = at[Number(part)];
    } else if (isObject(at)) {
      at = at[part];
    } else {
      return undefined;
    }
  }
  return at;
};

/** The first list in an object, one level down at most. */
const firstList = (raw: Record<string, unknown>): unknown[] | null => {
  const values = Object.values(raw);
  const top = values.find(Array.isArray);
  if (top) {
    return top;
  }
  for (const item of values) {
    if (isObject(item)) {
      const inner = Object.values(item).find(Array.isArray);
      if (inner) {
        return inner;
      }
    }
  }
  return null;
};

/** The items of a result: at `path`, else the result's list, else one row. */
export const integrationItems = (
  data: unknown,
  path: string | undefined
): { error: string } | { items: unknown[] } => {
  if (path === WHOLE_RESULT) {
    return { items: Array.isArray(data) ? data : [data] };
  }
  const at = path ? valueAt(data, path) : data;
  if (Array.isArray(at)) {
    return { items: at };
  }
  if (path) {
    return {
      error: `The result has no list at "${path}"${at === undefined ? "" : ` (it's ${typeof at})`}.`,
    };
  }
  if (isObject(at)) {
    return { items: firstList(at) ?? [at] };
  }
  return { error: "The result isn't data Handoff can read as rows." };
};

const clipValue = (text: string): string =>
  text.length > INTEGRATION_TEXT_MAX
    ? `${text.slice(0, INTEGRATION_TEXT_MAX - 1)}…`
    : text;

/** Any JSON value as one cell (lists joined, objects by name or as JSON). */
const asCell = (raw: unknown): Scalar => {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === "string") {
    return clipValue(raw);
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "boolean") {
    return raw;
  }
  if (Array.isArray(raw)) {
    return clipValue(
      raw
        .map((item) => asCell(item))
        .filter((item) => item !== null && item !== "")
        .join(", ")
    );
  }
  if (isObject(raw)) {
    const named = raw.name ?? raw.title ?? raw.label ?? raw.id;
    return typeof named === "string" || typeof named === "number"
      ? asCell(named)
      : clipValue(JSON.stringify(raw));
  }
  return null;
};

const asNumber = (raw: Scalar): Scalar => {
  if (typeof raw === "string" && NUMERIC.test(raw.trim())) {
    return Number(raw.trim());
  }
  return raw;
};

/** A time as ms (ISO text, unix seconds or ms), for date columns. */
const asTime = (raw: Scalar): Scalar => {
  if (typeof raw === "number") {
    return raw < UNIX_SECONDS_BELOW ? raw * 1000 : raw;
  }
  if (typeof raw === "string" && ISO_TIME.test(raw)) {
    const time = Date.parse(raw);
    return Number.isNaN(time) ? raw : time;
  }
  return raw;
};

const asYesNo = (raw: Scalar): Scalar => {
  if (raw === "true") {
    return true;
  }
  return raw === "false" ? false : raw;
};

const typedCell = (raw: unknown, field: IntegrationField): Scalar => {
  const cell = asCell(raw);
  if (field.type === "number" || field.type === "money") {
    const value = asNumber(cell);
    return typeof value === "number" && field.scale
      ? Math.round(value * field.scale * 1e6) / 1e6
      : value;
  }
  if (field.type === "date") {
    return asTime(cell);
  }
  return field.type === "yesno" ? asYesNo(cell) : cell;
};

/**
 * A live integration source's rows from a tool's result (JSON): its items,
 * each read into the declared columns. Pure; the backend runs it on what
 * the integration answered, tests on fixtures.
 */
export const integrationRows = (
  source: Pick<IntegrationSource, "fields" | "limit" | "rows">,
  data: unknown
): { error: string; ok: false } | { ok: true; rows: Row[]; total: number } => {
  const found = integrationItems(data, source.rows);
  if ("error" in found) {
    return { ok: false, error: found.error };
  }
  const fields = source.fields ?? [];
  const cap = Math.min(source.limit ?? SOURCE_ROWS_MAX, SOURCE_ROWS_MAX);
  const rows = found.items.slice(0, cap).map((item) => {
    const row: Row = {};
    for (const field of fields) {
      row[field.key] = typedCell(valueAt(item, field.path ?? field.key), field);
    }
    return row;
  });
  return { ok: true, rows, total: found.items.length };
};

/** A tool's answer as data: its structured content, else its text as JSON. */
export const integrationData = (answer: {
  structured?: unknown;
  text: string;
}): { data: unknown; ok: true } | { error: string; ok: false } => {
  if (answer.structured !== undefined && answer.structured !== null) {
    return { ok: true, data: answer.structured };
  }
  const text = answer.text.trim();
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return {
      ok: false,
      error: `It answered with text, not data: "${clipValue(text).slice(0, 120)}".`,
    };
  }
};

/** How often each live integration source reads again (seconds), by id. */
export const integrationRefreshSeconds = (
  app: AppDefinition
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(app.sources ?? {}).flatMap(([name, source]) =>
      source.kind === "integration" && source.operation !== undefined
        ? [[name, source.refresh_seconds ?? INTEGRATION_REFRESH_DEFAULT]]
        : []
    )
  );

// ---- Database sources ----------------------------------------------------------------------

/** How often each database source reads again (seconds), by id; `override`: the person's own choice. */
export const databaseRefreshSeconds = (
  app: AppDefinition,
  override?: number | null
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(app.sources ?? {}).flatMap(([name, source]) =>
      source.kind === "database"
        ? [
            [
              name,
              override ?? source.refresh_seconds ?? DATABASE_REFRESH_DEFAULT,
            ],
          ]
        : []
    )
  );

/** A database source's values for this read: fixed, from state or a day. */
export const databaseParams = (
  source: DatabaseSource,
  ctx: Pick<EvalContext, "state" | "today">
): Record<string, Scalar> => {
  const out: Record<string, Scalar> = {};
  for (const [name, raw] of Object.entries(source.params ?? {})) {
    out[name] = resolveValue(raw as Value, { ...ctx, sources: {} });
  }
  return out;
};

/**
 * A database read's rows in the source's declared columns, typed. A column
 * the query no longer answers means the other app's schema changed: an
 * error the app shows, not an empty chart.
 */
export const databaseRows = (
  source: Pick<DatabaseSource, "fields" | "limit">,
  result: { columns: string[]; rows: Record<string, unknown>[] }
): { error: string; ok: false } | { ok: true; rows: Row[]; total: number } => {
  const byLower = new Map(
    result.columns.map((column) => [column.toLowerCase(), column])
  );
  const columnOf = (field: IntegrationField): string | undefined => {
    const wanted = field.path ?? field.key;
    return result.columns.includes(wanted)
      ? wanted
      : byLower.get(wanted.toLowerCase());
  };
  if (result.columns.length > 0) {
    const missing = source.fields.filter((field) => !columnOf(field));
    if (missing.length > 0) {
      return {
        ok: false,
        error: `The query no longer gives ${missing.map((field) => `"${field.path ?? field.key}"`).join(", ")} (it gives ${result.columns.join(", ")}). The database's tables may have changed.`,
      };
    }
  }
  const cap = Math.min(source.limit ?? SOURCE_ROWS_MAX, SOURCE_ROWS_MAX);
  const rows = result.rows.slice(0, cap).map((item) => {
    const row: Row = {};
    for (const field of source.fields) {
      const column = columnOf(field) ?? field.key;
      row[field.key] = typedCell(item[column], field);
    }
    return row;
  });
  return { ok: true, rows, total: result.rows.length };
};

// ---- Showing values -----------------------------------------------------------------------

/** Amounts this big are shown without cents (8,016,000 rather than 8,016,000.00). */
const WHOLE_MONEY_FROM = 1000;

const moneyText = (
  amount: number,
  currency: string | undefined,
  compact = false
): string => {
  const whole =
    compact ||
    (Math.abs(amount) >= WHOLE_MONEY_FROM && Number.isInteger(amount));
  try {
    return new Intl.NumberFormat("en-US", {
      style: currency ? "currency" : "decimal",
      ...(compact
        ? { notation: "compact", maximumFractionDigits: 1 }
        : {
            minimumFractionDigits: whole ? 0 : 2,
            maximumFractionDigits: whole ? 0 : 2,
          }),
      ...(currency ? { currency } : {}),
    }).format(amount);
  } catch {
    return amount.toFixed(whole ? 0 : 2);
  }
};

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const dayText = (day: string): string => {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
};

const asDay = (raw: Scalar): string | null => {
  if (typeof raw === "number") {
    return isoDay(new Date(raw));
  }
  return typeof raw === "string" && DATE.test(raw) ? raw : null;
};

/** "Today", "in 3 days", "2 days ago". */
export const relativeDay = (day: string, today: string): string => {
  const diff = daysBetween(today, day);
  if (diff === 0) {
    return "Today";
  }
  if (diff === 1) {
    return "Tomorrow";
  }
  if (diff === -1) {
    return "Yesterday";
  }
  return diff > 0 ? `In ${diff} days` : `${-diff} days ago`;
};

// ---- Date buckets -------------------------------------------------------------------------

const MONTH_KEY = /^\d{4}-(?:0[1-9]|1[0-2])$/u;
const QUARTER_KEY = /^(?<year>\d{4})-Q(?<quarter>[1-4])$/u;
const YEAR_KEY = /^\d{4}$/u;

/**
 * The bucket a group key is in, from its shape (2026-12-07 a day, 2026-12 a
 * month, 2026-Q4 a quarter); a bare year only when the group says so.
 */
export const bucketOf = (
  key: Scalar | undefined,
  declared?: GroupBucket
): GroupBucket | undefined => {
  if (typeof key !== "string") {
    return;
  }
  if (declared) {
    return declared;
  }
  if (DATE.test(key)) {
    return "day";
  }
  if (MONTH_KEY.test(key)) {
    return "month";
  }
  return QUARTER_KEY.test(key) ? "quarter" : undefined;
};

/** "Q4 2026" in a few languages; others fall back to Q. */
const QUARTER_WORDS: Record<string, string> = {
  en: "Q{q} {year}",
  ar: "الربع {q} {year}",
  fr: "T{q} {year}",
  es: "T{q} {year}",
  de: "Q{q} {year}",
  it: "T{q} {year}",
  pt: "T{q} {year}",
  tr: "Ç{q} {year}",
};

const noonOf = (day: string): Date => new Date(`${day}T12:00:00Z`);

const dateText = (
  locale: string,
  day: string,
  options: Intl.DateTimeFormatOptions
): string =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(
    noonOf(day)
  );

const quarterText = (key: string, locale: string): string | null => {
  const found = QUARTER_KEY.exec(key)?.groups;
  if (!found) {
    return null;
  }
  const digits = new Intl.NumberFormat(locale, { useGrouping: false });
  const pattern =
    QUARTER_WORDS[locale.split("-")[0]?.toLowerCase() ?? ""] ?? "Q{q} {year}";
  return pattern
    .replace("{q}", digits.format(Number(found.quarter)))
    .replace("{year}", digits.format(Number(found.year)));
};

interface LabelOptions {
  long?: boolean;
  withYear?: boolean;
}

const dayLabel = (
  text: string,
  locale: string,
  options: LabelOptions,
  week: boolean
): string | null => {
  if (!DATE.test(text)) {
    return null;
  }
  const shape: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: options.long ? "long" : "short",
    ...(options.withYear || options.long ? { year: "numeric" } : {}),
  };
  if (week && options.long) {
    return new Intl.DateTimeFormat(locale, {
      ...shape,
      timeZone: "UTC",
    }).formatRange(noonOf(text), noonOf(addDays(text, 6)));
  }
  return dateText(locale, text, shape);
};

const BUCKET_LABELS: Record<
  GroupBucket,
  (text: string, locale: string, options: LabelOptions) => string | null
> = {
  day: (text, locale, options) => dayLabel(text, locale, options, false),
  week: (text, locale, options) => dayLabel(text, locale, options, true),
  month: (text, locale, options) =>
    MONTH_KEY.test(text)
      ? dateText(locale, `${text}-01`, {
          month: options.long ? "long" : "short",
          year: "numeric",
        })
      : null,
  quarter: (text, locale) => quarterText(text, locale),
  year: (text, locale) =>
    YEAR_KEY.test(text)
      ? dateText(locale, `${text}-07-01`, { year: "numeric" })
      : null,
};

/**
 * A date group's key as people read it in `locale`: a day or a week's
 * Monday "7 Dec" (with the year when `withYear`; a week's long label is its
 * range), a month "Dec 2026", a quarter "Q4 2026", a year "2026". Anything
 * else is left as it is.
 */
export const bucketLabel = (
  key: Scalar | undefined,
  bucket: GroupBucket | undefined,
  locale: string,
  options: LabelOptions = {}
): string => {
  const text = key === null || key === undefined ? "" : String(key);
  if (!bucket) {
    return text;
  }
  try {
    return BUCKET_LABELS[bucket](text, locale, options) ?? text;
  } catch {
    return text;
  }
};

export interface FormatOptions {
  /** Big numbers short: 8M, $1.2K (chart axes, tight stats). */
  compact?: boolean;
  currency?: string;
  /** Dates in this language (e.g. "ar"); default English. */
  locale?: string;
  today: string;
  unit?: string;
}

const isEnglishLocale = (locale: string | undefined): boolean =>
  !locale || locale.toLowerCase().startsWith("en");

/** A day (YYYY-MM-DD) as people read it in `locale`. */
const localDayText = (day: string, locale: string | undefined): string => {
  if (isEnglishLocale(locale)) {
    return dayText(day);
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${day}T12:00:00Z`));
  } catch {
    return dayText(day);
  }
};

/** "Today", "in 3 days"... in `locale`. */
const localRelativeDay = (
  day: string,
  today: string,
  locale: string | undefined
): string => {
  if (isEnglishLocale(locale)) {
    return relativeDay(day, today);
  }
  try {
    const text = new Intl.RelativeTimeFormat(locale, {
      numeric: "auto",
    }).format(daysBetween(today, day), "day");
    return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
  } catch {
    return relativeDay(day, today);
  }
};

const numberText = (
  raw: number,
  format: ValueFormat,
  options: FormatOptions
) => {
  if (format === "money") {
    return moneyText(raw, options.currency, options.compact);
  }
  if (format === "percent") {
    return `${round1(raw)}%`;
  }
  const digits = format === "integer" ? 0 : 2;
  const shown = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: options.compact ? 1 : digits,
    ...(options.compact ? { notation: "compact" as const } : {}),
  }).format(raw);
  return options.unit ? `${shown} ${options.unit}` : shown;
};

/** A value as people read it. */
export const formatValue = (
  raw: Scalar | undefined,
  format: ValueFormat | undefined,
  options: FormatOptions
): string => {
  if (raw === null || raw === undefined || raw === "") {
    return "—";
  }
  if (typeof raw === "boolean" || format === "yesno") {
    return raw === true || raw === "true" ? "Yes" : "No";
  }
  const shape = format ?? "text";
  if (shape === "date" || shape === "relative_date") {
    const day = asDay(raw);
    if (day) {
      return shape === "date"
        ? localDayText(day, options.locale)
        : localRelativeDay(day, options.today, options.locale);
    }
  }
  if (typeof raw === "number") {
    return numberText(raw, shape, options);
  }
  return options.unit ? `${raw} ${options.unit}` : raw;
};
