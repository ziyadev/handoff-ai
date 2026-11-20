import { cn } from "cn";
import { XIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { useCallback, useEffect, useRef } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import {
  splitPath,
  statusLabel,
  statusTone,
} from "#/components/workspace/files/file-meta.ts";
import type { EditorTab } from "#/components/workspace/files/use-editor-tabs.ts";
import type { ChangeStatus } from "#/lib/mock-workspace.ts";

// The editor tab strip (h-9, mono 12px). The preview tab is italic until it is
// pinned (double click). × shows on hover / focus and always on the active
// tab; middle click closes too. The strip scrolls sideways, never wraps.

const MIDDLE_BUTTON = 1;

interface EditorTabsProps {
  active: string | undefined;
  /** Shortcut hint for the close button tooltip. */
  closeHint: string;
  onClose: (path: string) => void;
  onPin: (path: string) => void;
  onSelect: (path: string) => void;
  statusOf: (path: string) => ChangeStatus | undefined;
  tabs: EditorTab[];
}

interface TabProps {
  active: boolean;
  closeHint: string;
  /** Shown after the name when two open tabs share a file name. */
  hint: string | undefined;
  onClose: (path: string) => void;
  onPin: (path: string) => void;
  onSelect: (path: string) => void;
  status: ChangeStatus | undefined;
  tab: EditorTab;
}

const Tab = ({
  active,
  closeHint,
  hint,
  onClose,
  onPin,
  onSelect,
  status,
  tab,
}: TabProps) => {
  const { name } = splitPath(tab.path);
  const ref = useRef<HTMLLIElement>(null);

  // Keep the active tab in view when it changes (quick open, tree, URL).
  useEffect(() => {
    if (active) {
      ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [active]);

  const select = useCallback(() => onSelect(tab.path), [onSelect, tab.path]);
  const pin = useCallback(() => onPin(tab.path), [onPin, tab.path]);
  const close = useCallback(
    (event: MouseEvent) => {
      event.stopPropagation();
      onClose(tab.path);
    },
    [onClose, tab.path]
  );
  const middleClose = useCallback(
    (event: MouseEvent) => {
      if (event.button === MIDDLE_BUTTON) {
        event.preventDefault();
        onClose(tab.path);
      }
    },
    [onClose, tab.path]
  );

  return (
    <li
      className={cn(
        "group border-divider relative flex h-full max-w-[220px] shrink-0 items-center border-r",
        active
          ? "bg-background text-foreground"
          : "text-fg-2 hover:bg-surface-2 hover:text-foreground"
      )}
      ref={ref}
    >
      <button
        aria-current={active ? "page" : undefined}
        className="flex h-full min-w-0 items-center gap-1.5 pr-1 pl-3 font-mono text-xs outline-none focus-visible:outline-2 focus-visible:-outline-offset-2"
        onAuxClick={middleClose}
        onClick={select}
        onDoubleClick={pin}
        title={tab.path}
        type="button"
      >
        <span className={cn("truncate", tab.pinned ? null : "italic")}>
          {name}
        </span>
        {hint ? (
          <span className="text-fg-4 truncate text-[11px]">{hint}</span>
        ) : null}
        {status ? (
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full bg-current",
              statusTone[status]
            )}
          >
            <span className="sr-only">, {statusLabel[status]}</span>
          </span>
        ) : null}
        {tab.pinned ? null : <span className="sr-only">, preview</span>}
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label={`Close ${name}`}
            className={cn(
              "text-fg-3 hover:bg-surface-3 hover:text-foreground mr-1.5 grid size-[18px] shrink-0 place-items-center rounded-xs transition-opacity focus-visible:opacity-100",
              active ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            )}
            onAuxClick={middleClose}
            onClick={close}
            type="button"
          >
            <XIcon className="size-3" strokeWidth={1.8} />
          </button>
        </TooltipTrigger>
        <TooltipContent>Close {closeHint}</TooltipContent>
      </Tooltip>
    </li>
  );
};

/** Disambiguates same-named tabs with their parent folder. */
const hintsFor = (tabs: EditorTab[]) => {
  const counts = new Map<string, number>();
  for (const tab of tabs) {
    const { name } = splitPath(tab.path);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return (path: string) => {
    const { dir, name } = splitPath(path);
    return (counts.get(name) ?? 0) > 1 ? dir.split("/").at(-1) : undefined;
  };
};

export const EditorTabs = ({
  active,
  closeHint,
  onClose,
  onPin,
  onSelect,
  statusOf,
  tabs,
}: EditorTabsProps) => {
  const hintOf = hintsFor(tabs);
  return (
    <nav
      aria-label="Open files"
      className="bg-sunken flex h-9 shrink-0 shadow-[inset_0_-1px_0_var(--border)]"
    >
      <ul className="flex h-full min-w-0 scrollbar-none overflow-x-auto">
        {tabs.map((tab) => (
          <Tab
            active={tab.path === active}
            closeHint={closeHint}
            hint={hintOf(tab.path)}
            key={tab.path}
            onClose={onClose}
            onPin={onPin}
            onSelect={onSelect}
            status={statusOf(tab.path)}
            tab={tab}
          />
        ))}
      </ul>
    </nav>
  );
};
