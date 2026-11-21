import { cn } from "cn";
import { useCallback } from "react";
import { SourceGlyph } from "#/components/signals/signal-parts.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import type {
  SignalFilters as Filters,
  Severity,
  SignalSourceKind,
  SignalStatus,
} from "#/lib/signals.ts";
import {
  severities,
  severityLabel,
  signalStatuses,
  sourceLabel,
  statusLabel,
} from "#/lib/signals.ts";

const ANY = "all";

const isStatus = (value: string): value is SignalStatus =>
  signalStatuses.some((status) => status === value);
const isSeverity = (value: string): value is Severity =>
  severities.some((severity) => severity === value);

const SourceChip = ({
  kind,
  pressed,
  onToggle,
}: {
  kind: SignalSourceKind;
  onToggle: (kind: SignalSourceKind) => void;
  pressed: boolean;
}) => {
  const toggle = useCallback(() => onToggle(kind), [onToggle, kind]);
  return (
    <button
      aria-pressed={pressed}
      className={cn(
        "inline-flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]",
        pressed
          ? "border-brand-line bg-brand-soft text-foreground"
          : "text-fg-2 hover:bg-surface-2 hover:text-foreground"
      )}
      onClick={toggle}
      type="button"
    >
      <SourceGlyph kind={kind} size={12} />
      {sourceLabel(kind)}
    </button>
  );
};

interface SignalFiltersProps {
  filters: Filters;
  /** Source kinds that have a configured source (the chips shown). */
  kinds: readonly SignalSourceKind[];
  onChange: (next: Filters) => void;
}

/** Source chips (single-select) plus status and severity selects. */
export const SignalFilters = ({
  filters,
  kinds,
  onChange,
}: SignalFiltersProps) => {
  const toggleSource = useCallback(
    (kind: SignalSourceKind) =>
      onChange({
        ...filters,
        source: filters.source === kind ? undefined : kind,
      }),
    [filters, onChange]
  );
  const changeStatus = useCallback(
    (value: string) =>
      onChange({ ...filters, status: isStatus(value) ? value : undefined }),
    [filters, onChange]
  );
  const changeSeverity = useCallback(
    (value: string) =>
      onChange({ ...filters, severity: isSeverity(value) ? value : undefined }),
    [filters, onChange]
  );

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {kinds.length > 1 ? (
        <fieldset className="flex flex-wrap items-center gap-1 border-0 p-0">
          <legend className="sr-only">Source</legend>
          {kinds.map((kind) => (
            <SourceChip
              key={kind}
              kind={kind}
              onToggle={toggleSource}
              pressed={filters.source === kind}
            />
          ))}
        </fieldset>
      ) : null}
      <div className="nav:ml-auto flex gap-2">
        <Select onValueChange={changeStatus} value={filters.status ?? ANY}>
          <SelectTrigger aria-label="Status" size="sm">
            <SelectValue>
              {filters.status ? statusLabel[filters.status] : "Any status"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any status</SelectItem>
            {signalStatuses.map((status) => (
              <SelectItem key={status} value={status}>
                {statusLabel[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select onValueChange={changeSeverity} value={filters.severity ?? ANY}>
          <SelectTrigger aria-label="Severity" size="sm">
            <SelectValue>
              {filters.severity
                ? severityLabel[filters.severity]
                : "Any severity"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any severity</SelectItem>
            {severities.map((level) => (
              <SelectItem key={level} value={level}>
                {severityLabel[level]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
};
