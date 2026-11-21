import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import { HandIcon, LightbulbIcon, ZapIcon } from "lucide-react";
import { useCallback, useId } from "react";
import type { Autonomy } from "#/lib/team-types.ts";
import { autonomyInfo, autonomyLevels } from "#/lib/team-types.ts";

const autonomyIcon: Record<Autonomy, LucideIcon> = {
  suggest: LightbulbIcon,
  ask: HandIcon,
  autonomous: ZapIcon,
};

const AutonomyCard = ({
  level,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  level: Autonomy;
  name: string;
  onSelect: (level: Autonomy) => void;
}) => {
  const select = useCallback(() => onSelect(level), [level, onSelect]);
  const info = autonomyInfo[level];
  const Icon = autonomyIcon[level];
  return (
    <label
      className={cn(
        "relative flex cursor-pointer flex-col gap-1.5 rounded-xl border p-3 transition-colors",
        "has-[:disabled]:pointer-events-none has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:bg-surface-2 hover:border-border-strong"
      )}
    >
      <span className="flex items-center gap-2">
        <Icon aria-hidden="true" className="text-fg-2 size-3.5" />
        <span className="flex-1 text-base font-medium">{info.label}</span>
        <span
          aria-hidden="true"
          className={cn(
            "grid size-[15px] place-items-center rounded-full border-[1.5px]",
            checked ? "border-primary" : "border-border-strong"
          )}
        >
          {checked ? (
            <span className="bg-primary size-[7px] rounded-full" />
          ) : null}
        </span>
        <input
          checked={checked}
          className="sr-only"
          name={name}
          onChange={select}
          type="radio"
          value={level}
        />
      </span>
      <span className="text-fg-2 text-sm leading-normal">
        {info.description}
      </span>
      <span className="text-fg-3 mt-auto pt-1 text-xs leading-normal">
        {info.example}
      </span>
    </label>
  );
};

export const AutonomyPicker = ({
  value,
  onChange,
  readOnly = false,
}: {
  onChange: (value: Autonomy) => void;
  readOnly?: boolean;
  value: Autonomy;
}) => {
  const name = useId();
  return (
    <fieldset
      className="grid gap-2.5 border-0 p-0 md:grid-cols-3"
      disabled={readOnly}
    >
      <legend className="sr-only">Autonomy</legend>
      {autonomyLevels.map((level) => (
        <AutonomyCard
          checked={value === level}
          key={level}
          level={level}
          name={name}
          onSelect={onChange}
        />
      ))}
    </fieldset>
  );
};
