import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Command as CommandPrimitive } from "cmdk";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "#/components/ui/command.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";

export interface PickerOption {
  icon: ReactNode;
  id: string;
  label: string;
  /** Right-aligned meta (run count). */
  meta?: string;
}

export interface PickerGroup {
  heading?: string;
  id: string;
  options: PickerOption[];
}

/** A command under the options (e.g. "Add a folder…"), shown while searching too. */
export interface PickerAction {
  icon: ReactNode;
  label: string;
  onSelect: () => void;
}

interface EntityPickerProps {
  action?: PickerAction;
  /** Pill content when nothing is selected. */
  emptyLabel: string;
  groups: PickerGroup[];
  label: string;
  onChange: (id: string) => void;
  searchPlaceholder: string;
  value: string;
}

// DESIGN.md 5.2 pill button + 5.12 popover with a borderless search: a combobox
// for the composer's project and agent. Esc closes it and returns focus.
export const EntityPicker = ({
  action,
  emptyLabel,
  groups,
  label,
  onChange,
  searchPlaceholder,
  value,
}: EntityPickerProps) => {
  const [open, setOpen] = useState(false);
  const selected = groups
    .flatMap((group) => group.options)
    .find((option) => option.id === value);

  const choose = useCallback(
    (id: string) => () => {
      onChange(id);
      setOpen(false);
    },
    [onChange]
  );

  const runAction = useCallback(() => {
    setOpen(false);
    action?.onSelect();
  }, [action]);

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label={`${label}: ${selected?.label ?? emptyLabel}`}
          className={cn(
            "hover:bg-surface-2 data-[state=open]:bg-surface-2 inline-flex h-6.5 max-w-[240px] min-w-0 items-center gap-1.5 rounded-md px-[7px] text-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)] max-sm:max-w-[150px]",
            selected ? "text-foreground" : "text-fg-3"
          )}
          type="button"
        >
          {selected?.icon}
          <span className="truncate">{selected?.label ?? emptyLabel}</span>
          <Icon className="text-fg-4 size-3 shrink-0" icon={ArrowDown01Icon} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[280px] p-0">
        <Command className="rounded-xl">
          <div className="border-divider border-b p-2">
            <CommandPrimitive.Input
              className="placeholder:text-fg-3 h-6 w-full bg-transparent px-1 text-base outline-hidden"
              placeholder={searchPlaceholder}
            />
          </div>
          <CommandList className="p-1">
            <CommandEmpty>No matches.</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup heading={group.heading} key={group.id}>
                {group.options.map((option) => (
                  <CommandItem
                    className="h-7.5 gap-[9px] px-2"
                    key={option.id}
                    onSelect={choose(option.id)}
                    value={`${option.label} ${group.heading ?? ""}`}
                  >
                    {option.icon}
                    <span className="truncate">{option.label}</span>
                    <span className="text-fg-3 ml-auto flex items-center gap-2 text-xs tabular-nums">
                      {option.meta}
                      {option.id === value ? (
                        <Icon
                          className="text-primary size-3.5"
                          icon={Tick02Icon}
                        />
                      ) : null}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            {action ? (
              <CommandGroup className="border-divider mt-1 border-t pt-1">
                <CommandItem
                  className="text-fg-2 h-7.5 gap-[9px] px-2"
                  forceMount
                  onSelect={runAction}
                  value={action.label}
                >
                  {action.icon}
                  <span className="truncate">{action.label}</span>
                </CommandItem>
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};
