import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  ArrowDown01Icon,
  Cancel01Icon,
  Tick02Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Command as CommandPrimitive } from "cmdk";
import { cn } from "cn";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "#/components/ui/command.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { useNowMinute } from "#/lib/ownership.ts";
import { colorFor } from "#/lib/person-color.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

// The assignee picker (docs/plans/team-launch.md 2.8, DESIGN.md 5.12): an
// avatar button that opens a searchable list of members with their load, a
// "Suggested" group on top and "Unassign". `AssigneePicker` is the thread
// header's (threadAssign.suggest / assign / unassign); `AssigneeSelect` is the
// same list for the new-thread dialog, where the thread doesn't exist yet.

const AVATAR_PX = 18;

/** One person in the list. */
export interface AssigneeOption {
  /** Away right now. */
  away: boolean;
  handle: string;
  image: string | null;
  /** "6/10". */
  loadText?: string;
  name: string;
  /** Why the router suggests them. */
  reason?: string;
  userId: string;
}

interface AssigneeListProps {
  /** Show "Unassign" (a current assignee exists). */
  canClear: boolean;
  members: readonly AssigneeOption[];
  onClear: () => void;
  onSelect: (userId: string) => void;
  suggested: readonly AssigneeOption[];
  value: string | undefined;
}

const OptionRow = ({
  group,
  onSelect,
  option,
  selected,
}: {
  group: string;
  onSelect: (userId: string) => void;
  option: AssigneeOption;
  selected: boolean;
}) => {
  const choose = useCallback(
    () => onSelect(option.userId),
    [onSelect, option.userId]
  );
  return (
    <CommandItem
      className="min-h-7.5 gap-[9px] px-2"
      onSelect={choose}
      title={option.reason}
      value={`${group} ${option.name} ${option.handle}`}
    >
      <UserAvatar
        color={colorFor(option.userId)}
        image={option.image}
        name={option.name}
        size={AVATAR_PX}
      />
      <span className="truncate">{option.name}</span>
      <span className="text-fg-3 ml-auto flex shrink-0 items-center gap-2 text-xs tabular-nums">
        {option.away ? <span>Away</span> : null}
        {option.loadText ? (
          <span>
            <span className="sr-only">Load </span>
            {option.loadText}
          </span>
        ) : null}
        {selected ? (
          <Icon
            aria-label="Assigned"
            className="text-primary size-3.5"
            icon={Tick02Icon}
            role="img"
          />
        ) : null}
      </span>
    </CommandItem>
  );
};

const AssigneeList = ({
  canClear,
  members,
  onClear,
  onSelect,
  suggested,
  value,
}: AssigneeListProps) => (
  <Command className="rounded-xl">
    <div className="border-divider border-b p-2">
      <CommandPrimitive.Input
        aria-label="Search members"
        className="placeholder:text-fg-3 h-6 w-full bg-transparent px-1 text-base outline-hidden"
        placeholder="Assign to…"
      />
    </div>
    <CommandList className="max-h-[min(320px,60vh)] p-1">
      <CommandEmpty>No members match.</CommandEmpty>
      {suggested.length > 0 ? (
        <CommandGroup heading="Suggested">
          {suggested.map((option) => (
            <OptionRow
              group="suggested"
              key={option.userId}
              onSelect={onSelect}
              option={option}
              selected={option.userId === value}
            />
          ))}
        </CommandGroup>
      ) : null}
      <CommandGroup heading="Members">
        {members.map((option) => (
          <OptionRow
            group="member"
            key={option.userId}
            onSelect={onSelect}
            option={option}
            selected={option.userId === value}
          />
        ))}
      </CommandGroup>
      {canClear ? (
        <>
          <CommandSeparator />
          <CommandGroup forceMount>
            <CommandItem
              className="min-h-7.5 gap-[9px] px-2"
              onSelect={onClear}
              value="unassign"
            >
              <Icon icon={Cancel01Icon} />
              Unassign
            </CommandItem>
          </CommandGroup>
        </>
      ) : null}
    </CommandList>
  </Command>
);

interface TriggerProps {
  /** Disabled read-only display. */
  readOnly?: boolean;
  user: AssigneeOption | undefined;
}

