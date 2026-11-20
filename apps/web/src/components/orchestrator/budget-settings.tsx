import type { ChangeEvent } from "react";
import { useCallback, useId } from "react";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Progress } from "#/components/ui/progress.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";

const PERCENT = 100;
const WARN_OPTIONS = [50, 70, 80, 90] as const;
const AMBER_AT = 75;
const RED_AT = 95;
const DAYS_LEFT = 10;

const usageTone = (percent: number) => {
  if (percent >= RED_AT) {
    return "bg-red";
  }
  return percent >= AMBER_AT ? "bg-amber" : undefined;
};

const MoneyInput = ({
  id,
  value,
  onChange,
  step,
}: {
  id: string;
  onChange: (value: number) => void;
  step: number;
  value: number;
}) => {
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange(Number(event.target.value)),
    [onChange]
  );
  return (
    <div className="relative w-[140px]">
      <span
        aria-hidden="true"
        className="text-fg-3 absolute top-1/2 left-2.5 -translate-y-1/2 text-sm"
      >
        $
      </span>
      <Input
        className="pl-6 tabular-nums"
        id={id}
        inputMode="decimal"
        min={0}
        onChange={change}
        step={step}
        type="number"
        value={value}
      />
    </div>
  );
};

interface BudgetSettingsProps {
  monthlyCap: number;
  /** Spend so far this month, in USD. */
  monthSpend: number;
  onMonthlyCap: (value: number) => void;
  onPerThreadCap: (value: number) => void;
  onWarnAt: (value: number) => void;
  perThreadCap: number;
  /** "thread" for the lead, "hand-off" for a specialist. */
  unit?: "thread" | "hand-off";
  warnAtPercent: number;
}

export const BudgetSettings = ({
  perThreadCap,
  monthlyCap,
  monthSpend,
  unit = "thread",
  warnAtPercent,
  onPerThreadCap,
  onMonthlyCap,
  onWarnAt,
}: BudgetSettingsProps) => {
  const id = useId();
  const used = monthlyCap > 0 ? (monthSpend / monthlyCap) * PERCENT : 0;
  const percent = Math.min(Math.round(used), PERCENT);
  const changeWarn = useCallback(
    (value: string) => onWarnAt(Number(value)),
    [onWarnAt]
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-sunken rounded-xl border px-3.5 py-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-[22px] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums">
            {formatUsd(monthSpend)}
          </span>
          <span className="text-fg-2 text-sm tabular-nums">
            of {formatUsd(monthlyCap)} this month
          </span>
          <span className="text-fg-3 ml-auto text-xs tabular-nums">
            {percent}% used · resets in {DAYS_LEFT} days
          </span>
        </div>
        <Progress
          aria-label="Monthly budget used"
          className="mt-2.5 h-1.5 rounded-xs"
          indicatorClassName={usageTone(percent)}
          value={percent}
        />
        <p className="text-fg-3 mt-2 text-xs">
          {unit === "thread"
            ? "Includes worker sessions and the orchestrator's own model calls."
            : "Includes its workers and its own model calls. Counts toward the workspace cap."}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-thread`}>
            {unit === "thread" ? "Per-thread cap" : "Per-hand-off cap"}
          </label>
          <MoneyInput
            id={`${id}-thread`}
            onChange={onPerThreadCap}
            step={1}
            value={perThreadCap}
          />
          <p className="text-fg-3 text-xs">
            {unit === "thread"
              ? "All sessions in one thread."
              : "Its workers on one hand-off."}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-month`}>
            Monthly cap
          </label>
          <MoneyInput
            id={`${id}-month`}
            onChange={onMonthlyCap}
            step={100}
            value={monthlyCap}
          />
          <p className="text-fg-3 text-xs">New sessions pause at the cap.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-warn`}>
            Ask a human at
          </label>
          <Select onValueChange={changeWarn} value={String(warnAtPercent)}>
            <SelectTrigger className="w-[140px]" id={`${id}-warn`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {WARN_OPTIONS.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}% of cap
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-fg-3 text-xs">
            {unit === "thread" ? "Of a thread's cap." : "Of a hand-off's cap."}
          </p>
        </div>
      </div>
    </div>
  );
};
