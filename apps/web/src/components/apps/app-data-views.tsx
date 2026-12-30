import type { Row } from "@handoff/backend/convex/appData";
import { resolveValue } from "@handoff/backend/convex/appData";
import type {
  AppActionRef,
  GroupBucket,
  Tone,
} from "@handoff/backend/convex/appModel";
import { collectionOf } from "@handoff/backend/convex/appModel";
import type { ArtifactField } from "@handoff/backend/convex/artifactModel";
import { checkFieldValue } from "@handoff/backend/convex/artifactModel";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import type { AnyFieldApi } from "@tanstack/react-form";
import { useForm, useStore } from "@tanstack/react-form";
import { cn } from "cn";
import type { FormEvent } from "react";
import { useCallback, useId, useMemo } from "react";
import { toast } from "sonner";
import { FieldControl } from "#/components/artifacts/form-view.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { AppWord, WordOf } from "#/lib/app-words.ts";
import { isBlocked } from "#/lib/apps.ts";
import { blankEntry, entryValues } from "#/lib/artifacts.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import type { Of } from "./app-blocks.tsx";
import { ToneBadge } from "./app-blocks.tsx";
import { AppChart } from "./app-chart.tsx";
import { glyphOf } from "./app-icon.tsx";
import { IntegrationGate } from "./app-integration.tsx";
import type { AppRuntime } from "./app-runtime.tsx";
import {
  evalContext,
  fieldFormat,
  fieldLabel,
  showValue,
  useRuntime,
} from "./app-runtime.tsx";
import { RowMenu } from "./app-table.tsx";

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
  const detail = c.detail
    ? showValue(
        runtime,
        row[c.detail] ?? null,
        fieldFormat(runtime.app, c.source, c.detail, c.detail_format)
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
      {meta || detail ? (
        <span className="flex shrink-0 flex-col items-end text-xs tabular-nums">
          {meta ? <span className="text-fg-2">{meta}</span> : null}
          {detail ? <span className="text-fg-3">{detail}</span> : null}
        </span>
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
      <RowMenu actions={c.item_actions} row={row} />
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

/**
 * A chart's x axis: the date bucket its source groups the x field by, and
 * the app's language (else the reader's) for its labels.
 */
const chartAxis = (
  runtime: AppRuntime,
  c: Of<"chart">
): { bucket?: GroupBucket; locale?: string } => {
  const source = runtime.app.sources?.[c.source];
  const group = source && "group" in source ? source.group : undefined;
  const bucket = group?.by === c.x ? group.bucket : undefined;
  return {
    ...(bucket ? { bucket } : {}),
    ...(runtime.language ? { locale: runtime.language } : {}),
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
            c.y.map((name) => [
              name,
              fieldLabel(runtime.app, c.source, name, runtime.word),
            ])
          )}
          rows={rows}
          today={runtime.today}
          x={c.x}
          {...chartAxis(runtime, c)}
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

// ---- Form (TanStack Form) -----------------------------------------------------------------------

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

const ERROR_WORDS: Partial<Record<ArtifactField["type"], AppWord>> = {
  email: "invalidEmail",
  phone: "invalidPhone",
  number: "invalidNumber",
  money: "invalidNumber",
  date: "invalidDate",
  choice: "invalidChoice",
};

/**
 * What's wrong with what was typed, in the app's language, or nothing: the
 * same check the server runs when the record is added (artifactModel).
 */
export const fieldProblem = (
  field: ArtifactField,
  typed: string,
  word: WordOf
): string | undefined => {
  const value = entryValues([field], { [field.key]: typed })[field.key];
  if (value === undefined) {
    return field.required ? word("required") : undefined;
  }
  try {
    checkFieldValue(field, value);
  } catch {
    return word(ERROR_WORDS[field.type] ?? "invalid");
  }
};

const selectSubmitting = (state: { isSubmitting: boolean }) =>
  state.isSubmitting;
const selectAttempts = (state: { submissionAttempts: number }) =>
  state.submissionAttempts;

const FormField = ({
  api,
  attempts,
  baseId,
  field,
}: {
  api: AnyFieldApi;
  attempts: number;
  baseId: string;
  field: ArtifactField;
}) => {
  const { optionLabel, word } = useRuntime();
  const id = `${baseId}-${field.key}`;
  const shown = api.state.meta.isBlurred || attempts > 0;
  // Worked out again as it's drawn, so a language switch translates it too.
  const problem =
    shown && api.state.meta.errors.length > 0
      ? fieldProblem(field, String(api.state.value ?? ""), word)
      : undefined;
  const onChange = useCallback(
    (_key: string, value: string) => api.handleChange(value),
    [api]
  );
  const labels = useMemo(
    () => ({ choose: word("choose"), yes: word("yes"), no: word("no") }),
    [word]
  );
  return (
    <div
      className="flex flex-col gap-1.5"
      data-invalid={problem ? true : undefined}
    >
      <label className="text-sm font-medium" htmlFor={id} id={`${id}-label`}>
        {field.label}
        {field.required ? null : (
          <span className="text-fg-3 font-normal"> {word("optional")}</span>
        )}
      </label>
      <FieldControl
        describedBy={problem ? `${id}-error` : undefined}
        field={field}
        id={id}
        invalid={Boolean(problem)}
        labels={labels}
        onBlur={api.handleBlur}
        onChange={onChange}
        optionLabel={optionLabel}
        value={String(api.state.value ?? "")}
      />
      {problem ? (
        <p
          className="text-red flex items-center gap-1 text-xs"
          id={`${id}-error`}
          role="alert"
        >
          {problem}
        </p>
      ) : null}
    </div>
  );
};

/**
 * Defaults for fields the form doesn't show (the member a payment is for),
 * worked out when it's sent, so they're stored with what was typed.
 */
const hiddenDefaults = (
  runtime: AppRuntime,
  shown: readonly ArtifactField[],
  defaults: Of<"form">["defaults"]
): Record<string, string | number | boolean> => {
  const out: Record<string, string | number | boolean> = {};
  const keys = new Set(shown.map((each) => each.key));
  for (const [key, raw] of Object.entries(defaults ?? {})) {
    const value = keys.has(key)
      ? null
      : resolveValue(raw, evalContext(runtime));
    if (value !== null && value !== "") {
      out[key] = value;
    }
  }
  return out;
};

export const FormView = ({ c }: { c: Of<"form"> }) => {
  const runtime = useRuntime();
  const { app, handlers, run, word } = runtime;
  const fields = useMemo(() => {
    const all = collectionOf(app, c.collection)?.fields ?? [];
    return c.fields ? all.filter((each) => c.fields?.includes(each.key)) : all;
  }, [app, c.collection, c.fields]);
  const baseId = useId();
  const form = useForm({
    defaultValues: defaultsOf(runtime, fields, c.defaults),
    onSubmit: async ({ value, formApi }) => {
      try {
        await handlers.addRecord(c.collection, {
          ...hiddenDefaults(runtime, fields, c.defaults),
          ...entryValues(fields, value),
        });
        formApi.reset(defaultsOf(runtime, fields, c.defaults));
        toast.success(word("added"));
        if (c.after_submit) {
          await run(c.after_submit);
        }
      } catch (error) {
        toast.error(threadErrorMessage(error, word("couldntAdd")));
      }
    },
  });
  const submitting = useStore(form.store, selectSubmitting);
  const attempts = useStore(form.store, selectAttempts);
  const onSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      form.handleSubmit().catch(() => undefined);
    },
    [form]
  );
  return (
    <form
      aria-label={c.title ?? word("newEntry")}
      className={cn(
        "bg-card flex min-w-0 flex-col gap-3.5 rounded-xl border p-4"
      )}
      noValidate
      onSubmit={onSubmit}
    >
      {c.title ? <h3 className="text-base font-semibold">{c.title}</h3> : null}
      {c.description ? (
        <p className="text-fg-2 text-sm">{c.description}</p>
      ) : null}
      <div className="grid gap-3.5 @xl:grid-cols-2">
        {fields.map((field) => (
          <form.Field
            key={field.key}
            name={field.key}
            validators={{
              onChange: ({ value }) =>
                fieldProblem(field, String(value ?? ""), word),
              onSubmit: ({ value }) =>
                fieldProblem(field, String(value ?? ""), word),
            }}
          >
            {(api) => (
              <FormField
                api={api}
                attempts={attempts}
                baseId={baseId}
                field={field}
              />
            )}
          </form.Field>
        ))}
      </div>
      <Button
        className="self-start"
        disabled={submitting}
        size="lg"
        type="submit"
      >
        <Icon icon={Tick02Icon} />
        {c.submit_label ?? word("add")}
      </Button>
    </form>
  );
};
