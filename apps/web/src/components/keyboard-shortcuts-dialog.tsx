import { goTargets } from "#/components/nav-items.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Kbd, ShortcutHintsProvider } from "#/components/ui/kbd.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";

interface Shortcut {
  keys: string[];
  label: string;
}

const general: Shortcut[] = [
  { label: "Command palette", keys: ["⌘", "K"] },
  { label: "Search", keys: ["/"] },
  { label: "New thread", keys: ["C"] },
  { label: "Next thread", keys: ["J"] },
  { label: "Previous thread", keys: ["K"] },
  { label: "Reply in the open thread", keys: ["R"] },
  { label: "Next thread, while typing", keys: ["Alt", "↓"] },
  { label: "Previous thread, while typing", keys: ["Alt", "↑"] },
  { label: "Toggle sidebar", keys: ["["] },
  { label: "Toggle thread panel", keys: ["]"] },
  { label: "Keyboard shortcuts", keys: ["?"] },
  { label: "Open user menu", keys: ["⌘", "⇧", "U"] },
];

const sessionWorkspace: Shortcut[] = [
  { label: "Open workspace from a session", keys: ["⌘", "⇧", "E"] },
  { label: "Changes · Files · Terminal · Preview", keys: ["⌘", "1–4"] },
  { label: "Toggle conversation", keys: ["]"] },
];

/** The desktop app's window (lib/desktop-shell.ts). */
const windowKeys: Shortcut[] = [
  { label: "Zoom in", keys: ["⌘", "+"] },
  { label: "Zoom out", keys: ["⌘", "−"] },
  { label: "Actual size", keys: ["⌘", "0"] },
];

/** Windows and Linux spell the Mac modifier symbols out. */
const PC_KEYS: Readonly<Record<string, string>> = {
  "⌘": "Ctrl",
  "⇧": "Shift",
  "⌥": "Alt",
};

/**
 * The keys as this computer labels them. The desktop app knows its OS
 * (`<html data-desktop>`, lib/desktop-shell.ts); the web keeps the Mac
 * symbols.
 */
const keyLabel = (key: string): string => {
  if (!IS_DESKTOP) {
    return key;
  }
  if (document.documentElement.dataset.desktop === "mac") {
    return key === "Alt" ? "⌥" : key;
  }
  return PC_KEYS[key] ?? key;
};

const navigation: Shortcut[] = goTargets.map((item) => ({
  label: item.label,
  keys: ["G", item.goKey?.toUpperCase() ?? ""],
}));

const ShortcutRows = ({ title, rows }: { title: string; rows: Shortcut[] }) => (
  <section className="flex flex-col">
    <h3 className="text-2xs text-fg-3 pb-1 font-semibold tracking-[0.06em] uppercase">
      {title}
    </h3>
    <ul className="flex flex-col">
      {rows.map((row) => (
        <li
          className="border-divider flex min-h-7.5 items-center gap-3 border-t text-sm first:border-t-0"
          key={row.label}
        >
          <span className="text-fg-2 flex-1">{row.label}</span>
          <span className="flex gap-1">
            {row.keys.map((key, index) => (
              // `G G` repeats a key.
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list.
              <Kbd key={`${index}-${key}`}>{keyLabel(key)}</Kbd>
            ))}
          </span>
        </li>
      ))}
    </ul>
  </section>
);

interface KeyboardShortcutsDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

// DESIGN.md 5.15 dialog listing the shortcuts from 8.3 / 8.4.
export const KeyboardShortcutsDialog = ({
  open,
  onOpenChange,
}: KeyboardShortcutsDialogProps) => (
  <Dialog onOpenChange={onOpenChange} open={open}>
    <DialogContent className="max-w-[min(560px,calc(100%-2rem))]">
      <ShortcutHintsProvider visible>
        <DialogHeader className="text-left">
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Press <Kbd>G</Kbd> then a letter to jump between pages.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 overflow-y-auto sm:grid-cols-2">
          <ShortcutRows rows={general} title="General" />
          <ShortcutRows rows={navigation} title="Go to" />
          <ShortcutRows rows={sessionWorkspace} title="Session workspace" />
          {IS_DESKTOP ? (
            <ShortcutRows rows={windowKeys} title="Window" />
          ) : null}
        </div>
      </ShortcutHintsProvider>
    </DialogContent>
  </Dialog>
);
