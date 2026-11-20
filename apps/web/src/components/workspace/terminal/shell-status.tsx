import { cn } from "cn";
import { HandIcon, LockIcon } from "lucide-react";
import { Button } from "#/components/ui/button.tsx";
import type { ShellEntry } from "#/components/workspace/terminal/terminal-store.ts";

// The bar under the terminal: who is at the keyboard of the visible shell and
// whether the viewer can type into it.

export interface ShellStatus {
  /** Amber pulse while someone types or a command runs; green when it's yours. */
  dot: "busy" | "live" | "none";
  text: string;
}

interface StatusInput {
  agent: string;
  /** First name of the human driving the session, when one is. */
  driverFirstName: string | undefined;
  driving: boolean;
  ended: boolean;
  hasScript: boolean;
  shell: ShellEntry;
  shellLabel: string;
  teammateFirstName: string | undefined;
}

const agentStatus = (input: StatusInput): ShellStatus => {
  const { agent, driverFirstName, ended, hasScript, shell } = input;
  if (shell.activity === "typing") {
    return { dot: "busy", text: `${agent} is typing` };
  }
  if (shell.activity === "running") {
    return { dot: "busy", text: `${agent} is running a command` };
  }
  if (ended) {
    return { dot: "none", text: "Session ended · sandbox stopped" };
  }
  if (driverFirstName) {
    return { dot: "none", text: `Paused while ${driverFirstName} drives` };
  }
  return {
    dot: "none",
    text: hasScript
      ? `${agent}'s shell · idle`
      : `${agent} hasn't run any commands yet`,
  };
};

export const shellStatus = (input: StatusInput): ShellStatus => {
  const { shell } = input;
  if (shell.kind === "agent") {
    return agentStatus(input);
  }
  if (shell.kind === "teammate") {
    const name = input.teammateFirstName ?? "Your teammate";
    return shell.activity === "idle"
      ? { dot: "none", text: `${name}'s shell` }
      : { dot: "busy", text: `${name} is typing` };
  }
  return input.driving
    ? { dot: "live", text: input.shellLabel }
    : { dot: "none", text: "Read-only since you handed back" };
};

const dotClass: Record<ShellStatus["dot"], string> = {
  busy: "bg-st-progress motion-safe:animate-pulse",
  live: "bg-green",
  none: "hidden",
};

interface ShellStatusBarProps {
  /** The viewer can type here now. */
  interactive: boolean;
  /** Offer "Take over to type" (the viewer's own shell after handing back). */
  onTakeOver?: () => void;
  status: ShellStatus;
}

export const ShellStatusBar = ({
  interactive,
  onTakeOver,
  status,
}: ShellStatusBarProps) => (
  <div className="bg-background text-fg-3 flex h-7 shrink-0 items-center gap-2 border-t px-3 text-xs">
    <span
      aria-live="polite"
      className="flex min-w-0 items-center gap-1.5 truncate"
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full", dotClass[status.dot])}
      />
      <span className="truncate">{status.text}</span>
    </span>
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {interactive ? (
        <span className="flex items-center gap-1 max-sm:hidden">
          <kbd>Ctrl</kbd>
          <kbd>C</kbd>
          <span className="mr-1.5">stops</span>
          <kbd>Ctrl</kbd>
          <kbd>L</kbd>
          <span>clears</span>
        </span>
      ) : null}
      {!interactive && onTakeOver ? (
        <Button
          className="-mr-1.5"
          onClick={onTakeOver}
          size="xs"
          variant="ghost"
        >
          <HandIcon />
          Take over to type
        </Button>
      ) : null}
      {interactive || onTakeOver ? null : (
        <span className="flex items-center gap-1">
          <LockIcon aria-hidden="true" className="size-3" strokeWidth={1.8} />
          Read-only
        </span>
      )}
    </span>
  </div>
);
