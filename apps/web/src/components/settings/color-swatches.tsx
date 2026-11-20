import { cn } from "cn";
import { CheckIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { useCallback } from "react";

export interface SwatchOption<V extends string> {
  /** CSS colour for the swatch. */
  color: string;
  label: string;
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
      aria-label={option.label}
      aria-pressed={selected}
      className={cn(
        "focus-visible:outline-ring grid place-items-center rounded-full bg-[var(--c)] text-white shadow-[0_0_0_1px_rgba(0,0,0,.08)] transition-transform hover:scale-[1.08] focus-visible:outline-2 focus-visible:outline-offset-2",
        selected && "shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--c)]"
      )}
      onClick={select}
      style={
        { "--c": option.color, width: size, height: size } as CSSProperties
      }
      title={option.label}
      type="button"
    >
      {selected ? <CheckIcon className="size-[13px]" /> : null}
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
