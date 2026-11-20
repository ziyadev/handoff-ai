import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { AppPath } from "#/components/nav-items.ts";

interface CompactEmptyProps {
  children?: ReactNode;
  description: string;
  icon: LucideIcon;
  iconClassName?: string;
  title: string;
}

// DESIGN.md 5.18 compact empty state (py-7) for a Home card.
export const CompactEmpty = ({
  icon: Icon,
  iconClassName,
  title,
  description,
  children,
}: CompactEmptyProps) => (
  <div className="border-divider flex flex-col items-center gap-1.5 border-t px-4 py-7 text-center">
    <Icon
      aria-hidden="true"
      className={cn("text-fg-4 size-[22px]", iconClassName)}
    />
    <p className="text-md font-semibold tracking-[-0.01em]">{title}</p>
    <p className="text-fg-2 max-w-[340px] text-sm">{description}</p>
    {children}
  </div>
);

// DESIGN.md 5.7 footer-row recipe: "+N more" under a capped list.
export const MoreRow = ({ count, to }: { count: number; to: AppPath }) =>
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
