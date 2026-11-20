import { cn } from "cn";
import { HandIcon, PlusIcon, SquareTerminalIcon, XIcon } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useCallback } from "react";
import { AgentAvatar, UserAvatar } from "#/components/entity-avatars.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { ShellEntry } from "#/components/workspace/terminal/terminal-store.ts";
import { MAX_VIEWER_SHELLS } from "#/components/workspace/terminal/terminal-store.ts";

// The terminal's sub-tabs: the agent's shell (always first, read-only), a
// teammate's shell while they drive, and the viewer's own shells (closable).
// The trailing action opens a shell, or offers to take over first.

export interface ShellLabels {
  harness: string;
  labelFor: (shell: ShellEntry) => string;
}

const triggerClass =
  "text-fg-2 hover:bg-surface-2 hover:text-foreground data-[state=active]:bg-surface-2 data-[state=active]:text-foreground inline-flex h-6.5 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:outline-2 focus-visible:-outline-offset-2";

const ShellIcon = ({
  harness,
  label,
  shell,
}: {
  harness: string;
  label: string;
  shell: ShellEntry;
}) => {
  if (shell.kind === "agent") {
    return <AgentAvatar className="rounded-xs" harness={harness} size={16} />;
  }
  if (shell.kind === "teammate") {
    return (
      <UserAvatar
        color={shell.ownerColor}
        name={shell.ownerName ?? label}
        size={16}
      />
    );
  }
  return (
    <SquareTerminalIcon
      aria-hidden="true"
      className="text-fg-3 size-3.5"
      strokeWidth={1.8}
    />
  );
};

const isBusy = (shell: ShellEntry) => shell.activity !== "idle";

interface ShellTabProps {
  active: boolean;
  harness: string;
  label: string;
  onClose: (shellId: string) => void;
  shell: ShellEntry;
}

const ShellTab = ({
  active,
  harness,
  label,
  onClose,
  shell,
}: ShellTabProps) => {
  const closable = shell.kind === "viewer";
  const close = useCallback(() => onClose(shell.id), [onClose, shell.id]);
  return (
    <div className="group/shell relative flex shrink-0">
      <TabsPrimitive.Trigger
        className={cn(triggerClass, closable && "pr-6")}
        value={shell.id}
      >
        <ShellIcon harness={harness} label={label} shell={shell} />
        {label}
        {isBusy(shell) && !active ? (
          <span className="bg-st-progress size-1.5 rounded-full motion-safe:animate-pulse">
            <span className="sr-only">, busy</span>
          </span>
        ) : null}
      </TabsPrimitive.Trigger>
      {closable ? (
        <button
          aria-label={`Close ${label}`}
          className={cn(
            "text-fg-3 hover:bg-surface-3 hover:text-foreground absolute top-1/2 right-1 grid size-[18px] -translate-y-1/2 place-items-center rounded-xs opacity-0 transition-[opacity,background-color,color] group-hover/shell:opacity-100 focus-visible:opacity-100",
            active && "opacity-100"
          )}
          onClick={close}
          type="button"
        >
          <XIcon aria-hidden="true" className="size-3" strokeWidth={1.8} />
        </button>
      ) : null}
    </div>
  );
};

interface ShellStripProps {
  activeId: string;
  canOpen: boolean;
  driving: boolean;
  labels: ShellLabels;
  onClose: (shellId: string) => void;
  onOpen: () => void;
  onTakeOver: () => void;
  shells: ShellEntry[];
}

export const ShellStrip = ({
  activeId,
  canOpen,
  driving,
  labels,
  onClose,
  onOpen,
  onTakeOver,
  shells,
}: ShellStripProps) => {
  const own = shells.filter((shell) => shell.kind === "viewer").length;
  const full = own >= MAX_VIEWER_SHELLS;
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
      <TabsPrimitive.List
        aria-label="Shells"
        className="flex min-w-0 scrollbar-none items-center gap-0.5 overflow-x-auto"
      >
        {shells.map((shell) => (
          <ShellTab
            active={shell.id === activeId}
            harness={labels.harness}
            key={shell.id}
            label={labels.labelFor(shell)}
            onClose={onClose}
            shell={shell}
          />
        ))}
      </TabsPrimitive.List>
      {canOpen && driving ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              className="shrink-0"
              disabled={full}
              onClick={onOpen}
              size="sm"
              variant="ghost"
            >
              <PlusIcon />
              Shell
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {full
              ? `Up to ${MAX_VIEWER_SHELLS} shells at a time`
              : "Open a shell in this sandbox"}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {canOpen && !driving ? (
        <Button
          className="shrink-0"
          onClick={onTakeOver}
          size="sm"
          variant="ghost"
        >
          <HandIcon />
          <span className="max-sm:hidden">Take over to open a shell</span>
          <span className="sm:hidden">Take over</span>
        </Button>
      ) : null}
    </div>
  );
};
