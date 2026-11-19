import { useNavigate } from "@tanstack/react-router";
import { MoonIcon, SunIcon } from "lucide-react";
import { useCallback } from "react";
import type { NavItem } from "#/components/nav-items.ts";
import {
  footerNav,
  notBuiltYet,
  primaryNav,
  workspaceNav,
} from "#/components/nav-items.ts";
import {
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "#/components/ui/command.tsx";
import { useTheme } from "#/lib/theme.ts";

const paletteNav = [...primaryNav, ...workspaceNav, ...footerNav];

const NavCommand = ({
  item,
  onDone,
}: {
  item: NavItem;
  onDone: () => void;
}) => {
  const navigate = useNavigate();
  const handleSelect = useCallback(() => {
    onDone();
    if (item.to) {
      navigate({ to: item.to });
    } else {
      notBuiltYet(item.label);
    }
  }, [item, navigate, onDone]);

  return (
    <CommandItem onSelect={handleSelect}>
      <item.icon />
      {item.label}
    </CommandItem>
  );
};

interface CommandPaletteProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

// DESIGN.md 5.14. Opened from the top bar trigger or Cmd/Ctrl+K.
export const CommandPalette = ({ open, onOpenChange }: CommandPaletteProps) => {
  const { theme, toggleTheme } = useTheme();
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const handleToggleTheme = useCallback(() => {
    close();
    toggleTheme();
  }, [close, toggleTheme]);

  return (
    <CommandDialog onOpenChange={onOpenChange} open={open}>
      <CommandInput placeholder="Type a command or search…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup heading="Suggestions">
          <CommandItem onSelect={handleToggleTheme}>
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
            {theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Navigation">
          {paletteNav.map((item) => (
            <NavCommand item={item} key={item.label} onDone={close} />
          ))}
        </CommandGroup>
      </CommandList>
      <CommandFooter>
        <span>↑↓ navigate</span>
        <span>↵ select</span>
        <span>Esc close</span>
      </CommandFooter>
    </CommandDialog>
  );
};
