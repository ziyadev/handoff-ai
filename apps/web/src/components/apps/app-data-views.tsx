import type { Row } from "@handoff/backend/convex/appData";
import { resolveValue } from "@handoff/backend/convex/appData";
import type { AppActionRef, Tone } from "@handoff/backend/convex/appModel";
import { collectionOf } from "@handoff/backend/convex/appModel";
import type { ArtifactField } from "@handoff/backend/convex/artifactModel";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { FormEvent } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { FieldControl } from "#/components/artifacts/form-view.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table.tsx";
import { isBlocked } from "#/lib/apps.ts";
import { blankEntry, entryValues, missingRequired } from "#/lib/artifacts.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import type { Of } from "./app-blocks.tsx";
import { ToneBadge } from "./app-blocks.tsx";
import { AppChart, uniqueKeys } from "./app-chart.tsx";
import { glyphOf } from "./app-icon.tsx";
import { IntegrationGate } from "./app-integration.tsx";
import type { AppRuntime } from "./app-runtime.tsx";
import {
  evalContext,
  fieldFormat,
  fieldLabel,
  selectedIds,
  showValue,
  useRuntime,
} from "./app-runtime.tsx";

// The components of spec apps that show a source's rows (table, list,
// chart) and the form that adds a record to a collection.

const rowId = (row: Row): string => String(row._id ?? "");

const Empty = ({ text }: { text: string }) => (
  <div className="text-fg-3 grid place-items-center rounded-lg border border-dashed px-4 py-8 text-center text-sm">
    {text}
  </div>
);

const ComputerNote = () => {
  const { computerMessage } = useRuntime();
  return computerMessage ? <Empty text={computerMessage} /> : null;
};

const isComputer = (runtime: AppRuntime, sourceId: string): boolean =>
  runtime.app.sources?.[sourceId]?.kind === "computer";

/** A live integration source that can't be read now: what to show instead. */
const SourceGate = ({ sourceId }: { sourceId: string }) => {
  const state = useRuntime().integrations[sourceId];
  return isBlocked(state) ? <IntegrationGate state={state} /> : null;
};

const isGated = (runtime: AppRuntime, sourceId: string): boolean =>
  isBlocked(runtime.integrations[sourceId]);

interface RowAction {
  action: AppActionRef;
  icon?: string;
  label: string;
}

/** A button that runs an action for a row. */
const RunButton = ({
  action,
  children,
  className,
  row,
}: {
  action: AppActionRef;
  children: React.ReactNode;
  className: string;
  row: Row;
}) => {
  const { run } = useRuntime();
  const onClick = useCallback(() => run(action, { row }), [action, row, run]);
  return (
    <button className={className} onClick={onClick} type="button">
      {children}
    </button>
  );
};

const RowActionButton = ({ item, row }: { item: RowAction; row: Row }) => {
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
    <Button disabled={busy} onClick={onClick} size="xs" variant="ghost">
      {item.icon ? <Icon icon={glyphOf(item.icon)} /> : null}
      {item.label}
    </Button>
  );
};

const RowActions = ({
  actions,
  row,
}: {
  actions: readonly RowAction[] | undefined;
  row: Row;
}) => {
  if (!actions?.length) {
    return null;
  }
  return (
    <div className="flex items-center justify-end gap-1">
      {actions.map((item) => (
        <RowActionButton item={item} key={item.label} row={row} />
      ))}
    </div>
  );
};

// ---- Table ----------------------------------------------------------------------------------

type Column = Of<"table">["columns"][number];

const Cell = ({
  column,
  row,
  sourceId,
}: {
  column: Column;
  row: Row;
  sourceId: string;
}) => {
  const runtime = useRuntime();
  const raw = row[column.field] ?? null;
  const shown = showValue(
    runtime,
    raw,
    fieldFormat(runtime.app, sourceId, column.field, column.format)
  );
  if (column.tones && raw !== null && raw !== "") {
    return (
      <ToneBadge tone={column.tones[String(raw)] as Tone | undefined}>
        {shown}
      </ToneBadge>
    );
  }
  return <>{shown}</>;
};

const NUMERIC = new Set(["money", "number", "integer", "percent"]);

