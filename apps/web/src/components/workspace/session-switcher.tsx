import { Link } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import { AgentAvatar } from "#/components/entity-avatars.tsx";
import { SessionStateChip } from "#/components/sessions/session-parts.tsx";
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
import { harnessIconId } from "#/lib/models.ts";
import type { SessionSummary } from "#/lib/sessions.ts";
import { sessionDisplay } from "#/lib/sessions.ts";

interface SessionSwitcherProps {
  search: WorkspaceSearch;
  session: SessionSummary;
  /** Every session of the same thread (the current one included). */
  siblings: SessionSummary[];
}

/**
 * The current session as a pill (agent, harness, state); the menu lists every
 * session in the same thread and switches while keeping the tab.
 */
export const SessionSwitcher = ({
  search,
  session,
  siblings,
}: SessionSwitcherProps) => (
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
          harness={harnessIconId(session.harnessId)}
          label={session.harness}
          size={13}
        />
        <span className="max-sm:hidden">
          <SessionStateChip session={session} />
        </span>
        <ChevronDownIcon className="text-fg-4 size-3!" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="w-[300px]">
      <DropdownMenuLabel>Sessions in {session.thread.key}</DropdownMenuLabel>
      {(siblings.length > 0 ? siblings : [session]).map((item) => {
        const current = item.id === session.id;
        const display = sessionDisplay(item);
        return (
          <DropdownMenuItem asChild key={item.id}>
            <Link
              aria-current={current ? "page" : undefined}
              className="[--pip-ring:var(--popover)] data-[highlighted]:[--pip-ring:var(--surface-2)]"
              params={{ sessionId: item.id }}
              search={{ tab: search.tab }}
              to="/sessions/$sessionId"
            >
              <AvatarWithPip label={display.label} tone={display.tone}>
                <AgentAvatar harness={item.harness} size={20} />
              </AvatarWithPip>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.agent}</span>
                <span className="text-fg-3 block truncate text-xs">
                  {item.role}
                </span>
              </span>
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
