import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { useCallback } from "react";

export interface FilterTabOption<T extends string> {
  count?: number;
  label: string;
  value: T;
}

interface FilterTabsProps<T extends string> {
  label: string;
  onChange: (value: T) => void;
  options: FilterTabOption<T>[];
  value: T;
}

// DESIGN.md 5.4 view-switcher tabs: underline in foreground, no pill. Built on
// a single-select toggle group so it filters in place (no tab panels).
export const FilterTabs = <T extends string>({
  label,
  options,
  value,
  onChange,
}: FilterTabsProps<T>) => {
  const change = useCallback(
    (next: string) => {
      const match = options.find((option) => option.value === next);
      if (match) {
        onChange(match.value);
      }
    },
    [options, onChange]
  );

  return (
    <ToggleGroupPrimitive.Root
      aria-label={label}
      className="flex scrollbar-none gap-0.5 overflow-x-auto border-b"
      onValueChange={change}
      type="single"
      value={value}
    >
      {options.map((option) => (
        <ToggleGroupPrimitive.Item
          className="text-fg-2 hover:text-foreground data-[state=on]:text-foreground after:bg-foreground relative inline-flex h-9 shrink-0 items-center gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap transition-colors outline-none after:absolute after:right-2 after:bottom-0 after:left-2 after:h-0.5 after:rounded-full after:opacity-0 focus-visible:outline-2 focus-visible:-outline-offset-2 data-[state=on]:after:opacity-100"
          key={option.value}
          value={option.value}
        >
          {option.label}
          {option.count === undefined ? null : (
            <span className="text-fg-3 text-2xs font-medium tabular-nums">
              {option.count}
            </span>
          )}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  );
};
