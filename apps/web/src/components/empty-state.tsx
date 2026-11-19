import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface EmptyStateProps {
  children?: ReactNode;
  description: ReactNode;
  icon: LucideIcon;
  title: string;
  tone?: "default" | "error";
}

// DESIGN.md 5.18: 22px glyph (no circle), text-md title, text-sm body.
export const EmptyState = ({
  icon: Icon,
  title,
  description,
  tone = "default",
  children,
}: EmptyStateProps) => (
  <div className="flex flex-col items-center gap-1.5 px-6 py-14 text-center">
    <Icon
      aria-hidden="true"
      className={cn("size-[22px]", tone === "error" ? "text-red" : "text-fg-4")}
    />
    <h2 className="text-md font-semibold tracking-[-0.01em]">{title}</h2>
    <p className="text-fg-2 mb-2.5 max-w-[340px] text-sm">{description}</p>
    {children}
  </div>
);
