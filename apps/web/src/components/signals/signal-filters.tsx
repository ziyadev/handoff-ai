import { cn } from "cn";
import { useCallback } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import type {
  SignalSeverity,
  SignalSource,
  TriageKind,
} from "#/lib/mock-signals.ts";
import { severityLabel, sourceLabel, triageLabel } from "#/lib/mock-signals.ts";

export type DecisionFilter = "all" | TriageKind;
export type SeverityFilter = "all" | SignalSeverity;

const SOURCES = Object.keys(sourceLabel) as SignalSource[];
const DECISIONS = Object.keys(triageLabel) as TriageKind[];
const SEVERITIES = Object.keys(severityLabel) as SignalSeverity[];

const isDecision = (value: string): value is DecisionFilter =>
  value === "all" || DECISIONS.includes(value as TriageKind);
const isSeverity = (value: string): value is SeverityFilter =>
  value === "all" || SEVERITIES.includes(value as SignalSeverity);

const SourceChip = ({
  source,
  pressed,
  onToggle,
}: {
  onToggle: (source: SignalSource) => void;
  pressed: boolean;
  source: SignalSource;
}) => {
  const toggle = useCallback(() => onToggle(source), [onToggle, source]);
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
      <IntegrationIcon name={source} size={12} />
      {sourceLabel[source]}
    </button>
  );
};

interface SignalFiltersProps {
  decision: DecisionFilter;
  onDecision: (value: DecisionFilter) => void;
  onSeverity: (value: SeverityFilter) => void;
  onSources: (update: (current: SignalSource[]) => SignalSource[]) => void;
  severity: SeverityFilter;
  sources: SignalSource[];
}

/** Source chips (multi-select) plus decision and severity selects. */
export const SignalFilters = ({
  decision,
  severity,
  sources,
  onDecision,
  onSeverity,
  onSources,
}: SignalFiltersProps) => {
  const toggleSource = useCallback(
    (source: SignalSource) =>
      onSources((current) =>
        current.includes(source)
          ? current.filter((item) => item !== source)
          : [...current, source]
      ),
    [onSources]
  );
  const changeDecision = useCallback(
    (value: string) => {
      if (isDecision(value)) {
        onDecision(value);
      }
    },
    [onDecision]
  );
  const changeSeverity = useCallback(
    (value: string) => {
      if (isSeverity(value)) {
        onSeverity(value);
      }
    },
    [onSeverity]
  );

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <fieldset className="flex flex-wrap items-center gap-1 border-0 p-0">
        <legend className="sr-only">Source</legend>
        {SOURCES.map((source) => (
          <SourceChip
            key={source}
            onToggle={toggleSource}
            pressed={sources.includes(source)}
            source={source}
          />
        ))}
      </fieldset>
      <div className="nav:ml-auto flex gap-2">
        <Select onValueChange={changeDecision} value={decision}>
          <SelectTrigger aria-label="Triage decision" size="sm">
            <SelectValue>
              {decision === "all" ? "Any decision" : triageLabel[decision]}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any decision</SelectItem>
            {DECISIONS.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {triageLabel[kind]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select onValueChange={changeSeverity} value={severity}>
          <SelectTrigger aria-label="Severity" size="sm">
            <SelectValue>
              {severity === "all" ? "Any severity" : severityLabel[severity]}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any severity</SelectItem>
            {SEVERITIES.map((level) => (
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
