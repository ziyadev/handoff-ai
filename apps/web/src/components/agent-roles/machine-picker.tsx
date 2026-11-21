import type { ContainerSize } from "@handoff/backend/convex/containerSizes";
import {
  CONTAINER_SIZE_SPECS,
  CONTAINER_SIZES,
} from "@handoff/backend/convex/containerSizes";
import { cn } from "cn";
import { useCallback, useId } from "react";

const MachineOption = ({
  size,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  name: string;
  onSelect: (size: ContainerSize) => void;
  size: ContainerSize;
}) => {
  const select = useCallback(() => onSelect(size), [size, onSelect]);
  const spec = CONTAINER_SIZE_SPECS[size];
  return (
    <label
      className={cn(
        "flex cursor-pointer flex-col gap-0.5 rounded-lg border p-2.5 transition-colors sm:flex-row sm:items-baseline sm:gap-3",
        "has-[:disabled]:cursor-default has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:bg-surface-2 hover:border-border-strong has-[:disabled]:hover:bg-transparent"
      )}
    >
      <input
        checked={checked}
        className="sr-only"
        name={name}
        onChange={select}
        type="radio"
        value={size}
      />
      <span className="w-24 shrink-0 text-sm font-medium">{spec.label}</span>
      <span className="text-fg-2 tabular text-xs">
        {spec.vcpu} · {spec.memory} RAM
      </span>
      <span className="text-fg-3 text-xs sm:ml-auto">{spec.hint}</span>
    </label>
  );
};

/** Radio list of Cloudflare Container sizes a role's sessions run on. */
export const MachinePicker = ({
  value,
  onChange,
  describedBy,
}: {
  describedBy?: string;
  onChange: (size: ContainerSize) => void;
  value: ContainerSize;
}) => {
  const name = useId();
  return (
    <fieldset
      aria-describedby={describedBy}
      className="grid gap-2 border-0 p-0"
    >
      <legend className="sr-only">Machine size</legend>
      {CONTAINER_SIZES.map((size) => (
        <MachineOption
          checked={value === size}
          key={size}
          name={name}
          onSelect={onChange}
          size={size}
        />
      ))}
    </fieldset>
  );
};
