import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Command as CommandPrimitive } from "cmdk";
import { cn } from "cn";
import { useCallback, useMemo, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandItem,
  CommandList,
} from "#/components/ui/command.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";

// IANA timezone picker (DESIGN.md 5.12 popover + search): every zone this
// browser knows, with its current UTC offset to search by ("GMT+1").

const UTC = "UTC";

const allZones = (): string[] => {
  const zones = Intl.supportedValuesOf("timeZone");
  return zones.includes(UTC) ? zones : [UTC, ...zones];
};

/** "GMT+1" for `timeZone` right now ("" if the runtime can't say). */
const offsetLabel = (timeZone: string, now: Date): string => {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    return parts.find((part) => part.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
};

const ZoneItem = ({
  zone,
  offset,
  selected,
  onPick,
}: {
  offset: string;
  onPick: (zone: string) => void;
  selected: boolean;
  zone: string;
}) => {
  const pick = useCallback(() => onPick(zone), [onPick, zone]);
  return (
    <CommandItem
      className="h-7.5 gap-[9px] px-2"
      keywords={[offset, zone.replaceAll("_", " ")]}
      onSelect={pick}
      value={zone}
    >
      <span className="min-w-0 flex-1 truncate">{zone}</span>
      <span className="text-fg-3 text-xs tabular-nums">{offset}</span>
      <Icon
        className={cn("text-primary size-3.5", selected ? null : "invisible")}
        icon={Tick02Icon}
      />
    </CommandItem>
  );
};

/** The searchable list; mounted only while the popover is open. */
const ZoneList = ({
  value,
  onPick,
}: {
  onPick: (zone: string) => void;
  value: string;
}) => {
  const zones = useMemo(() => {
    const now = new Date();
    return allZones().map((zone) => ({ zone, offset: offsetLabel(zone, now) }));
  }, []);
  return (
    <Command className="bg-transparent">
      <div className="border-divider -mx-1 -mt-1 mb-1 border-b p-2">
        <CommandPrimitive.Input
          aria-label="Search timezones"
          autoFocus
          className="placeholder:text-fg-3 h-6 w-full bg-transparent text-base outline-none"
          placeholder="Search timezones…"
        />
      </div>
      <CommandList className="max-h-[280px] p-0">
        <CommandEmpty>No timezone matches.</CommandEmpty>
        {zones.map(({ zone, offset }) => (
          <ZoneItem
            key={zone}
            offset={offset}
            onPick={onPick}
            selected={zone === value}
            zone={zone}
          />
        ))}
      </CommandList>
    </Command>
  );
};

/** Popover + Command over `Intl.supportedValuesOf("timeZone")`. */
export const TimezoneCombobox = ({
  id,
  value,
  onChange,
  invalid = false,
}: {
  id?: string;
  invalid?: boolean;
  onChange: (zone: string) => void;
  value: string;
}) => {
  const [open, setOpen] = useState(false);
  const pick = useCallback(
    (zone: string) => {
      onChange(zone);
      setOpen(false);
    },
    [onChange]
  );
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          className="border-input bg-background text-foreground focus-visible:border-ring data-[state=open]:border-ring aria-invalid:border-red flex h-7.5 w-full items-center justify-between gap-2 rounded-md border px-2.5 text-base transition-[border-color,box-shadow] outline-none hover:border-[color-mix(in_srgb,var(--border-strong)_60%,var(--fg-3))] focus-visible:shadow-[0_0_0_3px_var(--brand-soft)] data-[state=open]:shadow-[0_0_0_3px_var(--brand-soft)]"
          id={id}
          role="combobox"
          type="button"
        >
          <span className="truncate">{value || "Pick a timezone"}</span>
          <Icon className="text-fg-4 size-3 shrink-0" icon={ArrowDown01Icon} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(320px,calc(100vw-32px))] overflow-hidden"
      >
        <ZoneList onPick={pick} value={value} />
      </PopoverContent>
    </Popover>
  );
};