/** Avatar + name pill (DESIGN.md 5.2); "Assign" when nobody is. */
const PickerTrigger = ({ user, readOnly }: TriggerProps) => {
  const content = (
    <>
      {user ? (
        <UserAvatar
          color={colorFor(user.userId)}
          image={user.image}
          name={user.name}
          size={16}
        />
      ) : (
        <Icon aria-hidden="true" className="size-3.5" icon={UserAdd01Icon} />
      )}
      <span className="max-w-[120px] truncate">
        {user ? user.name : "Assign"}
      </span>
    </>
  );
  const label = user ? `Assignee: ${user.name}` : "Unassigned";
  if (readOnly) {
    return user ? (
      <span className="text-fg-2 inline-flex h-5 items-center gap-[5px] text-xs font-medium">
        <span className="sr-only">{label}</span>
        {content}
      </span>
    ) : null;
  }
  return (
    <PopoverTrigger asChild>
      <button
        aria-label={`${label}. Change assignee`}
        className={cn(
          "hover:bg-surface-2 data-[state=open]:bg-surface-3 inline-flex h-6.5 items-center gap-[5px] rounded-md border border-transparent bg-transparent pr-2 pl-1.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
          user ? "text-fg-2" : "text-fg-3"
        )}
        type="button"
      >
        {content}
        <Icon
          aria-hidden="true"
          className="text-fg-3 size-3.5"
          icon={ArrowDown01Icon}
        />
      </button>
    </PopoverTrigger>
  );
};

/**
 * Thread header control: who owns the thread. Writers (`thread:create`) get
 * the popover; everyone else sees the assignee, when there is one.
 */
export const AssigneePicker = ({ threadId }: { threadId: Id<"threads"> }) => {
  const canEdit = useCan("thread:create");
  const now = useNowMinute();
  const [open, setOpen] = useState(false);
  const { data: info } = useQuery(
    convexQuery(api.threadAssign.forThread, { threadId })
  );
  const { data: picker } = useQuery(
    convexQuery(
      api.threadAssign.suggest,
      open && canEdit ? { threadId, now } : "skip"
    )
  );
  const assign = useMutation(api.threadAssign.assign);
  const unassign = useMutation(api.threadAssign.unassign);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setOpen(false);
    try {
      await action();
    } catch (error) {
      toast.error(
        threadErrorMessage(error, "Couldn't change the assignee. Try again.")
      );
    }
  }, []);
  const select = useCallback(
    (userId: string) => {
      if (userId === info?.assignee?.userId) {
        setOpen(false);
        return;
      }
      run(() => assign({ threadId, userId })).catch(() => undefined);
    },
    [assign, info?.assignee?.userId, run, threadId]
  );
  const clear = useCallback(() => {
    run(() => unassign({ threadId })).catch(() => undefined);
  }, [run, threadId, unassign]);

  if (!info) {
    return null;
  }
  const current: AssigneeOption | undefined = info.assignee
    ? { ...info.assignee, away: false }
    : undefined;
  if (!(canEdit && info.canAssign)) {
    return <PickerTrigger readOnly user={current} />;
  }
  const members: AssigneeOption[] = picker?.members ?? [];
  const suggested: AssigneeOption[] = (picker?.suggested ?? []).map((item) => ({
    ...item,
    away: false,
    loadText: `${item.load}/${item.capacity}`,
  }));
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PickerTrigger user={current} />
      <PopoverContent align="start" className="w-[280px] p-0">
        <AssigneeList
          canClear={current !== undefined}
          members={members}
          onClear={clear}
          onSelect={select}
          suggested={suggested}
          value={current?.userId}
        />
      </PopoverContent>
    </Popover>
  );
};

/** The same list as a controlled field (new-thread dialog); no suggestions. */
export const AssigneeSelect = ({
  id,
  onChange,
  value,
}: {
  id?: string;
  onChange: (userId: string | undefined) => void;
  value: string | undefined;
}) => {
  const now = useNowMinute();
  const [open, setOpen] = useState(false);
  const { data } = useQuery(convexQuery(api.memberProfiles.list, { now }));
  const options: AssigneeOption[] = (data?.members ?? [])
    .filter((member) => !member.isGuest)
    .map((member) => ({
      userId: member.userId,
      name: member.name,
      handle: member.handle,
      image: member.image,
      away: member.away,
      loadText: member.loadText,
    }));
  const select = useCallback(
    (userId: string) => {
      onChange(userId);
      setOpen(false);
    },
    [onChange]
  );
  const clear = useCallback(() => {
    onChange(undefined);
    setOpen(false);
  }, [onChange]);
  const current = options.find((item) => item.userId === value);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label={current ? `Assignee: ${current.name}` : "Assignee: none"}
          className="border-input bg-background hover:bg-surface-2 data-[state=open]:bg-surface-2 flex h-8 w-full items-center gap-2 rounded-md border px-2.5 text-left text-base outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
          id={id}
          type="button"
        >
          {current ? (
            <UserAvatar
              color={colorFor(current.userId)}
              image={current.image}
              name={current.name}
              size={AVATAR_PX}
            />
          ) : null}
          <span className={cn("truncate", current ? "" : "text-fg-3")}>
            {current ? current.name : "Unassigned"}
          </span>
          <Icon
            aria-hidden="true"
            className="text-fg-4 ml-auto size-3.5 shrink-0"
            icon={ArrowDown01Icon}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-[240px] p-0"
      >
        <AssigneeList
          canClear={current !== undefined}
          members={options}
          onClear={clear}
          onSelect={select}
          suggested={[]}
          value={value}
        />
      </PopoverContent>
    </Popover>
  );
};