const Totals = ({
  columns,
  rows,
  sourceId,
  extra,
}: {
  columns: readonly Column[];
  extra: number;
  rows: readonly Row[];
  sourceId: string;
}) => {
  const runtime = useRuntime();
  return (
    <TableFooter>
      <TableRow>
        {extra > 0 ? <TableCell /> : null}
        {columns.map((column, index) => {
          const shape = fieldFormat(
            runtime.app,
            sourceId,
            column.field,
            column.format
          );
          if (!(shape.format && NUMERIC.has(shape.format))) {
            return (
              <TableCell className="font-medium" key={column.field}>
                {index === 0 ? "Total" : ""}
              </TableCell>
            );
          }
          const total = rows.reduce((sum, row) => {
            const item = row[column.field];
            return typeof item === "number" ? sum + item : sum;
          }, 0);
          return (
            <TableCell
              className="font-semibold tabular-nums"
              key={column.field}
            >
              {showValue(runtime, Math.round(total * 100) / 100, shape)}
            </TableCell>
          );
        })}
        {extra > 1 ? <TableCell /> : null}
      </TableRow>
    </TableFooter>
  );
};

const RowClick = ({
  action,
  children,
  row,
}: {
  action: AppActionRef | undefined;
  children: React.ReactNode;
  row: Row;
}) => {
  if (!action) {
    return <>{children}</>;
  }
  return (
    <RunButton
      action={action}
      className="text-left font-medium underline-offset-3 hover:underline"
      row={row}
    >
      {children}
    </RunButton>
  );
};

const PickBox = ({
  checked,
  id,
  label,
  onPick,
}: {
  checked: boolean;
  id: string;
  label: string;
  onPick: (id: string, on: boolean) => void;
}) => {
  const onChange = useCallback(
    (on: boolean | "indeterminate") => onPick(id, on === true),
    [id, onPick]
  );
  return (
    <Checkbox aria-label={label} checked={checked} onCheckedChange={onChange} />
  );
};

