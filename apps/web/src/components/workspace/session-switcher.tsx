import { Link } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useMemo } from "react";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import { AgentAvatar } from "#/components/entity-avatars.tsx";
import {
  SessionStateChip,
  sessionPipTone,
} from "#/components/sessions/session-parts.tsx";
import { AvatarWithPip } from "#/components/thread/thread-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import type { WorkspaceSearch } from "#/components/workspace/types.ts";
import { sessionStateLabel } from "#/lib/mock-sessions.ts";
import type { WorkspaceData } from "#/lib/mock-workspace.ts";
import { getWorkspace, hasChange } from "#/lib/mock-workspace.ts";
import { harnessIdFromName } from "#/lib/models.ts";
import type { LiveSession } from "#/lib/session-store.ts";
import { useLiveSessions } from "#/lib/session-store.ts";

const totals = (data: WorkspaceData) => ({
  additions: data.changes.reduce((sum, file) => sum + file.additions, 0),
  deletions: data.changes.reduce((sum, file) => sum + file.deletions, 0),
});

/**
 * Search for the same view in another session: keep the tab, and keep the
 * file (and line) only when that session touched it.
 */
const searchFor = (
  data: WorkspaceData,
  search: WorkspaceSearch
): WorkspaceSearch => {
  const { file, tab } = search;
  const keepFile =
    file !== undefined &&
    (tab === "changes" ? hasChange(data, file) : file in data.files);
  return keepFile ? search : { tab };
};

const DiffCounts = ({ data }: { data: WorkspaceData }) => {
  if (data.changes.length === 0) {
    return <span className="text-fg-4 text-xs">No changes</span>;
  }
  const { additions, deletions } = totals(data);
  return (
    <span className="text-xs tabular-nums">
      <span className="text-green">+{additions}</span>{" "}
      <span className="text-red">−{deletions}</span>
    </span>
  );
};

interface SessionSwitcherProps {
  search: WorkspaceSearch;
  session: LiveSession;
}

/**
 * The current session as a pill (agent, harness, state); the menu lists every
 * session in the same thread and switches while keeping the tab.
 */
export const SessionSwitcher = ({ search, session }: SessionSwitcherProps) => {
  const all = useLiveSessions();
  const siblings = useMemo(
    () =>
      all
        .filter((item) => item.thread.id === session.thread.id)
        .map((item) => ({ session: item, data: getWorkspace(item) })),
    [all, session.thread.id]
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={`${session.agent} session, switch session`}
          className="text-foreground min-w-0 gap-2 px-1.5 text-base font-medium"
          variant="ghost"
        >
          <AgentAvatar harness={session.harness} size={22} />
          <span className="truncate">{session.agent}</span>
          <HarnessIcon
            className="text-fg-2 shrink-0 max-sm:hidden"
            harness={harnessIdFromName(session.harness)}
            label={session.harness}
            size={13}
          />
          <span className="max-sm:hidden">
            <SessionStateChip state={session.state} />
          </span>
          <ChevronDownIcon className="text-fg-4 size-3!" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[300px]">
        <DropdownMenuLabel>Sessions in {session.thread.key}</DropdownMenuLabel>
        {siblings.map((item) => {
          const current = item.session.id === session.id;
          return (
            <DropdownMenuItem asChild key={item.session.id}>
              <Link
                aria-current={current ? "page" : undefined}
                className="[--pip-ring:var(--popover)] data-[highlighted]:[--pip-ring:var(--surface-2)]"
                params={{ sessionId: item.session.id }}
                search={searchFor(item.data, search)}
                to="/sessions/$sessionId"
              >
                <AvatarWithPip
                  label={sessionStateLabel[item.session.state]}
                  tone={sessionPipTone[item.session.state]}
                >
                  <AgentAvatar harness={item.session.harness} size={20} />
                </AvatarWithPip>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{item.session.agent}</span>
                  <span className="text-fg-3 block truncate text-xs">
                    {item.session.role}
                  </span>
                </span>
                <DiffCounts data={item.data} />
                {current ? (
                  <CheckIcon className="text-primary! size-3.5!" />
                ) : (
                  <span aria-hidden="true" className="size-3.5" />
                )}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
