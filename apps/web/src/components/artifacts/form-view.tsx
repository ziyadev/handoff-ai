import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { ArtifactField } from "@handoff/backend/convex/artifactModel";
import { totalsOf } from "@handoff/backend/convex/artifactModel";
import { Delete02Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { ArtifactEntry } from "#/lib/artifacts.ts";
import {
  blankEntry,
  entryValues,
  missingRequired,
  shownCell,
  useEntries,
} from "#/lib/artifacts.ts";
import { formatClock, threadErrorMessage } from "#/lib/threads.ts";

// A form an agent made (artifactModel "form"): people add one entry at a
// time (today's sales, a stock count), right here, and see what was added.
// The agent reads the entries back (query_artifact_rows) to sum them up or
// act on them. Built for someone who has never used a spreadsheet: one
// field per line, big labels, today's date already filled in, one button.

export interface FieldInputProps {
  /** The id of the text that says what's wrong, when it is. */
  describedBy?: string;
  field: ArtifactField;
  id: string;
  invalid?: boolean;
  /** The words around the value, in the app's language (default English). */
  labels?: { choose: string; no: string; yes: string };
  onBlur?: () => void;
  onChange: (key: string, value: string) => void;
  /** A choice option's label (its value stays the option). */
  optionLabel?: (option: string) => string;
  value: string;
}

const ENGLISH_LABELS = { choose: "Choose…", yes: "Yes", no: "No" };
const sameText = (text: string) => text;

const INPUT_TYPES: Partial<Record<ArtifactField["type"], string>> = {
  date: "date",
  phone: "tel",
  email: "email",
  number: "text",
  money: "text",
};

const INPUT_MODES: Partial<
  Record<ArtifactField["type"], "decimal" | "email" | "tel">
> = {
  number: "decimal",
  money: "decimal",
  phone: "tel",
  email: "email",
};

const AUTOCOMPLETE: Partial<Record<ArtifactField["type"], string>> = {
  phone: "tel",
  email: "email",
};

/** Written left to right whatever the page's direction. */
const LTR_TYPES: ReadonlySet<ArtifactField["type"]> = new Set([
  "phone",
  "email",
  "number",
  "money",
  "photo",
]);

const PLACEHOLDERS: Partial<Record<ArtifactField["type"], string>> = {
  money: "0.00",
  number: "0",
  phone: "+1 555 0100",
  email: "name@example.com",
  photo: "Paste a link to the photo, or its file path",
};

const ChoiceInput = ({
  describedBy,
  field,
  id,
  invalid,
  labels = ENGLISH_LABELS,
  onChange,
  optionLabel = sameText,
  value,
}: FieldInputProps) => {
  const onValue = useCallback(
    (next: string) => onChange(field.key, next),
    [field.key, onChange]
  );
  return (
    <Select onValueChange={onValue} value={value}>
      <SelectTrigger
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className="h-9 w-full"
        id={id}
      >
        <SelectValue placeholder={labels.choose} />
      </SelectTrigger>
      <SelectContent>
        {(field.options ?? []).map((option) => (
          <SelectItem key={option} value={option}>
            {optionLabel(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const YesNoInput = ({
  field,
  id,
  labels = ENGLISH_LABELS,
  onChange,
  value,
}: FieldInputProps) => {
  const onValue = useCallback(
    (next: string) => onChange(field.key, next),
    [field.key, onChange]
  );
  return (
    <ToggleGroup
      aria-labelledby={`${id}-label`}
      id={id}
      onValueChange={onValue}
      type="single"
      value={value}
    >
      <ToggleGroupItem className="h-8 px-4 text-sm" value="yes">
        {labels.yes}
      </ToggleGroupItem>
      <ToggleGroupItem className="h-8 px-4 text-sm" value="no">
        {labels.no}
      </ToggleGroupItem>
    </ToggleGroup>
  );
};

const TextInput = ({
  describedBy,
  field,
  id,
  invalid,
  onBlur,
  onChange,
  value,
}: FieldInputProps) => {
  const onInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange(field.key, event.target.value),
    [field.key, onChange]
  );
  const withCurrency = field.type === "money" && field.currency;
  return (
    <div className="relative">
      {withCurrency ? (
        <span className="text-fg-3 pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-sm">
          {field.currency}
        </span>
      ) : null}
      <Input
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        autoComplete={AUTOCOMPLETE[field.type]}
        className={cn(
          "h-9",
          withCurrency && "ps-12",
          LTR_TYPES.has(field.type) && "rtl:text-right"
        )}
        dir={LTR_TYPES.has(field.type) ? "ltr" : undefined}
        id={id}
        inputMode={INPUT_MODES[field.type]}
        name={field.key}
        onBlur={onBlur}
        onChange={onInput}
        placeholder={PLACEHOLDERS[field.type]}
        required={field.required}
        type={INPUT_TYPES[field.type] ?? "text"}
        value={value}
      />
    </div>
  );
};

export const FieldControl = (props: FieldInputProps) => {
  if (props.field.type === "choice") {
    return <ChoiceInput {...props} />;
  }
  if (props.field.type === "yesno") {
    return <YesNoInput {...props} />;
  }
  return <TextInput {...props} />;
};

const EntryForm = ({
  artifactId,
  fields,
  note,
  submitLabel,
}: {
  artifactId: Id<"artifacts">;
  fields: ArtifactField[];
  note?: string;
  submitLabel?: string;
}) => {
  const addRow = useMutation(api.artifacts.addRow);
  const [draft, setDraft] = useState(() => blankEntry(fields));
  const [saving, setSaving] = useState(false);
  const baseId = useId();
  const onChange = useCallback(
    (key: string, value: string) =>
      setDraft((current) => ({ ...current, [key]: value })),
    []
  );
  const onSubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      const values = entryValues(fields, draft);
      const missing = missingRequired(fields, values);
      if (missing.length > 0) {
        toast.error(
          `Fill in ${missing.map((field) => field.label).join(", ")}.`
        );
        return;
      }
      setSaving(true);
      try {
        await addRow({ artifactId, values });
        setDraft(blankEntry(fields));
        toast.success("Added.");
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't add it. Try again."));
      } finally {
        setSaving(false);
      }
    },
    [addRow, artifactId, draft, fields]
  );
  return (
    <form
      aria-label="New entry"
      className="bg-card flex flex-col gap-3.5 rounded-xl border p-4"
      onSubmit={onSubmit}
    >
      {note ? <p className="text-fg-2 text-sm">{note}</p> : null}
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
      <Button className="self-start" disabled={saving} size="lg" type="submit">
        <Icon icon={Tick02Icon} />
        {submitLabel ?? "Add entry"}
      </Button>
    </form>
  );
};

const EntryRow = ({
  entry,
  fields,
}: {
  entry: ArtifactEntry;
  fields: ArtifactField[];
}) => {
  const deleteRow = useMutation(api.artifacts.deleteRow);
  const onDelete = useCallback(async () => {
    try {
      await deleteRow({ rowId: entry._id });
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't remove it."));
    }
  }, [deleteRow, entry._id]);
  return (
    <tr className="group/entry hover:bg-surface-2">
      {fields.map((field) => (
        <td
          className="border-divider h-9 max-w-[220px] truncate border-b px-2.5"
          key={field.key}
        >
          {shownCell(field, entry.values[field.key])}
        </td>
      ))}
      <td className="border-divider text-fg-3 h-9 border-b px-2.5 text-xs whitespace-nowrap">
        {formatClock(entry.createdAt)}
      </td>
      <td className="border-divider h-9 w-9 border-b pr-1">
        <Button
          aria-label="Remove this entry"
          className="opacity-0 group-hover/entry:opacity-100 focus-visible:opacity-100"
          onClick={onDelete}
          size="icon-sm"
          variant="destructive-ghost"
        >
          <Icon icon={Delete02Icon} />
        </Button>
      </td>
    </tr>
  );
};

const Totals = ({
  entries,
  fields,
}: {
  entries: ArtifactEntry[];
  fields: ArtifactField[];
}) => {
  const lines = useMemo(() => {
    const totals = totalsOf(
      fields,
      entries.map((entry) => entry.values)
    );
    return fields.flatMap((field) => {
      const sum = totals.sums[field.key];
      if (sum !== undefined) {
        return [`${field.label}: ${shownCell(field, sum)}`];
      }
      const yes = totals.yes[field.key];
      return yes === undefined
        ? []
        : [`${field.label}: ${yes} of ${entries.length}`];
    });
  }, [entries, fields]);
  if (lines.length === 0) {
    return null;
  }
  return (
    <p className="text-fg-2 text-sm">Total so far · {lines.join(" · ")}</p>
  );
};

const Entries = ({
  artifactId,
  fields,
}: {
  artifactId: Id<"artifacts">;
  fields: ArtifactField[];
}) => {
  const { results, status, loadMore } = useEntries(artifactId);
  const more = useCallback(() => loadMore(30), [loadMore]);
  if (status === "LoadingFirstPage") {
    return null;
  }
  if (results.length === 0) {
    return (
      <p className="text-fg-3 text-sm">
        Nothing added yet. Your first entry shows up here.
      </p>
    );
  }
  return (
    <section aria-label="Entries" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h3 className="text-base font-semibold">Entries</h3>
        <span className="text-fg-3 text-xs">{results.length}</span>
      </div>
      <Totals entries={results} fields={fields} />
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              {fields.map((field) => (
                <th
                  className="border-divider bg-background text-fg-2 h-[34px] border-b px-2.5 text-left text-xs font-medium whitespace-nowrap"
                  key={field.key}
                  scope="col"
                >
                  {field.label}
                </th>
              ))}
              <th
                className="border-divider bg-background text-fg-2 h-[34px] border-b px-2.5 text-left text-xs font-medium"
                scope="col"
              >
                Added
              </th>
              <th className="border-divider bg-background border-b" scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {results.map((entry) => (
              <EntryRow entry={entry} fields={fields} key={entry._id} />
            ))}
          </tbody>
        </table>
      </div>
      {status === "CanLoadMore" ? (
        <Button className="self-start" onClick={more} size="sm" variant="ghost">
          Show older entries
        </Button>
      ) : null}
    </section>
  );
};

export const FormView = ({
  artifactId,
  fields,
  note,
  submitLabel,
}: {
  artifactId: Id<"artifacts">;
  fields: ArtifactField[];
  note?: string;
  submitLabel?: string;
}) => (
  <div className="flex flex-col gap-5">
    <EntryForm
      artifactId={artifactId}
      fields={fields}
      // A new set of fields (a new version) starts a fresh draft.
      key={fields.map((field) => field.key).join("|")}
      {...(note ? { note } : {})}
      {...(submitLabel ? { submitLabel } : {})}
    />
    <Entries artifactId={artifactId} fields={fields} />
  </div>
);
