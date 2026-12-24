import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import type { ChangeEvent } from "react";
import { useCallback } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { severities, severityLabel } from "#/lib/signals.ts";
import type {
  MatchClause,
  MatchField,
  MatchOp,
  RuleMatch,
} from "#/lib/team-types.ts";
import {
  clauseText,
  MAX_MATCH_CLAUSES,
  matchFieldLabel,
  matchFields,
  matchOpLabel,
  matchOpsFor,
} from "#/lib/team-types.ts";

// The machine-checkable side of a routing rule (`match: { all: Clause[] }`):
// every condition must hold. Rules without conditions never match on their
// own; they're left for the orchestrator to judge. See docs/signals-design.md.

/** A condition being edited: the value is always text until saved. */
export interface ClauseDraft {
  field: MatchField;
  /** Attribute name (`field: "attr"` only). */
  key: string;
  op: MatchOp;
  /** Stable React key. */
  rowKey: string;
  value: string;
}

let nextRowKey = 0;
const rowKey = () => {
  nextRowKey += 1;
  return `clause-${nextRowKey}`;
};

const NUMERIC_FIELDS = new Set<MatchField>(["occurrences"]);
const LIST_SEPARATOR = /\s*,\s*/u;

const isField = (value: string): value is MatchField =>
  matchFields.some((field) => field === value);
const isOp = (value: string): value is MatchOp =>
  Object.hasOwn(matchOpLabel, value);

const valueText = (value: MatchClause["value"]): string => {
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  return value === undefined ? "" : String(value);
};

export const clauseDrafts = (match: RuleMatch | undefined): ClauseDraft[] =>
  (match?.all ?? []).map((clause) => ({
    rowKey: rowKey(),
    field: clause.field,
    key: clause.key ?? "",
    op: clause.op,
    value: valueText(clause.value),
  }));

const isNumericOp = (op: MatchOp) => op === "gte" || op === "lte";

const toValue = (
  draft: ClauseDraft
): { error: string } | { value: MatchClause["value"] } => {
  const text = draft.value.trim();
  if (draft.op === "exists") {
    return { value: undefined };
  }
  if (!text) {
    return { error: `Give "${matchFieldLabel[draft.field]}" a value` };
  }
  if (draft.op === "in") {
    return { value: text.split(LIST_SEPARATOR).filter(Boolean) };
  }
  const numeric =
    NUMERIC_FIELDS.has(draft.field) ||
    (draft.field === "attr" && isNumericOp(draft.op));
  if (numeric) {
    const number = Number(text);
    return Number.isFinite(number)
      ? { value: number }
      : { error: `"${matchFieldLabel[draft.field]}" needs a number` };
  }
  return { value: text };
};

/** The drafts as a `match`, or the first problem. No drafts = no `match`. */
export const matchFromDrafts = (
  drafts: readonly ClauseDraft[]
): { error: string } | { match: RuleMatch | undefined } => {
  if (drafts.length === 0) {
    return { match: undefined };
  }
  const all: MatchClause[] = [];
  for (const draft of drafts) {
    if (draft.field === "attr" && !draft.key.trim()) {
      return { error: "Name the attribute to check" };
    }
    const result = toValue(draft);
    if ("error" in result) {
      return result;
    }
    all.push({
      field: draft.field,
      op: draft.op,
      ...(draft.field === "attr" ? { key: draft.key.trim() } : {}),
      ...(result.value === undefined ? {} : { value: result.value }),
    });
  }
  return { match: { all } };
};

const placeholderFor = (draft: ClauseDraft): string => {
  if (draft.op === "in") {
    return "a, b, c";
  }
  if (draft.field === "occurrences" || isNumericOp(draft.op)) {
    return "10";
  }
  if (draft.field === "kind") {
    return "error";
  }
  if (draft.field === "environment") {
    return "production";
  }
  return "Value";
};