export const TableView = ({ c }: { c: Of<"table"> }) => {
  const runtime = useRuntime();
  const rows = runtime.sources[c.source] ?? [];
  const picked = c.selectable ? selectedIds(runtime.state[c.selectable]) : [];
  const toggle = (id: string, on: boolean) => {
    if (!c.selectable) {
      return;
    }
    const next = on
      ? [...new Set([...picked, id])]
      : picked.filter((each) => each !== id);
    runtime.setState(c.selectable, next.join(","));
  };
  const allOn =
    rows.length > 0 && rows.every((row) => picked.includes(rowId(row)));
  const toggleAll = (_id: string, on: boolean) => {
    if (c.selectable) {
      runtime.setState(c.selectable, on ? rows.map(rowId).join(",") : "");
    }
  };
  const rowKeys = uniqueKeys(
    rows.map((row) => rowId(row) || JSON.stringify(row))
  );
  const extra = (c.selectable ? 1 : 0) + (c.row_actions?.length ? 1 : 0);
  return (
    <section
      aria-label={c.title ?? "Records"}
      className="flex min-w-0 flex-col gap-2"
    >
      {c.title ? <h3 className="text-base font-semibold">{c.title}</h3> : null}
      {isComputer(runtime, c.source) ? <ComputerNote /> : null}
      <SourceGate sourceId={c.source} />
      {rows.length === 0 && !isGated(runtime, c.source) ? (
        <Empty text={c.empty_text ?? "Nothing here yet."} />
      ) : null}
      {rows.length === 0 ? null : (
        <div className="bg-card overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                {c.selectable ? (
                  <TableHead className="w-9">
                    <PickBox
                      checked={allOn}
                      id=""
                      label="Pick all"
                      onPick={toggleAll}
                    />
                  </TableHead>
                ) : null}
                {c.columns.map((column) => (
                  <TableHead key={column.field}>
                    {column.label ??
                      fieldLabel(runtime.app, c.source, column.field)}
                  </TableHead>
                ))}
                {c.row_actions?.length ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => {
                const id = rowId(row);
                return (
                  <TableRow
                    data-state={picked.includes(id) ? "selected" : undefined}
                    key={rowKeys[index]}
                  >
                    {c.selectable ? (
                      <TableCell>
                        <PickBox
                          checked={picked.includes(id)}
                          id={id}
                          label="Pick"
                          onPick={toggle}
                        />
                      </TableCell>
                    ) : null}
                    {c.columns.map((column, place) => (
                      <TableCell key={column.field}>
                        {place === 0 ? (
                          <RowClick action={c.on_row_click} row={row}>
                            <Cell
                              column={column}
                              row={row}
                              sourceId={c.source}
                            />
                          </RowClick>
                        ) : (
                          <Cell column={column} row={row} sourceId={c.source} />
                        )}
                      </TableCell>
                    ))}
                    {c.row_actions?.length ? (
                      <TableCell>
                        <RowActions actions={c.row_actions} row={row} />
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
            {c.totals ? (
              <Totals
                columns={c.columns}
                extra={extra}
                rows={rows}
                sourceId={c.source}
              />
            ) : null}
          </Table>
        </div>
      )}
    </section>
  );
};

// ---- List -----------------------------------------------------------------------------------

const ListItem = ({ c, row }: { c: Of<"list">; row: Row }) => {
  const runtime = useRuntime();
  const title = showValue(
    runtime,
    row[c.title] ?? null,
    fieldFormat(runtime.app, c.source, c.title, undefined)
  );
  const subtitle = c.subtitle
    ? showValue(
        runtime,
        row[c.subtitle] ?? null,
        fieldFormat(runtime.app, c.source, c.subtitle, undefined)
      )
    : null;
  const meta = c.meta
    ? showValue(
        runtime,
        row[c.meta] ?? null,
        fieldFormat(runtime.app, c.source, c.meta, c.meta_format)
      )
    : null;
  const badgeRaw = c.badge ? (row[c.badge.field] ?? null) : null;
  const body = (
    <>
      {c.icon ? (
        <span className="bg-brand-soft text-brand grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4">
          <Icon icon={glyphOf(c.icon)} />
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{title}</span>
        {subtitle ? (
          <span className="text-fg-2 truncate text-xs">{subtitle}</span>
        ) : null}
      </span>
      {badgeRaw !== null && badgeRaw !== "" ? (
        <ToneBadge
          tone={c.badge?.tones?.[String(badgeRaw)] as Tone | undefined}
        >
          {String(badgeRaw)}
        </ToneBadge>
      ) : null}
      {meta ? (
        <span className="text-fg-2 shrink-0 text-xs tabular-nums">{meta}</span>
      ) : null}
    </>
  );
  const onItem = c.on_item_click;
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      {onItem ? (
        <RunButton
          action={onItem}
          className="hover:bg-surface-2 -m-1 flex min-w-0 flex-1 items-center gap-3 rounded-md p-1 text-left"
          row={row}
        >
          {body}
        </RunButton>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
      )}
      <RowActions actions={c.item_actions} row={row} />
    </li>
  );
};

/** A chart's format and currency: its own, else its first y field's. */
const chartFormat = (runtime: AppRuntime, c: Of<"chart">) => {
  const [first] = c.y;
  const read = first
    ? fieldFormat(runtime.app, c.source, first, undefined)
    : {};
  const format = c.format ?? read.format;
  const currency = c.currency ?? read.currency;
  return {
    ...(format ? { format } : {}),
    ...(currency ? { currency } : {}),
  };
};

export const ListView = ({ c }: { c: Of<"list"> }) => {
  const runtime = useRuntime();
  const rows = runtime.sources[c.source] ?? [];
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {isComputer(runtime, c.source) ? <ComputerNote /> : null}
      <SourceGate sourceId={c.source} />
      {rows.length === 0 && !isGated(runtime, c.source) ? (
        <Empty text={c.empty_text ?? "Nothing here yet."} />
      ) : null}
      {rows.length === 0 ? null : (
        <ul className="bg-card flex flex-col divide-y rounded-xl border">
          {rows.map((row) => (
            <ListItem c={c} key={rowId(row) || JSON.stringify(row)} row={row} />
          ))}
        </ul>
      )}
    </div>
  );
};

// ---- Chart ----------------------------------------------------------------------------------

export const ChartView = ({ c }: { c: Of<"chart"> }) => {
  const runtime = useRuntime();
  const rows = runtime.sources[c.source] ?? [];
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      {c.title ? (
        <figcaption className="text-fg-2 text-sm font-medium">
          {c.title}
        </figcaption>
      ) : null}
      {isComputer(runtime, c.source) ? <ComputerNote /> : null}
      <SourceGate sourceId={c.source} />
      {isGated(runtime, c.source) ? null : (
        <AppChart
          chart={c.chart}
          labels={Object.fromEntries(
            c.y.map((name) => [name, fieldLabel(runtime.app, c.source, name)])
          )}
          rows={rows}
          today={runtime.today}
          x={c.x}
          y={c.y}
          {...(c.title ? { title: c.title } : {})}
          {...chartFormat(runtime, c)}
          {...(c.unit ? { unit: c.unit } : {})}
          {...(c.y_max === undefined ? {} : { yMax: c.y_max })}
          {...(c.height ? { height: c.height } : {})}
        />
      )}
    </figure>
  );
};

// ---- Form -----------------------------------------------------------------------------------

const yesNo = (value: boolean): string => (value ? "yes" : "no");

const defaultsOf = (
  runtime: AppRuntime,
  fields: readonly ArtifactField[],
  defaults: Of<"form">["defaults"]
): Record<string, string> => {
  const draft = blankEntry(fields);
  for (const [key, raw] of Object.entries(defaults ?? {})) {
    const value = resolveValue(raw, evalContext(runtime));
    if (value !== null) {
      draft[key] = typeof value === "boolean" ? yesNo(value) : String(value);
    }
  }
  return draft;
};

export const FormView = ({ c }: { c: Of<"form"> }) => {
  const runtime = useRuntime();
  const { app, handlers, run } = runtime;
  const fields = useMemo(() => {
    const all = collectionOf(app, c.collection)?.fields ?? [];
    return c.fields ? all.filter((each) => c.fields?.includes(each.key)) : all;
  }, [app, c.collection, c.fields]);
  const [draft, setDraft] = useState(() =>
    defaultsOf(runtime, fields, c.defaults)
  );
  const [saving, setSaving] = useState(false);
  const baseId = useId();
  const onChange = useCallback(
    (key: string, value: string) =>
      setDraft((current) => ({ ...current, [key]: value })),
    []
  );
  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const values = entryValues(fields, draft);
    const missing = missingRequired(fields, values);
    if (missing.length > 0) {
      toast.error(`Fill in ${missing.map((field) => field.label).join(", ")}.`);
      return;
    }
    setSaving(true);
    try {
      await handlers.addRecord(c.collection, values);
      setDraft(defaultsOf(runtime, fields, c.defaults));
      toast.success("Added.");
      if (c.after_submit) {
        await run(c.after_submit);
      }
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't add it. Try again."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      aria-label={c.title ?? "New entry"}
      className={cn(
        "bg-card flex min-w-0 flex-col gap-3.5 rounded-xl border p-4"
      )}
      onSubmit={onSubmit}
    >
      {c.title ? <h3 className="text-base font-semibold">{c.title}</h3> : null}
      {c.description ? (
        <p className="text-fg-2 text-sm">{c.description}</p>
      ) : null}
      <div className="grid gap-3.5 @xl:grid-cols-2">
        {fields.map((field) => {
          const id = `${baseId}-${field.key}`;
          return (
            <div className="flex flex-col gap-1.5" key={field.key}>
              <label
                className="text-sm font-medium"
                htmlFor={id}
                id={`${id}-label`}
              >
                {field.label}
                {field.required ? null : (
                  <span className="text-fg-3 font-normal"> (optional)</span>
                )}
              </label>
              <FieldControl
                field={field}
                id={id}
                onChange={onChange}
                value={draft[field.key] ?? ""}
              />
            </div>
          );
        })}
      </div>
      <Button className="self-start" disabled={saving} size="lg" type="submit">
        <Icon icon={Tick02Icon} />
        {c.submit_label ?? "Add"}
      </Button>
    </form>
  );
};
