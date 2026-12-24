import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import type { LinkProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";

interface CompactEmptyProps {
  children?: ReactNode;
  description: string;
  icon: AppIcon;
  iconClassName?: string;
  title: string;
}

// DESIGN.md 5.18 compact empty state (py-7) for a Home card.
export const CompactEmpty = ({
  icon,
  iconClassName,
  title,
  description,
  children,
}: CompactEmptyProps) => (
  <div className="border-divider flex flex-col items-center gap-1.5 border-t px-4 py-7 text-center">
    <Icon className={cn("text-fg-4 size-[24px]", iconClassName)} icon={icon} />
    <p className="text-md font-semibold tracking-[-0.01em]">{title}</p>
    <p className="text-fg-2 max-w-[340px] text-sm">{description}</p>
    {children}
  </div>
);

// DESIGN.md 5.7 footer-row recipe: "+N more" under a capped list.
export const MoreRow = ({
  count,
  to,
}: {
  count: number;
  to: LinkProps["to"];
}) =>
  count > 0 ? (
    <Link
      className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground flex h-7.5 items-center border-t px-3.5 text-sm transition-colors"
      to={to}
    >
      +{count} more
    </Link>
  ) : null;

/** Count next to a card title. */
export const CardCount = ({ value }: { value: number }) => (
  <span className="text-fg-3 text-base font-normal tabular-nums">{value}</span>
);

/** Thread key in mono (DESIGN.md 5.8). */
export const ThreadKey = ({ value }: { value: string }) => (
  <span className="text-fg-3 shrink-0 font-mono text-[12px] whitespace-nowrap">
    {value}
  </span>
);

/** Compact error state for a card whose query failed. */
export const CardError = ({ what }: { what: string }) => (
  <CompactEmpty
    description="Check your connection; it retries on its own."
    icon={AlertCircleIcon}
    iconClassName="text-red"
    title={`Couldn't load ${what}`}
  />
);

const SKELETON_KEYS = ["a", "b", "c"] as const;

/** Placeholder rows while a card's query loads. */
export const RowsSkeleton = ({ rows = 3 }: { rows?: number }) => (
  <div aria-busy="true" className="flex flex-col">
    <span className="sr-only">Loading</span>
    {SKELETON_KEYS.slice(0, rows).map((key) => (
      <div
        className="border-divider flex min-h-[58px] items-center gap-2.5 border-t px-3.5 py-2"
        key={key}
      >
        <Skeleton className="size-5 shrink-0 rounded-md" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Skeleton className="h-3.5 w-3/5" />
          <Skeleton className="h-3 w-2/5" />
        </span>
        <Skeleton className="h-3 w-8 shrink-0" />
      </div>
    ))}
  </div>
);