const ClauseValue = ({
  draft,
  onValue,
}: {
  draft: ClauseDraft;
  onValue: (value: string) => void;
}) => {
  const onText = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onValue(event.target.value),
    [onValue]
  );
  if (draft.op === "exists") {
    return null;
  }
  if (draft.field === "severity" && draft.op !== "in") {
    return (
      <Select onValueChange={onValue} value={draft.value}>
        <SelectTrigger aria-label="Severity" className="w-[120px]" size="sm">
          <SelectValue placeholder="Severity" />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectGroup>
            {severities.map((level) => (
              <SelectItem key={level} value={level}>
                {severityLabel[level]}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    );
  }
  return (
    <Input
      aria-label="Value"
      className="h-6.5 min-w-0 flex-1 basis-[120px] text-sm"
      inputMode={
        draft.field === "occurrences" || isNumericOp(draft.op)
          ? "numeric"
          : undefined
      }
      maxLength={300}
      onChange={onText}
      placeholder={placeholderFor(draft)}
      value={draft.value}
    />
  );
};

const ClauseRow = ({
  draft,
  onChange,
  onRemove,
}: {
  draft: ClauseDraft;
  onChange: (next: ClauseDraft) => void;
  onRemove: (rowKey: string) => void;
}) => {
  const onField = useCallback(
    (value: string) => {
      if (!isField(value)) {
        return;
      }
      const ops = matchOpsFor[value];
      onChange({
        ...draft,
        field: value,
        op: ops.includes(draft.op) ? draft.op : (ops[0] ?? "eq"),
        value: "",
      });
    },
    [draft, onChange]
  );
  const onOp = useCallback(
    (value: string) => {
      if (isOp(value)) {
        onChange({ ...draft, op: value });
      }
    },
    [draft, onChange]
  );
  const onKey = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange({ ...draft, key: event.target.value }),
    [draft, onChange]
  );
  const onValue = useCallback(
    (value: string) => onChange({ ...draft, value }),
    [draft, onChange]
  );
  const remove = useCallback(
    () => onRemove(draft.rowKey),
    [draft.rowKey, onRemove]
  );
  return (
    <li className="flex flex-wrap items-center gap-1.5">
      <Select onValueChange={onField} value={draft.field}>
        <SelectTrigger aria-label="Field" className="w-[124px]" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectGroup>
            {matchFields.map((field) => (
              <SelectItem key={field} value={field}>
                {matchFieldLabel[field]}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {draft.field === "attr" ? (
        <Input
          aria-label="Attribute name"
          className="h-6.5 w-[110px] font-mono text-xs"
          maxLength={64}
          onChange={onKey}
          placeholder="labels"
          value={draft.key}
        />
      ) : null}
      <Select onValueChange={onOp} value={draft.op}>
        <SelectTrigger aria-label="Operator" className="w-[104px]" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectGroup>
            {matchOpsFor[draft.field].map((op) => (
              <SelectItem key={op} value={op}>
                {matchOpLabel[op]}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <ClauseValue draft={draft} onValue={onValue} />
      <Button
        aria-label={`Remove condition: ${matchFieldLabel[draft.field]}`}
        onClick={remove}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={Cancel01Icon} />
      </Button>
    </li>
  );
};

/** Editable list of conditions (all must hold), at most `MAX_MATCH_CLAUSES`. */
export const RuleConditions = ({
  drafts,
  onChange,
}: {
  drafts: ClauseDraft[];
  onChange: (next: ClauseDraft[]) => void;
}) => {
  const update = useCallback(
    (next: ClauseDraft) =>
      onChange(
        drafts.map((item) => (item.rowKey === next.rowKey ? next : item))
      ),
    [drafts, onChange]
  );
  const remove = useCallback(
    (key: string) => onChange(drafts.filter((item) => item.rowKey !== key)),
    [drafts, onChange]
  );
  const add = useCallback(
    () =>
      onChange([
        ...drafts,
        {
          rowKey: rowKey(),
          field: "severity",
          key: "",
          op: "gte",
          value: "high",
        },
      ]),
    [drafts, onChange]
  );
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-fg-3 text-xs">
        {drafts.length === 0
          ? "No conditions: the orchestrator judges the description above."
          : "Matches when all of these hold:"}
      </p>
      {drafts.length > 0 ? (
        <ul aria-label="Edit conditions" className="flex flex-col gap-1.5">
          {drafts.map((draft) => (
            <ClauseRow
              draft={draft}
              key={draft.rowKey}
              onChange={update}
              onRemove={remove}
            />
          ))}
        </ul>
      ) : null}
      {drafts.length < MAX_MATCH_CLAUSES ? (
        <Button className="self-start" onClick={add} size="sm" variant="ghost">
          <Icon icon={Add01Icon} />
          Add condition
        </Button>
      ) : null}
    </div>
  );
};

/** Read-only chips for a saved rule's conditions. */
export const ConditionChips = ({ match }: { match: RuleMatch | undefined }) => {
  if (!match || match.all.length === 0) {
    return null;
  }
  return (
    <ul aria-label="Conditions" className="flex flex-wrap gap-1">
      {match.all.map((clause) => {
        const text = clauseText(clause);
        return (
          <li
            className="bg-background rounded-pill text-fg-2 inline-flex h-5 items-center border px-1.5 font-mono text-[12px]"
            key={text}
          >
            {text}
          </li>
        );
      })}
    </ul>
  );
};
