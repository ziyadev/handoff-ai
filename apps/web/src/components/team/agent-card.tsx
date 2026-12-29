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
import type { TeamHue } from "#/components/team/team-hue.ts";
import { hueStyle } from "#/components/team/team-hue.ts";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { AgentUsageLine } from "#/components/usage/agent-usage-line.tsx";
import type { PeekTarget } from "#/lib/peek.ts";
import { withPeek } from "#/lib/peek.ts";
import type { AgentRoleView } from "#/lib/team-types.ts";
import { useCan } from "#/lib/workspace.ts";

// One agent on the Team page (DESIGN.md 5.6 agent card): a header tinted in
// its team's colour with its avatar (live when working) and a status pill,
// then its name, a plain status line, what it does (three lines), its team
// and its skill count. The whole card peeks the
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

/** The cards' grid: 1 to 4 across by the room the section has, never 5. */
export const AGENT_GRID =
  "grid gap-4 @min-[560px]:grid-cols-2 @min-[860px]:grid-cols-3 @min-[1160px]:grid-cols-4";

const statusBadge = (status: AgentStatus): { label: string; tone: string } => {
  if (status.working) {
    return {
      label: "Working",
      tone: "text-st-progress bg-[color-mix(in_srgb,var(--st-progress)_12%,transparent)] border-transparent",
    };
  }
  if (status.line.startsWith("Never")) {
    return { label: "New", tone: "text-fg-3 bg-background" };
  }
  return { label: "Idle", tone: "text-fg-2 bg-background" };
};

export const AgentCard = ({
  hue,
  peeked,
  role,
  skillCount,
  status,
  teamName,
}: {
  /** Its team's colour (team-hue.ts): the header tint and the team square. */
  hue: TeamHue;
  /** Its peek is open: the card shows it is the one. */
  peeked: boolean;
  role: AgentRoleView;
  skillCount: number;
  status: AgentStatus;
  teamName: string;
}) => {
  const canCreate = useCan("thread:create");
  const target: PeekTarget = { kind: "role", slug: role.slug };
  const onKeyDown = usePeekOnSpace(target);
  const badge = statusBadge(status);
  return (
    <li
      className={cn(
        "group/card bg-card relative flex min-h-[196px] flex-col overflow-hidden rounded-xl border transition-[border-color,box-shadow,transform] duration-200",
        "hover:border-border-strong hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)] motion-reduce:hover:translate-y-0",
        status.working &&
          "border-[color-mix(in_srgb,var(--st-progress)_38%,var(--border))]",
        peeked && "border-brand-line shadow-[0_0_0_3px_var(--brand-soft)]"
      )}
      data-peeked={peeked || undefined}
      style={hueStyle(hue)}
    >
      <div className="flex items-center gap-3 border-b border-[color-mix(in_srgb,var(--c)_14%,var(--border))] bg-[color-mix(in_srgb,var(--c)_7%,var(--card))] px-4 py-3.5">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--c)_15%,var(--card))] shadow-[0_0_0_3px_var(--card)]">
          <RoleAvatar
            role={role}
            size={32}
            state={status.working ? "working" : undefined}
          />
        </span>
        <div className="min-w-0 flex-1">
          <PeekLink
            aria-describedby={`agent-${role._id}-status`}
            className="text-md block truncate font-semibold tracking-[-0.01em] outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:shadow-[0_0_0_2px_var(--ring)]"
            onKeyDown={onKeyDown}
            peek={target}
          >
            {role.name}
          </PeekLink>
          <p
            className={cn(
              "truncate text-xs",
              status.working ? "text-fg-2" : "text-fg-3"
            )}
            id={`agent-${role._id}-status`}
          >
            {status.line}
          </p>
        </div>
        <span
          className={cn(
            "rounded-pill inline-flex h-5 shrink-0 items-center gap-[5px] self-start border px-[7px] text-xs font-medium whitespace-nowrap",
            badge.tone
          )}
        >
          {status.working ? (
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
            />
          ) : null}
          {badge.label}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-3 px-4 pt-3.5 pb-3.5">
        <p className="text-fg-2 line-clamp-3 text-sm leading-[1.45]">
          {role.purpose || "No summary yet. Open it to say what it does."}
        </p>
        <div className="border-divider text-fg-3 relative mt-auto flex min-h-6.5 items-center gap-2.5 border-t pt-2.5 text-xs whitespace-nowrap">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <i
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-[2px] bg-(--c)"
            />
            <span className="truncate">{teamName}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <Icon aria-hidden="true" className="size-3" icon={SparklesIcon} />
            {skillCount === 1 ? "1 skill" : `${skillCount} skills`}
          </span>
          <AgentUsageLine harnessId={role.harnessId} roleId={role._id} />
          {canCreate ? (
            <span className="bg-card absolute right-0 bottom-0 flex items-center gap-0.5 pl-2 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 max-sm:opacity-100">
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
      </div>
    </li>
  );
};

export const AgentCardSkeleton = () => (
  <li className="bg-card flex min-h-[196px] flex-col overflow-hidden rounded-xl border">
    <div className="bg-sunken flex items-center gap-3 border-b px-4 py-3.5">
      <Skeleton className="size-12 rounded-full" />
      <div className="flex flex-1 flex-col gap-1.5">
        <Skeleton className="rounded-pill h-4 w-1/2" />
        <Skeleton className="rounded-pill h-3 w-1/3" />
      </div>
    </div>
    <div className="flex flex-col gap-2.5 px-4 pt-3.5">
      <Skeleton className="rounded-pill h-3 w-4/5" />
      <Skeleton className="rounded-pill h-3 w-3/5" />
    </div>
  </li>
);
