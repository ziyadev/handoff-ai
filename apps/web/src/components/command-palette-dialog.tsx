import { useCallback } from "react";
import type { PaletteItem } from "#/components/command-palette.tsx";
import {
  PaletteItemHint,
  PaletteItemIcon,
  usePaletteGroups,
} from "#/components/command-palette.tsx";
import {
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "#/components/ui/command.tsx";

interface CommandPaletteProps {
  onNewThread: () => void;
  onOpenChange: (open: boolean) => void;
  onOpenShortcuts: () => void;
  open: boolean;
}

// DESIGN.md 5.14 + 8.7. Opened from the top bar trigger, `/` or Cmd/Ctrl+K.
export const CommandPalette = ({
  open,
  onOpenChange,
  onOpenShortcuts,
  onNewThread,
}: CommandPaletteProps) => {
  const groups = usePaletteGroups({ onNewThread, onOpenShortcuts });

  const select = useCallback(
    (item: PaletteItem) => () => {
      onOpenChange(false);
      item.run();
    },
    [onOpenChange]
  );

  return (
    <CommandDialog onOpenChange={onOpenChange} open={open}>
      <CommandInput placeholder="Type a command or search…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup heading={group.heading} key={group.id}>
            {group.items.map((item) => (
              <CommandItem
                key={item.id}
                onSelect={select(item)}
                value={`${item.label} ${item.search ?? ""}`}
              >
                <PaletteItemIcon item={item} />
                <span className="truncate">{item.label}</span>
                <PaletteItemHint item={item} />
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <CommandFooter>
        <span>↑↓ navigate</span>
        <span>↵ select</span>
        <span>Esc close</span>
      </CommandFooter>
    </CommandDialog>
  );
};
