import {
  MessageMultiple01Icon,
  SentIcon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import type { KeyboardEvent } from "react";
import { useCallback } from "react";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { PeekTarget } from "#/lib/peek.ts";
import { withPeek } from "#/lib/peek.ts";
import type { AgentRoleView } from "#/lib/team-types.ts";
import { useCan } from "#/lib/workspace.ts";

// One agent on the Team page (DESIGN.md 5.6 project card): its avatar (live
// when working), name, what it does in full (two lines, never cut to a
// word), a plain status line and its skill count. The whole card peeks the
// agent; Chat and Give work sit above it on hover and focus. No model, no
// harness, no access level: those live in the peek's "How it runs".

export interface AgentStatus {
  /** "Working on Reply to the 14 tickets", "Idle · last worked 5m ago". */
  line: string;
  working: boolean;
}

/** The card's status line from what it is doing and when it last worked. */
export const agentStatus = (
  working: readonly WorkingAgent[] | undefined,
  lastWorkedAgo: string | undefined
): AgentStatus => {
  const first = working?.[0];
  if (first) {
    const more = new Set(working.map((agent) => agent.threadId)).size - 1;
    return {
      working: true,
      line: `Working on ${first.threadTitle}${more > 0 ? ` +${more}` : ""}`,
    };
  }
  if (lastWorkedAgo) {
    return { working: false, line: `Idle · last worked ${lastWorkedAgo}` };
  }
  return { working: false, line: "Never used yet" };
};

/** `Space` on a focused card peeks it (Linear's peek), like a click. */
export const usePeekOnSpace = (target: PeekTarget) => {
  const navigate = useNavigate();
  return useCallback(
    (event: KeyboardEvent<HTMLAnchorElement>) => {
      if (event.key !== " " || event.repeat) {
        return;
      }
      event.preventDefault();
      navigate({
        to: ".",
        search: withPeek(target) as never,
        resetScroll: false,
      }).catch(() => undefined);
    },
    [navigate, target]
  );
};

const HOVER_LINK =
  "text-fg-2 hover:text-foreground hover:bg-surface-3 relative z-[1] inline-flex h-6.5 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors [&_svg]:size-3.5";

export const AgentCard = ({
  peeked,
  role,
  skillCount,
  status,
}: {
  /** Its peek is open: the card shows it is the one. */
  peeked: boolean;
  role: AgentRoleView;
  skillCount: number;
  status: AgentStatus;
}) => {
  const canCreate = useCan("thread:create");
  const target: PeekTarget = { kind: "role", slug: role.slug };
  const onKeyDown = usePeekOnSpace(target);
  return (
    <li
      className={cn(
        "group/card bg-card relative flex min-h-[132px] flex-col gap-2.5 rounded-xl border p-3.5 transition-[border-color,box-shadow,transform] duration-200",
        "hover:border-border-strong hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)] motion-reduce:hover:translate-y-0",
        peeked && "border-brand-line shadow-[0_0_0_3px_var(--brand-soft)]"
      )}
      data-peeked={peeked || undefined}
    >
      <div className="flex items-start gap-2.5">
        <RoleAvatar
          role={role}
          size={32}
          state={status.working ? "working" : undefined}
        />
        <div className="min-w-0 flex-1">
          <PeekLink
            aria-describedby={`agent-${role._id}-status`}
            className="block truncate text-base font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:shadow-[0_0_0_2px_var(--ring)]"
            onKeyDown={onKeyDown}
            peek={target}
          >
            {role.name}
          </PeekLink>
          <p
            className={cn(
              "flex items-center gap-1.5 truncate text-xs",
              status.working ? "text-fg-2" : "text-fg-3"
            )}
            id={`agent-${role._id}-status`}
          >
            {status.working ? (
              <span
                aria-hidden="true"
                className="bg-st-progress size-1.5 shrink-0 rounded-full motion-safe:animate-pulse"
              />
            ) : null}
            <span className="truncate">{status.line}</span>
          </p>
        </div>
      </div>
      <p className="text-fg-2 line-clamp-2 text-sm leading-[1.45]">
        {role.purpose || "No summary yet. Open it to say what it does."}
      </p>
      <div className="border-divider text-fg-3 mt-auto flex h-6.5 items-center gap-2 border-t pt-2.5 text-xs">
        <span className="inline-flex items-center gap-1">
          <Icon aria-hidden="true" className="size-3" icon={SparklesIcon} />
          {skillCount === 1 ? "1 skill" : `${skillCount} skills`}
        </span>
        {canCreate ? (
          <span className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 max-sm:opacity-100">
            <Link
              className={HOVER_LINK}
              search={{ with: `role:${role.slug}` }}
              to="/dashboard"
            >
              <Icon icon={MessageMultiple01Icon} />
              Chat
            </Link>
            <Link
              className={HOVER_LINK}
              search={{ compose: 1, role: role.slug }}
              to="/dashboard"
            >
              <Icon icon={SentIcon} />
              Give work
            </Link>
          </span>
        ) : null}
      </div>
    </li>
  );
};

export const AgentCardSkeleton = () => (
  <li className="bg-card flex min-h-[132px] flex-col gap-2.5 rounded-xl border p-3.5">
    <div className="flex items-center gap-2.5">
      <Skeleton className="size-8 rounded-full" />
      <div className="flex flex-1 flex-col gap-1.5">
        <Skeleton className="rounded-pill h-3.5 w-1/2" />
        <Skeleton className="rounded-pill h-3 w-1/3" />
      </div>
    </div>
    <Skeleton className="rounded-pill h-3 w-4/5" />
    <Skeleton className="rounded-pill h-3 w-3/5" />
  </li>
);
