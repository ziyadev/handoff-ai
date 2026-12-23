import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { WorkerAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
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
import { Icon } from "#/components/ui/icon.tsx";
import { TONE_MARK_STATE } from "#/lib/agent-marks.ts";
import { harnessIconId } from "#/lib/models.ts";
import type { SessionSummary } from "#/lib/sessions.ts";
import { sessionDisplay } from "#/lib/sessions.ts";

interface SessionSwitcherProps {
  session: SessionSummary;
  /** Every session of the same thread (the current one included). */
  siblings: SessionSummary[];
}

/**
 * The current session as a pill (agent, harness, state); the menu lists every
 * session in the same thread and switches.
 */
export const SessionSwitcher = ({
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
        <WorkerAvatar
          name={session.agent}
          roleId={session.roleId}
          roleLabel={session.role}
          size={22}
        />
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
        <Icon className="text-fg-4 size-3!" icon={ArrowDown01Icon} />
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
              to="/sessions/$sessionId"
            >
              <AvatarWithPip label={display.label} tone={display.tone}>
                <WorkerAvatar
                  name={item.agent}
                  roleId={item.roleId}
                  roleLabel={item.role}
                  size={20}
                  state={TONE_MARK_STATE[display.tone]}
                />
              </AvatarWithPip>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.agent}</span>
                <span className="text-fg-3 block truncate text-xs">
                  {item.role}
                </span>
              </span>
              {current ? (
                <Icon className="text-primary! size-3.5!" icon={Tick02Icon} />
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
