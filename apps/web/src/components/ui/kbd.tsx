import { cn } from "cn";
import { createContext, useContext } from "react";

// Keyboard shortcut hints can be switched off (Settings > Preferences). Every
// Kbd / KbdGroup reads this context, so hiding them needs no per-call-site
// checks. The app shell provides the user's choice; the keyboard shortcuts
// dialog re-enables hints for its own subtree since it exists to list them.
const ShortcutHintsContext = createContext(true);

function ShortcutHintsProvider({
  visible,
  children,
}: {
  children: React.ReactNode;
  visible: boolean;
}) {
  return (
    <ShortcutHintsContext.Provider value={visible}>
      {children}
    </ShortcutHintsContext.Provider>
  );
}

const useShortcutHintsVisible = () => useContext(ShortcutHintsContext);

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  const visible = useShortcutHintsVisible();
  if (!visible) {
    return null;
  }
  return (
    <kbd
      className={cn(
        // Base look (18px, mono 11px, 1.5px bottom border) comes from the `kbd` rule in styles.css (DESIGN.md 2.2).
        "pointer-events-none w-fit gap-1 select-none",
        "[&_svg:not([class*='size-'])]:size-3",
        "[[data-slot=tooltip-content]_&]:bg-background/20 [[data-slot=tooltip-content]_&]:text-background dark:[[data-slot=tooltip-content]_&]:bg-background/10",
        className
      )}
      data-slot="kbd"
      {...props}
    />
  );
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  const visible = useShortcutHintsVisible();
  if (!visible) {
    return null;
  }
  return (
    <kbd
      className={cn("inline-flex items-center gap-1", className)}
      data-slot="kbd-group"
      {...props}
    />
  );
}

export { Kbd, KbdGroup, ShortcutHintsProvider, useShortcutHintsVisible };
