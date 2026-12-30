import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useMemo } from "react";
import { WorkerAvatar } from "#/components/agent-roles/role-avatar.tsx";
import type { Talkable } from "#/components/chat/composer/talk-to.ts";
import { talkablesOf } from "#/components/chat/composer/talk-to.ts";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useAgentRoles, useOrchestrators } from "#/lib/team.ts";

// "Talking to: Handoff ▾": who a Home chat talks to by default (the lead,
// another orchestrator or an agent role; chats.setOrchestrator). Small and
// quiet on purpose: most chats never change it. An @mention in a message
// reaches someone for that one message instead.

/** The workspace's orchestrators (lead first) and agent roles. */
export const useTalkables = (): Talkable[] => {
  const { orchestrators } = useOrchestrators();
  const { roles } = useAgentRoles();
  return useMemo(
    () => talkablesOf(orchestrators, roles),
    [orchestrators, roles]
  );
};

/** A talkable's avatar: the lead's mark, an orchestrator's, or a role's. */
export const TalkableAvatar = ({
  item,
  size = 18,
}: {
  item: Talkable;
  size?: number;
}) =>
  item.kind === "role" ? (
    <WorkerAvatar name={item.name} roleId={item.id} size={size} />
  ) : (
    <OrchestratorAvatar
      isLead={item.isLead}
      name={item.name}
      size={size}
      slug={item.handle}
    />
  );

const itemValue = (item: Talkable) => `${item.kind}:${item.id}`;

interface TalkToSwitcherProps {
  className?: string;
  /** Just the avatar and name (a crowded composer strip); the label stays for screen readers. */
  compact?: boolean;
  items: readonly Talkable[];
  onPick: (item: Talkable) => void;
  /** Who the chat talks to by default; undefined while loading. */
  value: Talkable | undefined;
}

export const TalkToSwitcher = ({
  className,
  compact = false,
  items,
  onPick,
  value,
}: TalkToSwitcherProps) => {
  const orchestrators = items.filter((item) => item.kind === "orchestrator");
  const roles = items.filter((item) => item.kind === "role");
  const change = useCallback(
    (next: string) => {
      const item = items.find((entry) => itemValue(entry) === next);
      if (item) {
        onPick(item);
      }
    },
    [items, onPick]
  );
  if (!value || items.length < 2) {
    return null;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={`Talking to ${value.name}. Change who you talk to`}
          className={cn(
            "text-fg-3 hover:text-foreground hover:bg-surface-2 data-[state=open]:bg-surface-2 data-[state=open]:text-foreground inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-xs outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
            className
          )}
          data-slot="chat-talk-to"
          title={`Talking to ${value.name}`}
          type="button"
        >
          <span
            className={cn(
              "shrink-0 @max-[54rem]/strip:sr-only",
              compact && "sr-only"
            )}
          >
            Talking to
          </span>
          <TalkableAvatar item={value} size={16} />
          <span className="text-fg-2 truncate font-medium">{value.name}</span>
          <Icon className="text-fg-4 size-3 shrink-0" icon={ArrowDown01Icon} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(420px,60vh)] w-[300px] max-w-[calc(100vw-16px)] overflow-y-auto"
        collisionPadding={8}
      >
        <DropdownMenuRadioGroup onValueChange={change} value={itemValue(value)}>
          <DropdownMenuGroup>
            <DropdownMenuLabel>Orchestrators</DropdownMenuLabel>
            {orchestrators.map((item) => (
              <TalkOption item={item} key={item.id} />
            ))}
          </DropdownMenuGroup>
          {roles.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>Agents</DropdownMenuLabel>
                {roles.map((item) => (
                  <TalkOption item={item} key={item.id} />
                ))}
              </DropdownMenuGroup>
            </>
          ) : null}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const TalkOption = ({ item }: { item: Talkable }) => (
  <DropdownMenuRadioItem className="items-start py-1.5" value={itemValue(item)}>
    <span className="mt-0.5 shrink-0">
      <TalkableAvatar item={item} />
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate font-medium">{item.name}</span>
      {item.detail ? (
        <span className="text-fg-3 line-clamp-1 text-xs leading-snug">
          {item.detail}
        </span>
      ) : null}
    </span>
  </DropdownMenuRadioItem>
);
