import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface Stat {
  hint: ReactNode;
  hintTone?: "default" | "red" | "green" | "amber";
  icon: LucideIcon;
  label: string;
  value: ReactNode;
}

const hintClass = {
  default: "text-fg-3",
  red: "text-red",
  green: "text-green",
  amber: "text-amber",
} as const;

/** DESIGN.md 5.6 KPI stats strip: 4 cells, 2x2 below 900px. */
export const StatStrip = ({
  stats,
  label,
}: {
  label: string;
  stats: Stat[];
}) => (
  <section
    aria-label={label}
    className="max-nav:grid-cols-2 mb-5 grid grid-cols-4 overflow-hidden rounded-xl border"
  >
    {stats.map(
      ({ hint, hintTone = "default", icon: Icon, label: name, value }) => (
        <div
          className="max-nav:[&:nth-child(3)]:border-l-0 max-nav:[&:nth-child(n+3)]:border-t flex min-w-0 flex-col gap-1.5 px-4 py-3.5 not-first:border-l max-sm:px-3"
          key={name}
        >
          <p className="text-fg-2 flex items-center gap-1.5 text-sm">
            <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
            <span className="truncate">{name}</span>
          </p>
          <p className="text-[22px] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums">
            {value}
          </p>
          <p className={cn("truncate text-xs", hintClass[hintTone])}>{hint}</p>
        </div>
      )
    )}
  </section>
);
