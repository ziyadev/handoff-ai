import { FilterIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useId } from "react";
import { authIcon } from "#/components/integrations/integration-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import type {
  IntegrationAuth,
  IntegrationCategory,
} from "#/lib/integration-types.ts";
import {
  authLabel,
  categoryLabel,
  INTEGRATION_CATEGORIES,
} from "#/lib/integration-types.ts";

export interface IntegrationFilters {
  auth: readonly IntegrationAuth[];
  officialOnly: boolean;
}

export const NO_FILTERS: IntegrationFilters = {
  auth: [],
  officialOnly: false,
};

export const activeFilterCount = (filters: IntegrationFilters) =>
  filters.auth.length + (filters.officialOnly ? 1 : 0);

const AUTHS: readonly IntegrationAuth[] = ["oauth", "api-key", "none"];

const toggle = <T,>(list: readonly T[], value: T): T[] =>
  list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];

const CheckRow = ({
  checked,
  label,
  icon,
  onToggle,
}: {
  checked: boolean;
  icon?: AppIcon;
  label: string;
  onToggle: () => void;
}) => {
  const id = useId();
  return (
    <div className="hover:bg-surface-2 flex min-h-7.5 items-center gap-[9px] rounded-md px-2">
      <Checkbox checked={checked} id={id} onCheckedChange={onToggle} />
      <label
        className="flex flex-1 cursor-pointer items-center gap-2 text-base"
        htmlFor={id}
      >
        {icon ? <Icon className="text-fg-2 size-3.5" icon={icon} /> : null}
        {label}
      </label>
    </div>
  );
};

const GroupLabel = ({ children }: { children: string }) => (
  <p className="text-fg-3 text-2xs px-2 pt-2 pb-1 font-semibold tracking-[0.06em] uppercase">
    {children}
  </p>
);

/** Filter button + popover (DESIGN.md 5.12): auth, publisher. */
export const IntegrationFilterButton = ({
  filters,
  onChange,
}: {
  filters: IntegrationFilters;
  onChange: (next: IntegrationFilters) => void;
}) => {
  const count = activeFilterCount(filters);
  const toggleAuth = (value: IntegrationAuth) => () =>
    onChange({ ...filters, auth: toggle(filters.auth, value) });
  const toggleOfficial = useCallback(
    () => onChange({ ...filters, officialOnly: !filters.officialOnly }),
    [filters, onChange]
  );
  const reset = useCallback(() => onChange(NO_FILTERS), [onChange]);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          className={cn(
            "h-6.5 px-2 text-xs",
            count > 0 && "border-brand-line bg-brand-soft"
          )}
          variant="secondary"
        >
          <Icon icon={FilterIcon} />
          Filter
          {count > 0 ? (
            <span className="text-brand tabular-nums">{count}</span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60">
        <GroupLabel>Authentication</GroupLabel>
        {AUTHS.map((auth) => (
          <CheckRow
            checked={filters.auth.includes(auth)}
            icon={authIcon[auth]}
            key={auth}
            label={authLabel[auth]}
            onToggle={toggleAuth(auth)}
          />
        ))}
        <div className="bg-divider -mx-1 my-1 h-px" />
        <CheckRow
          checked={filters.officialOnly}
          label="Published by the vendor"
          onToggle={toggleOfficial}
        />
        {count > 0 ? (
          <>
            <div className="bg-divider -mx-1 my-1 h-px" />
            <Button
              className="w-full justify-start"
              onClick={reset}
              size="sm"
              variant="ghost"
            >
              Clear filters
            </Button>
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  );
};

/** Horizontal category chips; scrolls sideways on narrow screens. */
export const CategoryChips = ({
  value,
  counts,
  onChange,
}: {
  counts: Readonly<Record<IntegrationCategory, number>>;
  onChange: (next: IntegrationCategory | null) => void;
  value: IntegrationCategory | null;
}) => {
  const choose = (next: IntegrationCategory | null) => () => onChange(next);
  const chip =
    "h-6.5 shrink-0 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]";
  const on = "bg-foreground text-fg-inv border-transparent";
  const off = "text-fg-2 hover:bg-surface-2 hover:text-foreground";
  return (
    <fieldset className="max-nav:-mx-4 max-nav:px-4 -mx-6 flex scrollbar-none gap-1.5 overflow-x-auto border-0 px-6 py-0.5">
      <legend className="sr-only">Category</legend>
      <button
        aria-pressed={value === null}
        className={cn(chip, value === null ? on : off)}
        onClick={choose(null)}
        type="button"
      >
        All
      </button>
      {INTEGRATION_CATEGORIES.filter(
        (category) => counts[category] > 0 || value === category
      ).map((category) => (
        <button
          aria-pressed={value === category}
          className={cn(chip, value === category ? on : off)}
          key={category}
          onClick={choose(value === category ? null : category)}
          type="button"
        >
          {categoryLabel[category]}
          <span
            className={cn(
              "ml-1.5 tabular-nums",
              value === category ? "opacity-70" : "text-fg-3"
            )}
          >
            {counts[category]}
          </span>
        </button>
      ))}
    </fieldset>
  );
};
