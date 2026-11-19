import { SearchIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { AppSidebar } from "#/components/app-sidebar.tsx";
import { CommandPalette } from "#/components/command-palette.tsx";
import { ThemeToggle } from "#/components/theme-toggle.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "#/components/ui/sidebar.tsx";

interface AppShellProps {
  children: ReactNode;
  title: string;
}

// DESIGN.md 4.1: 252px sidebar, 46px top bar, scrolling content region.
export const AppShell = ({ title, children }: AppShellProps) => {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const openPalette = useCallback(() => setPaletteOpen(true), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <SidebarProvider className="h-dvh min-h-0">
      <AppSidebar />
      <SidebarInset className="min-h-0 min-w-0">
        <header className="bg-background max-nav:pl-4 relative z-[5] flex h-[46px] shrink-0 items-center gap-1.5 border-b pr-3 pl-6 max-sm:h-[50px]">
          <SidebarTrigger className="nav:hidden -ml-1.5" />
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <span className="text-foreground truncate text-sm font-medium">
              {title}
            </span>
          </nav>
          <button
            aria-label="Open command palette"
            className="bg-sunken text-fg-3 hover:border-border-strong max-wide:hidden flex h-6.5 w-[220px] items-center gap-2 rounded-md border px-2 text-sm transition-colors"
            onClick={openPalette}
            type="button"
          >
            <SearchIcon className="text-fg-4 size-3.5" />
            <span className="flex-1 text-left">Search…</span>
            <kbd>⌘K</kbd>
          </button>
          <Button
            aria-label="Open command palette"
            className="wide:hidden"
            onClick={openPalette}
            size="icon"
            variant="ghost"
          >
            <SearchIcon className="size-4" />
          </Button>
          <ThemeToggle />
        </header>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </SidebarInset>
      <CommandPalette onOpenChange={setPaletteOpen} open={paletteOpen} />
    </SidebarProvider>
  );
};
