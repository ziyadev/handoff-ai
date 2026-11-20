import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { AgentAvatar } from "#/components/entity-avatars.tsx";
import { notBuiltYet } from "#/components/nav-items.ts";
import { Button } from "#/components/ui/button.tsx";
import type { LiveRun } from "#/lib/mock-data.ts";
import { harnessHue } from "#/lib/mock-data.ts";

const runState: Record<LiveRun["state"], { dot: string; label: string }> = {
  running: { dot: "bg-st-progress animate-pulse", label: "Running" },
  queued: { dot: "bg-st-todo", label: "Queued" },
  failed: { dot: "bg-red", label: "Failed" },
};

const stopRun = () => notBuiltYet("Stop run");

interface RunRowProps {
  className?: string;
  run: LiveRun;
}

// One live run: agent avatar, key + title, state dot + elapsed + cost, and
// hover actions. Shared by the top-bar run activity popover and Home.
export const RunRow = ({ run, className }: RunRowProps) => (
  <li
    className={cn(
      "group/run hover:bg-surface-2 flex items-center gap-2.5 px-3.5 py-2 transition-colors",
      className
    )}
  >
    <AgentAvatar
      harness={run.harness}
      hue={harnessHue[run.harness]}
      size={20}
    />
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5 text-base">
        <span className="text-fg-3 shrink-0 font-mono text-[11px] whitespace-nowrap">
          {run.key}
        </span>
        <span className="truncate font-[450]">{run.title}</span>
      </div>
      <div className="text-fg-3 flex items-center gap-2 text-xs">
        <span className="flex items-center gap-1.5">
          <span
            className={cn("size-1.5 rounded-full", runState[run.state].dot)}
          />
          {runState[run.state].label}
        </span>
        <span className="font-mono">{run.elapsed}</span>
        <span className="tabular-nums">{run.cost}</span>
      </div>
    </div>
    <div className="flex gap-1 opacity-0 group-hover/run:opacity-100 focus-within:opacity-100 max-sm:hidden">
      <Button onClick={stopRun} size="xs" variant="ghost">
        Stop
      </Button>
      <Button asChild size="xs" variant="secondary">
        <Link to="/sessions">Open</Link>
      </Button>
    </div>
  </li>
);
