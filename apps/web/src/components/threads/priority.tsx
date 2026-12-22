import type { ThreadPriority } from "@handoff/backend/convex/threadModel";
import {
  THREAD_PRIORITIES,
  THREAD_PRIORITY_LABELS,
} from "@handoff/backend/convex/threadModel";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { MouseEvent } from "react";
import { useCallback } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// Thread priority (Linear's scale, docs/plans/multica-learnings.md 1.2): the
// DESIGN.md 6 `PriorityIcon` glyph and the pickers that set it.

export type { ThreadPriority } from "@handoff/backend/convex/threadModel";

export const PRIORITIES: readonly ThreadPriority[] = THREAD_PRIORITIES;
export const priorityLabel: Record<ThreadPriority, string> =
  THREAD_PRIORITY_LABELS;

/** Sort rank: urgent first, no priority last. */
export const priorityRank: Record<ThreadPriority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  none: 4,
};

const isPriority = (value: string): value is ThreadPriority =>
  PRIORITIES.some((item) => item === value);

const BAR_X = [1.8, 5.7, 9.6] as const;
const BAR_HEIGHTS = [4.5, 7.5, 10.5] as const;
const BAR_BOTTOM = 12;
/** Bars drawn "on" for each bar-style priority. */
const barsOn: Record<"high" | "medium" | "low", number> = {
  high: 3,
  medium: 2,
  low: 1,
};

interface PriorityIconProps {
  className?: string;
  /** Decorative when the label is spelled out next to it. */
  decorative?: boolean;
  priority: ThreadPriority;
}

/** The glyph's marks: urgent square, bars, or dashes. */
const PriorityMarks = ({ priority }: { priority: ThreadPriority }) => {
  if (priority === "urgent") {
    return (
      <>
        <rect fill="var(--red)" height="12" rx="3" width="12" x="1" y="1" />
        <path
          d="M7 3.8v4"
          stroke="white"
          strokeLinecap="round"
          strokeWidth="1.7"
        />
        <circle cx="7" cy="10.1" fill="white" r="0.95" />
      </>
    );
  }
  if (priority === "none") {
    return (
      <path
        d="M2.5 7h2 M6 7h2 M9.5 7h2"
        stroke="var(--fg-3)"
        strokeLinecap="round"
        strokeWidth="1.5"
      />
    );
  }
  const on = barsOn[priority];
  return (
    <>
      {BAR_X.map((x, index) => {
        const height = BAR_HEIGHTS[index] ?? 0;
        return (
          <rect
            fill={index < on ? "var(--fg-2)" : "var(--border-strong)"}
            height={height}
            key={x}
            rx="1"
            width="2.6"
            x={x}
            y={BAR_BOTTOM - height}
          />
        );
      })}
    </>
  );
};

// DESIGN.md 6: 14x14 custom glyph, never Lucide. Urgent is the only solid chip.
export const PriorityIcon = ({
  className,
  decorative = false,
  priority,
}: PriorityIconProps) => {
  const svgClass = cn("size-3.5 shrink-0", className);
  if (decorative) {
    return (
      <svg aria-hidden="true" className={svgClass} viewBox="0 0 14 14">
        <PriorityMarks priority={priority} />
      </svg>
    );
  }
  return (
    <svg
      aria-label={`Priority: ${priorityLabel[priority]}`}
      className={svgClass}
      role="img"
      viewBox="0 0 14 14"
    >
      <PriorityMarks priority={priority} />
    </svg>
  );
};

interface PriorityRadioItemsProps {
  onChange: (priority: ThreadPriority) => void;
  value: ThreadPriority;
}

/** The five priorities as radio items, for a menu or a sub-menu. */
export const PriorityRadioItems = ({
  onChange,
  value,
}: PriorityRadioItemsProps) => {
  const change = useCallback(
    (next: string) => {
      if (isPriority(next) && next !== value) {
        onChange(next);
      }
    },
    [onChange, value]
  );
  return (
    <DropdownMenuRadioGroup onValueChange={change} value={value}>
      {PRIORITIES.map((item) => (
        <DropdownMenuRadioItem key={item} value={item}>
          <PriorityIcon decorative priority={item} />
          {priorityLabel[item]}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
};

interface PriorityPickerProps {
  align?: "start" | "end";
  className?: string;
  disabled?: boolean;
  onChange: (priority: ThreadPriority) => void;
  /** Keeps focus where it was on mousedown (composer frame controls). */
  onMouseDown?: (event: MouseEvent) => void;
  /** Shown when no priority is set; "None" where a label sits next to it. */
  unsetLabel?: string;
  value: ThreadPriority;
  /** `pill`: DESIGN.md 5.9 bordered pill (thread header); `ghost`: 5.2 pill button. */
  variant?: "pill" | "ghost";
}

const triggerClass: Record<"pill" | "ghost", string> = {
  pill: "text-fg-2 hover:bg-surface-2 data-[state=open]:bg-surface-3 h-6.5 gap-[5px] rounded-md border border-transparent bg-transparent px-2 text-sm font-medium",
  ghost:
    "hover:bg-surface-2 data-[state=open]:bg-surface-2 h-6.5 gap-1.5 rounded-md px-[7px] text-sm",
};

/** A priority pill that opens the five levels (DESIGN.md 5.2 / 5.12). */
export const PriorityPicker = ({
  align = "start",
  className,
  disabled,
  onChange,
  onMouseDown,
  unsetLabel = "Priority",
  variant = "ghost",
  value,
}: PriorityPickerProps) => {
  const isSet = value !== "none";
  const shown = isSet ? priorityLabel[value] : unsetLabel;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          aria-label={`Priority: ${priorityLabel[value]}. Change priority`}
          className={cn(
            "inline-flex shrink-0 items-center whitespace-nowrap transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)] disabled:pointer-events-none disabled:opacity-45",
            triggerClass[variant],
            variant === "ghost" && !isSet ? "text-fg-3" : null,
            variant === "ghost" && isSet ? "text-foreground" : null,
            className
          )}
          onMouseDown={onMouseDown}
          type="button"
        >
          <PriorityIcon
            className={variant === "pill" ? "size-3" : undefined}
            decorative
            priority={value}
          />
          {shown}
          <Icon
            aria-hidden="true"
            className={cn(
              "size-3 shrink-0",
              variant === "pill" ? "text-fg-3" : "text-fg-4"
            )}
            icon={ArrowDown01Icon}
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-[200px]">
        <DropdownMenuLabel>Priority</DropdownMenuLabel>
        <PriorityRadioItems onChange={onChange} value={value} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
