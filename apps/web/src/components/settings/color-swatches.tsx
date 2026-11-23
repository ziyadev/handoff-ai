import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { CSSProperties } from "react";
import { useCallback } from "react";
import { Icon } from "#/components/ui/icon.tsx";

export interface SwatchOption<V extends string> {
  /** CSS background for the swatch (a colour, or a gradient with `ring`). */
  color: string;
  /** Unavailable: rendered dimmed, not selectable; `label` explains why. */
  disabled?: boolean;
  label: string;
  /** Ring colour when selected, if `color` is not a plain colour. */
  ring?: string;
  value: V;
}

interface SwatchProps<V extends string> {
  onSelect: (value: V) => void;
  option: SwatchOption<V>;
  selected: boolean;
  size: number;
}

const Swatch = <V extends string>({
  option,
  selected,
  size,
  onSelect,
}: SwatchProps<V>) => {
  const select = useCallback(
    () => onSelect(option.value),
    [onSelect, option.value]
  );
  return (
    <button
      aria-disabled={option.disabled}
      aria-label={option.label}
      aria-pressed={selected}
      className={cn(
        "focus-visible:outline-ring grid place-items-center rounded-full text-white shadow-[0_0_0_1px_rgba(0,0,0,.08)] transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 [&_svg]:drop-shadow-[0_0_1px_rgba(0,0,0,.6)]",
        option.disabled
          ? "cursor-not-allowed opacity-35"
          : "hover:scale-[1.08]",
        selected && "shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--c)]"
      )}
      onClick={option.disabled ? undefined : select}
      style={
        {
          "--c": option.ring ?? option.color,
          background: option.color,
          width: size,
          height: size,
        } as CSSProperties
      }
      title={option.label}
      type="button"
    >
      {selected ? <Icon className="size-[13px]" icon={Tick02Icon} /> : null}
    </button>
  );
};

interface ColorSwatchesProps<V extends string> {
  label: string;
  onChange: (value: V) => void;
  options: SwatchOption<V>[];
  /** 26px (default) or 22px for workspace / avatar colours. */
  size?: 22 | 26;
  value: V;
}

// DESIGN.md 10.3 swatches: round colour buttons; the selected one gets a
// background-coloured gap ring and a white check.
export const ColorSwatches = <V extends string>({
  label,
  options,
  value,
  onChange,
  size = 26,
}: ColorSwatchesProps<V>) => (
  <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
    <legend className="sr-only">{label}</legend>
    {options.map((option) => (
      <Swatch
        key={option.value}
        onSelect={onChange}
        option={option}
        selected={option.value === value}
        size={size}
      />
    ))}
  </fieldset>
);
