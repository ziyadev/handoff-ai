import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";

const WARN_OPTIONS = [50, 70, 80, 90] as const;
const PERCENT = 100;

/** This UTC month, `YYYY-MM` (monthly caps reset with it). */
const currentMonth = () => new Date().toISOString().slice(0, 7);

/** The first of next month (UTC), e.g. "December 1". */
const nextMonthLabel = () => {
  const now = new Date();
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  );
  return next.toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
};

/**
 * Month-to-date spend of the orchestrator this page shows (its slug is the
 * route param; none while creating one).
 */
const useMonthSpend = () => {
  const params: { orchestratorId?: string } = useParams({ strict: false });
  const slug = params.orchestratorId;
  const [month] = useState(currentMonth);
  return useQuery({
    ...convexQuery(api.orchestratorBudget.monthSpend, {
      slug: slug ?? "",
      month,
    }),
    enabled: slug !== undefined,
  });
};

const SpendSummary = ({
  monthlyCap,
  warnAtPercent,
}: {
  monthlyCap: number;
  warnAtPercent: number;
}) => {
  const { data } = useMonthSpend();
  const spent = data?.spentUsd ?? 0;
  if (spent <= 0) {
    return <span className="text-fg-2 text-sm">No spend yet this month</span>;
  }
  if (monthlyCap <= 0) {
    return (
      <span className="text-fg-2 text-sm tabular-nums">
        {formatUsd(spent)} this month · no cap
      </span>
    );
  }
  const overCap = spent >= monthlyCap;
  const warn = !overCap && spent >= (monthlyCap * warnAtPercent) / PERCENT;
  return (
    <span
      className={cn(
        "text-sm tabular-nums",
        overCap && "text-red",
        warn && "text-amber",
        !(overCap || warn) && "text-fg-2"
      )}
    >
      {formatUsd(spent)} of {formatUsd(monthlyCap)} this month
      {overCap ? ` · paused until ${nextMonthLabel()}` : ""}
    </span>
  );
};

const MoneyInput = ({
  id,
  value,
  onChange,
  step,
  disabled,
  placeholder,
}: {
  disabled: boolean;
  id: string;
  onChange: (value: number) => void;
  placeholder: string;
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
        disabled={disabled}
        id={id}
        inputMode="decimal"
        min={0}
        onChange={change}
        placeholder={placeholder}
        step={step}
        type="number"
        value={value > 0 ? value : ""}
      />
    </div>
  );
};

interface BudgetSettingsProps {
  monthlyCap: number;
  onMonthlyCap: (value: number) => void;
  onPerThreadCap: (value: number) => void;
  onWarnAt: (value: number) => void;
  perThreadCap: number;
  readOnly: boolean;
  /** "thread" for the lead, "hand-off" for a specialist. */
  unit?: "thread" | "hand-off";
  warnAtPercent: number;
}

export const BudgetSettings = ({
  perThreadCap,
  monthlyCap,
  readOnly,
  unit = "thread",
  warnAtPercent,
  onPerThreadCap,
  onMonthlyCap,
  onWarnAt,
}: BudgetSettingsProps) => {
  const id = useId();
  const warnOptions = WARN_OPTIONS.some((option) => option === warnAtPercent)
    ? WARN_OPTIONS
    : [...WARN_OPTIONS, warnAtPercent].sort((a, b) => a - b);
  const changeWarn = useCallback(
    (value: string) => onWarnAt(Number(value)),
    [onWarnAt]
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-sunken rounded-xl border px-3.5 py-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <SpendSummary monthlyCap={monthlyCap} warnAtPercent={warnAtPercent} />
          <span className="text-fg-3 ml-auto text-xs tabular-nums">
            {monthlyCap > 0 ? `Cap ${formatUsd(monthlyCap)} a month` : "No cap"}
          </span>
        </div>
        <p className="text-fg-3 mt-2 text-xs">
          {unit === "thread"
            ? "Includes the worker sessions it delegates and its own model calls. Resets on the 1st (UTC)."
            : "Includes the workers it delegates and its own model calls on hand-offs. Resets on the 1st (UTC)."}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-thread`}>
            {unit === "thread" ? "Per-thread cap" : "Per-hand-off cap"}
          </label>
          <MoneyInput
            disabled={readOnly}
            id={`${id}-thread`}
            onChange={onPerThreadCap}
            placeholder="No cap"
            step={1}
            value={perThreadCap}
          />
          <p className="text-fg-3 text-xs">
            {unit === "thread"
              ? "All sessions in one thread. 0 = no cap."
              : "Its workers on one hand-off. 0 = the thread's budget."}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-month`}>
            Monthly cap
          </label>
          <MoneyInput
            disabled={readOnly}
            id={`${id}-month`}
            onChange={onMonthlyCap}
            placeholder="No cap"
            step={100}
            value={monthlyCap}
          />
          <p className="text-fg-3 text-xs">
            At the cap, no new delegations or worker turns until next month. 0 =
            no cap.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-warn`}>
            Ask a human at
          </label>
          <Select
            disabled={readOnly}
            onValueChange={changeWarn}
            value={String(warnAtPercent)}
          >
            <SelectTrigger className="w-[140px]" id={`${id}-warn`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectGroup>
                {warnOptions.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {option}% of cap
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <p className="text-fg-3 text-xs">
            {unit === "thread"
              ? "Of the thread and monthly caps, while Budget warning is on."
              : "Of the hand-off and monthly caps, while Budget warning is on."}
          </p>
        </div>
      </div>
    </div>
  );
};
