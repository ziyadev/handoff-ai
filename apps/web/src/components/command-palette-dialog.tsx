import { defaultFilter } from "cmdk";
import { useCallback, useState } from "react";
import type { PaletteItem } from "#/components/command-palette.tsx";
import {
  PaletteItemHint,
  PaletteItemIcon,
  PaletteItemLabel,
  THREAD_ITEM_PREFIX,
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

/** Below any thread, which the search has already matched by its title. */
const COMMAND_WEIGHT = 0.9;

/** Threads first, then commands by how well they match. */
const threadsFirst = (value: string, text: string, keywords?: string[]) =>
  value.startsWith(THREAD_ITEM_PREFIX)
    ? 1
    : defaultFilter(value, text, keywords) * COMMAND_WEIGHT;

const searchValue = (item: PaletteItem) =>
  item.id.startsWith(THREAD_ITEM_PREFIX)
    ? item.id
    : `${item.label} ${item.search ?? ""}`;

/** Mounted while the palette is open, so it starts empty every time. */
const PaletteBody = ({
  onOpenChange,
  onOpenShortcuts,
  onNewThread,
}: Omit<CommandPaletteProps, "open">) => {
  const [text, setText] = useState("");
  const groups = usePaletteGroups({ onNewThread, onOpenShortcuts, text });

  const select = useCallback(
    (item: PaletteItem) => () => {
      onOpenChange(false);
      item.run();
    },
    [onOpenChange]
  );

  return (
    <>
      <CommandInput
        onValueChange={setText}
        placeholder="Find a task, an agent, something said, or run a command…"
        value={text}
      />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        {groups.map((group) =>
          group.items.length > 0 ? (
            <CommandGroup heading={group.heading} key={group.id}>
              {group.items.map((item) => (
                <CommandItem
                  key={item.id}
                  onSelect={select(item)}
                  value={searchValue(item)}
                >
                  <PaletteItemIcon item={item} />
                  <PaletteItemLabel item={item} />
                  <PaletteItemHint item={item} />
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null
        )}
      </CommandList>
      <CommandFooter>
        <span>↑↓ navigate</span>
        <span>↵ select</span>
        <span>Esc close</span>
      </CommandFooter>
    </>
  );
};

// DESIGN.md 5.14 + 8.7. Opened from the top bar trigger, `/` or Cmd/Ctrl+K.
export const CommandPalette = ({ open, ...props }: CommandPaletteProps) => (
  <CommandDialog
    filter={threadsFirst}
    onOpenChange={props.onOpenChange}
    open={open}
  >
    <PaletteBody {...props} />
  </CommandDialog>
);
