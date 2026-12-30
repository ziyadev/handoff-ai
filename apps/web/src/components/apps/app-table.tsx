import type { Row } from "@handoff/backend/convex/appData";
import { columnAggregate, totalOf } from "@handoff/backend/convex/appData";
import type {
  AppActionRef,
  AppRowAction,
  ColumnAggregate,
  SpecApp,
  Tone,
} from "@handoff/backend/convex/appModel";
import { selectionKey } from "@handoff/backend/convex/appModel";
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  FilterHorizontalIcon,
  MoreHorizontalIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import type {
  ColumnDef,
  ColumnFiltersState,
  FilterFn,
  PaginationState,
  RowSelectionState,
  SortingState,
  Table as TableApi,
  Column as TableColumn,
  Row as TableRowApi,
  Updater,
  VisibilityState,
} from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getFacetedRowModel,
  getFacetedUniqueValues,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { cn } from "cn";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table.tsx";
import type { AppWord } from "#/lib/app-words.ts";
import { isBlocked } from "#/lib/apps.ts";
import type { Of } from "./app-blocks.tsx";
import { ToneBadge } from "./app-blocks.tsx";
import { glyphOf } from "./app-icon.tsx";
import { IntegrationGate } from "./app-integration.tsx";
import type { AppRuntime } from "./app-runtime.tsx";
import {
  fieldFormat,
  fieldLabel,
  fieldOf,
  selectedIds,
  showValue,
  useRuntime,
} from "./app-runtime.tsx";

// A spec app's table on TanStack Table (headless) drawn with Handoff's own
// table, menu and checkbox components: sorting by a header, a search box,
// filters from a field's values, columns people show and hide, pages, row
// selection with a floating bar of bulk actions, and each row's actions as
// a ⋯ menu. The definition says which of these a table has (appModel
// "table"); the agent never draws any of it.

const rowId = (row: Row): string => String(row._id ?? "");

const Empty = ({ text }: { text: string }) => (
  <div className="text-fg-3 grid place-items-center rounded-lg border border-dashed px-4 py-8 text-center text-sm">
    {text}
  </div>
);

// ---- Row actions: one button, or a ⋯ menu -------------------------------------------------

const RowActionItem = ({ item, row }: { item: AppRowAction; row: Row }) => {
  const { run } = useRuntime();
  const onSelect = useCallback(() => {
    run(item.action, { row }).catch(() => undefined);
  }, [item.action, row, run]);
  return (
    <DropdownMenuItem
      onSelect={onSelect}
      variant={item.destructive ? "destructive" : "default"}
    >
      {item.icon ? <Icon icon={glyphOf(item.icon)} /> : null}
      {item.label}
    </DropdownMenuItem>
  );
};

const RowActionButton = ({ item, row }: { item: AppRowAction; row: Row }) => {
  const { run } = useRuntime();
  const [busy, setBusy] = useState(false);
  const onClick = useCallback(async () => {
    setBusy(true);
    try {
      await run(item.action, { row });
    } finally {
      setBusy(false);
    }
  }, [item.action, row, run]);
  return (
    <Button
      className={item.destructive ? "text-red" : undefined}
      disabled={busy}
      onClick={onClick}
      size="xs"
      variant="ghost"
    >
      {item.icon ? <Icon icon={glyphOf(item.icon)} /> : null}
      {item.label}
    </Button>
  );
};

