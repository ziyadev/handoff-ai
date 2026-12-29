import type {
  AppDefinition,
  AppSource,
  ComputerView,
  Condition,
  ConditionOp,
  Expression,
  Scalar,
  Value,
  ValueFormat,
} from "./appModel";
import { HISTORY_MAX, SOURCE_ROWS_MAX } from "./appModel";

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

const baseRows = (source: AppSource, inputs: AppInputs): Row[] => {
  if (source.kind === "static") {
    return source.rows.map((row) => ({ ...row }));
  }
  if (source.kind === "computer") {
    return computerRows(source.view, inputs.computer);
  }
  return (inputs.collections[source.collection] ?? []).map(recordRow);
};

/** One source's rows: read, derived, filtered, sorted, limited. */
export const sourceRows = (
  source: AppSource,
  inputs: AppInputs,
  ctx: EvalContext
): Row[] => {
  const derived = derivedRows(baseRows(source, inputs), source, ctx);
  const where = "where" in source ? source.where : undefined;
  const kept = derived.filter((row) => matches(row, where, ctx));
  const limit = source.kind === "records" ? source.limit : undefined;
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
    sources[name] = sourceRows(source, inputs, { sources, state, today });
  }
  return sources;
};

/** The collections an app reads records from (to load them). */
export const collectionsRead = (app: AppDefinition): string[] => [
  ...new Set([
    ...Object.keys(app.collections ?? {}),
    ...Object.values(app.sources ?? {}).flatMap((source) =>
      "collection" in source ? [source.collection] : []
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

// ---- Showing values -----------------------------------------------------------------------

const moneyText = (amount: number, currency: string | undefined): string => {
  try {
    return new Intl.NumberFormat("en-US", {
      style: currency ? "currency" : "decimal",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      ...(currency ? { currency } : {}),
    }).format(amount);
  } catch {
    return amount.toFixed(2);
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

export interface FormatOptions {
  currency?: string;
  today: string;
  unit?: string;
}

const numberText = (
  raw: number,
  format: ValueFormat,
  options: FormatOptions
) => {
  if (format === "money") {
    return moneyText(raw, options.currency);
  }
  if (format === "percent") {
    return `${round1(raw)}%`;
  }
  const digits = format === "integer" ? 0 : 2;
  const shown = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: digits,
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
      return shape === "date" ? dayText(day) : relativeDay(day, options.today);
    }
  }
  if (typeof raw === "number") {
    return numberText(raw, shape, options);
  }
  return options.unit ? `${raw} ${options.unit}` : raw;
};