/** A row's (or list item's) actions: one as a button, more as a ⋯ menu. */
export const RowMenu = ({
  actions,
  row,
}: {
  actions: readonly AppRowAction[] | undefined;
  row: Row;
}) => {
  const { word } = useRuntime();
  if (!actions?.length) {
    return null;
  }
  const [only] = actions;
  if (actions.length === 1 && only) {
    return (
      <div className="flex justify-end">
        <RowActionButton item={only} row={row} />
      </div>
    );
  }
  const plain = actions.filter((each) => !each.destructive);
  const risky = actions.filter((each) => each.destructive);
  return (
    <div className="flex justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button aria-label={word("actions")} size="icon-sm" variant="ghost">
            <Icon icon={MoreHorizontalIcon} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40">
          {plain.map((item) => (
            <RowActionItem item={item} key={item.label} row={row} />
          ))}
          {plain.length > 0 && risky.length > 0 ? (
            <DropdownMenuSeparator />
          ) : null}
          {risky.map((item) => (
            <RowActionItem item={item} key={item.label} row={row} />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
};

// ---- Cells ----------------------------------------------------------------------------------

const PERCENT_FULL = 100;
const SPARK_WIDTH = 72;
const SPARK_HEIGHT = 20;
const LIST_SPLIT = /[,;\s]+/u;
const NAME_SPLIT = /\s+/u;

const initialsOf = (name: string): string =>
  name
    .split(NAME_SPLIT)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");

/** "12, 15, 9…" as a small line: the points of a trend. */
export const sparkPoints = (raw: unknown): string => {
  const values = String(raw ?? "")
    .split(LIST_SPLIT)
    .map(Number)
    .filter((each) => Number.isFinite(each));
  if (values.length < 2) {
    return "";
  }
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const step = SPARK_WIDTH / (values.length - 1);
  return values
    .map(
      (each, index) =>
        `${(index * step).toFixed(1)},${(SPARK_HEIGHT - 2 - ((each - low) / span) * (SPARK_HEIGHT - 4)).toFixed(1)}`
    )
    .join(" ");
};

const ColumnDisplay = ({
  display,
  max,
  raw,
  shown,
}: {
  display: NonNullable<Column["display"]>;
  max: number | undefined;
  raw: unknown;
  shown: string;
}) => {
  if (display === "avatar") {
    return (
      <span className="inline-flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className="bg-brand-soft text-brand grid size-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold"
        >
          {initialsOf(shown)}
        </span>
        <span className="truncate">{shown}</span>
      </span>
    );
  }
  if (display === "sparkline") {
    const points = sparkPoints(raw);
    return points ? (
      <svg
        aria-label={String(raw)}
        className="text-brand overflow-visible"
        height={SPARK_HEIGHT}
        role="img"
        width={SPARK_WIDTH}
      >
        <polyline
          fill="none"
          points={points}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
      </svg>
    ) : null;
  }
  const full = max ?? PERCENT_FULL;
  const ratio = Math.min(1, Math.max(0, (Number(raw) || 0) / full));
  return (
    <span className="inline-flex min-w-28 items-center gap-2">
      <span className="bg-surface-3 h-1.5 w-full overflow-hidden rounded-full">
        <span
          className="bg-brand block h-full rounded-full"
          style={{ width: `${(ratio * PERCENT_FULL).toFixed(1)}%` }}
        />
      </span>
      <span className="text-fg-2 shrink-0 text-xs tabular-nums">
        {max ? shown : `${Math.round(ratio * PERCENT_FULL)}%`}
      </span>
    </span>
  );
};

type Column = Of<"table">["columns"][number];

/** A value as the table shows it: formatted, a choice's label, a toned badge. */
export const CellValue = ({
  column,
  row,
  sourceId,
}: {
  column: Pick<Column, "display" | "field" | "format" | "max" | "tones">;
  row: Row;
  sourceId: string;
}) => {
  const runtime = useRuntime();
  const raw = row[column.field] ?? null;
  // A date field shows as a date; other text as written (a choice's label).
  const format = fieldFormat(
    runtime.app,
    sourceId,
    column.field,
    column.format
  );
  let shown: string;
  if (typeof raw === "boolean") {
    shown = runtime.word(raw ? "yes" : "no");
  } else if (typeof raw === "string" && !format.format) {
    shown = runtime.optionLabel(raw);
  } else {
    shown = showValue(runtime, raw, format);
  }
  if (column.display) {
    return (
      <ColumnDisplay
        display={column.display}
        max={column.max}
        raw={raw}
        shown={shown}
      />
    );
  }
  if (column.tones && raw !== null && raw !== "") {
    return (
      <ToneBadge tone={column.tones[String(raw)] as Tone | undefined}>
        {shown}
      </ToneBadge>
    );
  }
  return <>{shown}</>;
};

const RowClick = ({
  action,
  children,
  row,
}: {
  action: AppActionRef | undefined;
  children: ReactNode;
  row: Row;
}) => {
  const { run } = useRuntime();
  const onClick = useCallback(() => {
    if (action) {
      run(action, { row }).catch(() => undefined);
    }
  }, [action, row, run]);
  if (!action) {
    return <>{children}</>;
  }
  return (
    <button
      className="text-start font-medium underline-offset-3 hover:underline"
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
};

const AGGREGATE_WORDS = {
  avg: "aggAvg",
  count: "aggCount",
  max: "aggMax",
  min: "aggMin",
} as const satisfies Partial<Record<ColumnAggregate, AppWord>>;

export interface ColumnTotal {
  aggregate: ColumnAggregate;
  field: string;
  value: number | null;
}

/**
 * Each column's total by what its values mean (appData columnAggregate):
 * money and amounts summed, a unit price, percent or id left blank.
 */
export const columnTotals = (
  app: SpecApp,
  sourceId: string,
  columns: readonly Column[],
  rows: readonly Row[]
): ColumnTotal[] =>
  columns.map((column) => {
    const aggregate = columnAggregate(
      column,
      fieldOf(app, sourceId, column.field)
    );
    return {
      aggregate,
      field: column.field,
      value: totalOf(rows, column.field, aggregate),
    };
  });

const TotalCell = ({
  column,
  sourceId,
  total,
}: {
  column: Column;
  sourceId: string;
  total: ColumnTotal;
}) => {
  const runtime = useRuntime();
  const shape =
    total.aggregate === "count"
      ? { format: "integer" as const }
      : fieldFormat(runtime.app, sourceId, column.field, column.format);
  const word =
    total.aggregate === "sum" || total.aggregate === "none"
      ? null
      : runtime.word(AGGREGATE_WORDS[total.aggregate]);
  return (
    <TableCell className="font-semibold tabular-nums">
      {word ? (
        <span className="text-fg-3 me-1.5 text-xs font-normal">{word}</span>
      ) : null}
      {showValue(runtime, total.value, shape)}
    </TableCell>
  );
};

const Totals = ({
  columns,
  extra,
  rows,
  sourceId,
}: {
  columns: readonly Column[];
  extra: { after: number; before: number };
  rows: readonly Row[];
  sourceId: string;
}) => {
  const runtime = useRuntime();
  const totals = columnTotals(runtime.app, sourceId, columns, rows);
  if (totals.every((each) => each.aggregate === "none")) {
    return null;
  }
  return (
    <TableFooter>
      <TableRow>
        {extra.before > 0 ? <TableCell /> : null}
        {columns.map((column, index) => {
          const total = totals[index];
          if (!total || total.aggregate === "none") {
            return (
              <TableCell className="font-medium" key={column.field}>
                {index === 0 ? runtime.word("total") : ""}
              </TableCell>
            );
          }
          return (
            <TotalCell
              column={column}
              key={column.field}
              sourceId={sourceId}
              total={total}
            />
          );
        })}
        {extra.after > 0 ? <TableCell /> : null}
      </TableRow>
    </TableFooter>
  );
};

// ---- Columns --------------------------------------------------------------------------------

const SELECT_COLUMN = "_select";
const ACTIONS_COLUMN = "_actions";

/** Rows whose value is one of the picked ones (a filter's checkboxes). */
const pickedValues: FilterFn<Row> = (row, columnId, wanted: string[]) =>
  wanted.length === 0 || wanted.includes(String(row.getValue(columnId) ?? ""));

/** Rows where any value has the typed text (any case). */
const anyText: FilterFn<Row> = (row, _columnId, query: string) => {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) {
    return true;
  }
  return Object.entries(row.original).some(
    ([key, value]) =>
      !key.startsWith("_") &&
      value !== null &&
      String(value).toLocaleLowerCase().includes(needle)
  );
};

const SortIcon = ({ dir }: { dir: false | "asc" | "desc" }) => {
  if (!dir) {
    return null;
  }
  return <Icon icon={dir === "asc" ? ArrowUp01Icon : ArrowDown01Icon} />;
};

const SortHeader = ({
  column,
  label,
}: {
  column: TableColumn<Row>;
  label: string;
}) => {
  const onClick = useCallback(() => column.toggleSorting(), [column]);
  if (!column.getCanSort()) {
    return <>{label}</>;
  }
  const dir = column.getIsSorted();
  return (
    <button
      aria-label={label}
      className="hover:text-foreground -mx-1 inline-flex items-center gap-1 rounded px-1 [&_svg]:size-3"
      onClick={onClick}
      type="button"
    >
      {label}
      <SortIcon dir={dir} />
    </button>
  );
};

const PickBox = ({
  checked,
  label,
  onPick,
}: {
  checked: boolean | "indeterminate";
  label: string;
  onPick: (on: boolean) => void;
}) => {
  const onChange = useCallback(
    (on: boolean | "indeterminate") => onPick(on === true),
    [onPick]
  );
  return (
    <Checkbox aria-label={label} checked={checked} onCheckedChange={onChange} />
  );
};

const PickAllCell = ({
  label,
  table,
}: {
  label: string;
  table: TableApi<Row>;
}) => {
  const all = table.getIsAllRowsSelected();
  const some = table.getIsSomeRowsSelected();
  const onPick = useCallback(
    (on: boolean) => table.toggleAllRowsSelected(on),
    [table]
  );
  return (
    <PickBox
      checked={some && !all ? "indeterminate" : all}
      label={label}
      onPick={onPick}
    />
  );
};

const PickRowCell = ({
  label,
  picked,
  toggle,
}: {
  label: string;
  picked: boolean;
  toggle: (on: boolean) => void;
}) => <PickBox checked={picked} label={label} onPick={toggle} />;

const columnsOf = (
  runtime: Pick<AppRuntime, "app" | "word">,
  c: Of<"table">,
  selectable: boolean
): ColumnDef<Row>[] => {
  const defs: ColumnDef<Row>[] = [];
  if (selectable) {
    defs.push({
      id: SELECT_COLUMN,
      enableSorting: false,
      enableHiding: false,
      header: ({ table }) => (
        <PickAllCell label={runtime.word("pickAll")} table={table} />
      ),
      cell: ({ row }) => (
        <PickRowCell
          label={runtime.word("pick")}
          picked={row.getIsSelected()}
          toggle={row.toggleSelected}
        />
      ),
    });
  }
  for (const [place, column] of c.columns.entries()) {
    const label =
      column.label ??
      fieldLabel(runtime.app, c.source, column.field, runtime.word);
    defs.push({
      id: column.field,
      accessorFn: (row) => row[column.field] ?? null,
      enableSorting: column.sortable !== false,
      sortUndefined: "last",
      filterFn: pickedValues,
      meta: { label },
      header: ({ column: api }) => <SortHeader column={api} label={label} />,
      cell: ({ row }) => {
        const value = (
          <CellValue column={column} row={row.original} sourceId={c.source} />
        );
        return place === 0 ? (
          <RowClick action={c.on_row_click} row={row.original}>
            {value}
          </RowClick>
        ) : (
          value
        );
      },
    });
  }
  if (c.row_actions?.length) {
    defs.push({
      id: ACTIONS_COLUMN,
      enableSorting: false,
      enableHiding: false,
      header: () => <span className="sr-only">{runtime.word("actions")}</span>,
      cell: ({ row }) => <RowMenu actions={c.row_actions} row={row.original} />,
    });
  }
  return defs;
};

// ---- Toolbar: search, filters, columns --------------------------------------------------------

const FilterValue = ({
  checked,
  label,
  onToggle,
  value,
}: {
  checked: boolean;
  label: string;
  onToggle: (value: string, on: boolean) => void;
  value: string;
}) => {
  const onCheckedChange = useCallback(
    (on: boolean) => onToggle(value, on),
    [onToggle, value]
  );
  return (
    <DropdownMenuCheckboxItem
      checked={checked}
      onCheckedChange={onCheckedChange}
      onSelect={preventClose}
    >
      {label}
    </DropdownMenuCheckboxItem>
  );
};

const preventClose = (event: Event) => event.preventDefault();

const FilterMenu = ({ column }: { column: TableColumn<Row> }) => {
  const runtime = useRuntime();
  const label = (column.columnDef.meta as { label?: string } | undefined)
    ?.label;
  const wanted = (column.getFilterValue() as string[] | undefined) ?? [];
  const values = [...column.getFacetedUniqueValues().keys()]
    .filter((each) => each !== null && each !== "")
    .map(String)
    .sort((a, b) => a.localeCompare(b));
  const onToggle = useCallback(
    (value: string, on: boolean) => {
      const next = on
        ? [...wanted, value]
        : wanted.filter((each) => each !== value);
      column.setFilterValue(next.length > 0 ? next : undefined);
    },
    [column, wanted]
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className={cn(wanted.length > 0 && "border-brand-line text-brand")}
          size="sm"
          variant="secondary"
        >
          <Icon icon={FilterHorizontalIcon} />
          {label}
          {wanted.length > 0 ? (
            <span className="bg-brand-soft rounded-pill px-1.5 text-xs">
              {wanted.length}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        {values.map((value) => (
          <FilterValue
            checked={wanted.includes(value)}
            key={value}
            label={runtime.optionLabel(value)}
            onToggle={onToggle}
            value={value}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const ColumnToggle = ({ column }: { column: TableColumn<Row> }) => {
  const onCheckedChange = useCallback(
    (on: boolean) => column.toggleVisibility(on),
    [column]
  );
  return (
    <DropdownMenuCheckboxItem
      checked={column.getIsVisible()}
      onCheckedChange={onCheckedChange}
      onSelect={preventClose}
    >
      {(column.columnDef.meta as { label?: string } | undefined)?.label ??
        column.id}
    </DropdownMenuCheckboxItem>
  );
};

const Toolbar = ({
  c,
  search,
  setSearch,
  table,
}: {
  c: Of<"table">;
  search: string;
  setSearch: (text: string) => void;
  table: TableApi<Row>;
}) => {
  const { word } = useRuntime();
  const onSearch = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value),
    [setSearch]
  );
  const filters = (c.filters ?? []).flatMap((name) => {
    const found = table.getColumn(name);
    return found ? [found] : [];
  });
  if (!(c.search || filters.length > 0 || c.column_picker)) {
    return null;
  }
  const placeholder = typeof c.search === "string" ? c.search : word("search");
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {c.search ? (
        <div className="relative w-full max-w-60">
          <Icon
            className="text-fg-4 pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label={placeholder}
            className="h-6.5 ps-[30px] text-sm"
            onChange={onSearch}
            placeholder={placeholder}
            type="search"
            value={search}
          />
        </div>
      ) : null}
      {filters.map((column) => (
        <FilterMenu column={column} key={column.id} />
      ))}
      {c.column_picker ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="ms-auto" size="sm" variant="ghost">
              {word("columns")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            {table
              .getAllLeafColumns()
              .filter((column) => column.getCanHide())
              .map((column) => (
                <ColumnToggle column={column} key={column.id} />
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
};

// ---- Floating bar of bulk actions ----------------------------------------------------------------

const BulkButton = ({
  item,
  onDone,
  rows,
}: {
  item: AppRowAction;
  onDone: () => void;
  rows: Row[];
}) => {
  const { run } = useRuntime();
  const [busy, setBusy] = useState(false);
  const onClick = useCallback(async () => {
    setBusy(true);
    try {
      await run(item.action, { rows });
      onDone();
    } finally {
      setBusy(false);
    }
  }, [item.action, onDone, rows, run]);
  return (
    <Button
      disabled={busy}
      onClick={onClick}
      size="sm"
      variant={item.destructive ? "destructive" : "secondary"}
    >
      {item.icon ? <Icon icon={glyphOf(item.icon)} /> : null}
      {item.label}
    </Button>
  );
};

const BulkBar = ({
  actions,
  onClear,
  rows,
}: {
  actions: readonly AppRowAction[];
  onClear: () => void;
  rows: Row[];
}) => {
  const { word } = useRuntime();
  return (
    <div
      aria-label={word("selected", { count: rows.length })}
      className="bg-popover text-popover-foreground animate-in fade-in slide-in-from-bottom-2 fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-lg border p-1.5 ps-3 shadow-lg"
      data-slot="bulk-bar"
      role="toolbar"
    >
      <span className="text-sm font-medium tabular-nums">
        {word("selected", { count: rows.length })}
      </span>
      <span className="bg-border mx-1 h-5 w-px" />
      {actions.map((item) => (
        <BulkButton item={item} key={item.label} onDone={onClear} rows={rows} />
      ))}
      <Button
        aria-label={word("clear")}
        onClick={onClear}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={Cancel01Icon} />
      </Button>
    </div>
  );
};

// ---- The table ------------------------------------------------------------------------------------

const Pager = ({ table }: { table: TableApi<Row> }) => {
  const { word } = useRuntime();
  const onPrevious = useCallback(() => table.previousPage(), [table]);
  const onNext = useCallback(() => table.nextPage(), [table]);
  const pages = table.getPageCount();
  if (pages <= 1) {
    return null;
  }
  return (
    <div className="text-fg-2 flex items-center justify-end gap-1.5 text-xs">
      <span className="tabular-nums">
        {word("page", {
          page: table.getState().pagination.pageIndex + 1,
          pages,
        })}
      </span>
      <Button
        aria-label={word("previous")}
        disabled={!table.getCanPreviousPage()}
        onClick={onPrevious}
        size="icon-sm"
        variant="secondary"
      >
        <Icon className="rtl:rotate-180" icon={ArrowLeft01Icon} />
      </Button>
      <Button
        aria-label={word("next")}
        disabled={!table.getCanNextPage()}
        onClick={onNext}
        size="icon-sm"
        variant="secondary"
      >
        <Icon className="rtl:rotate-180" icon={ArrowRight01Icon} />
      </Button>
    </div>
  );
};

const initialVisibility = (c: Of<"table">): VisibilityState =>
  Object.fromEntries(
    c.columns.filter((each) => each.hidden).map((each) => [each.field, false])
  );

const resolve = <T,>(updater: Updater<T>, before: T): T =>
  typeof updater === "function" ? (updater as (old: T) => T)(before) : updater;

type GridEntry =
  | { count: number; kind: "group"; value: string }
  | { kind: "row"; row: TableRowApi<Row> };

/** Rows under a header per value of a field (first seen first), else as they are. */
const groupedRows = (
  rows: TableRowApi<Row>[],
  field: string | undefined
): GridEntry[] => {
  if (!field) {
    return rows.map((row) => ({ kind: "row", row }));
  }
  const groups = new Map<string, TableRowApi<Row>[]>();
  for (const row of rows) {
    const value = String(row.original[field] ?? "");
    const list = groups.get(value) ?? [];
    list.push(row);
    groups.set(value, list);
  }
  return [...groups].flatMap(([value, list]): GridEntry[] => [
    { kind: "group", value, count: list.length },
    ...list.map((row): GridEntry => ({ kind: "row", row })),
  ]);
};

const TableGrid = ({
  c,
  extra,
  filtered,
  table,
  visibleColumns,
}: {
  c: Of<"table">;
  extra: { after: number; before: number };
  filtered: Row[];
  table: TableApi<Row>;
  visibleColumns: Column[];
}) => {
  const { optionLabel, word } = useRuntime();
  const shown = table.getRowModel().rows;
  return (
    <div className="bg-card overflow-x-auto rounded-xl border">
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => (
                <TableHead
                  className={cn(
                    header.id === SELECT_COLUMN && "w-9",
                    header.id === ACTIONS_COLUMN && "w-12"
                  )}
                  key={header.id}
                >
                  {flexRender(
                    header.column.columnDef.header,
                    header.getContext()
                  )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {shown.length === 0 ? (
            <TableRow>
              <TableCell
                className="text-fg-3 py-6 text-center"
                colSpan={table.getVisibleLeafColumns().length}
              >
                {word("noMatches")}
              </TableCell>
            </TableRow>
          ) : (
            groupedRows(shown, c.group_by).map((entry) =>
              entry.kind === "group" ? (
                <TableRow
                  className="bg-surface-2/70 hover:bg-surface-2/70"
                  key={`group:${entry.value}`}
                >
                  <TableCell
                    className="py-1.5 text-xs font-semibold"
                    colSpan={table.getVisibleLeafColumns().length}
                  >
                    <span>{entry.value ? optionLabel(entry.value) : "—"}</span>
                    <span className="text-fg-3 ms-2 tabular-nums">
                      {entry.count}
                    </span>
                  </TableCell>
                </TableRow>
              ) : (
                <TableRow
                  data-state={
                    entry.row.getIsSelected() ? "selected" : undefined
                  }
                  key={entry.row.id}
                >
                  {entry.row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext()
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              )
            )
          )}
        </TableBody>
        {c.totals ? (
          <Totals
            columns={visibleColumns}
            extra={extra}
            rows={filtered}
            sourceId={c.source}
          />
        ) : null}
      </Table>
    </div>
  );
};

export const TableView = ({ c, id = "" }: { c: Of<"table">; id?: string }) => {
  const runtime = useRuntime();
  const rows = runtime.sources[c.source] ?? [];
  const pickKey = selectionKey(id, c);
  const picked = pickKey ? selectedIds(runtime.state[pickKey]) : [];
  const rowSelection = useMemo<RowSelectionState>(
    () => Object.fromEntries(picked.map((each) => [each, true])),
    [picked]
  );
  const [sorting, setSorting] = useState<SortingState>(() =>
    c.sort ? [{ id: c.sort.field, desc: c.sort.dir === "desc" }] : []
  );
  const [search, setSearch] = useState("");
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(
    () => initialVisibility(c)
  );
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: c.page_size ?? Number.MAX_SAFE_INTEGER,
  });
  const { setState } = runtime;
  const onRowSelectionChange = useCallback(
    (updater: Updater<RowSelectionState>) => {
      if (!pickKey) {
        return;
      }
      const next = resolve(updater, rowSelection);
      setState(
        pickKey,
        Object.keys(next)
          .filter((key) => next[key])
          .join(",")
      );
    },
    [pickKey, rowSelection, setState]
  );
  const { app, word } = runtime;
  const columns = useMemo(
    () => columnsOf({ app, word }, c, pickKey !== null),
    [app, word, c, pickKey]
  );
  const table = useReactTable({
    data: rows,
    columns,
    state: {
      sorting,
      globalFilter: search,
      columnFilters,
      columnVisibility,
      rowSelection,
      pagination,
    },
    getRowId: (row, index) => rowId(row) || String(index),
    enableRowSelection: pickKey !== null,
    onRowSelectionChange,
    onSortingChange: setSorting,
    onGlobalFilterChange: setSearch,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: setPagination,
    globalFilterFn: anyText,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
    getFacetedUniqueValues: getFacetedUniqueValues(),
    getPaginationRowModel: getPaginationRowModel(),
    autoResetPageIndex: true,
  });
  const onClear = useCallback(() => {
    if (pickKey) {
      setState(pickKey, "");
    }
  }, [pickKey, setState]);
  const selectedRows = rows.filter((row) => picked.includes(rowId(row)));
  const gated = isBlocked(runtime.integrations[c.source]);
  const blocked = runtime.integrations[c.source];
  const filtered = table.getFilteredRowModel().rows.map((row) => row.original);
  const extra = {
    before: pickKey ? 1 : 0,
    after: c.row_actions?.length ? 1 : 0,
  };
  const visibleColumns = c.columns.filter(
    (each) => columnVisibility[each.field] !== false
  );
  let body: ReactNode = null;
  if (rows.length === 0 && !gated) {
    body = <Empty text={c.empty_text ?? runtime.word("nothingYet")} />;
  } else if (rows.length > 0) {
    body = (
      <TableGrid
        c={c}
        extra={extra}
        filtered={filtered}
        table={table}
        visibleColumns={visibleColumns}
      />
    );
  }
  return (
    <section
      aria-label={c.title ?? runtime.word("records")}
      className="flex min-w-0 flex-col gap-2"
    >
      {c.title ? <h3 className="text-base font-semibold">{c.title}</h3> : null}
      {runtime.app.sources?.[c.source]?.kind === "computer" &&
      runtime.computerMessage ? (
        <Empty text={runtime.computerMessage} />
      ) : null}
      {isBlocked(blocked) ? <IntegrationGate state={blocked} /> : null}
      {rows.length > 0 ? (
        <Toolbar c={c} search={search} setSearch={setSearch} table={table} />
      ) : null}
      {body}
      {c.page_size ? <Pager table={table} /> : null}
      {c.bulk_actions?.length && selectedRows.length > 0 ? (
        <BulkBar
          actions={c.bulk_actions}
          onClear={onClear}
          rows={selectedRows}
        />
      ) : null}
    </section>
  );
};
