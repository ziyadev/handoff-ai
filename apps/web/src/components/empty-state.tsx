import { cn } from "cn";
import type { ReactNode } from "react";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";

interface EmptyStateProps {
  children?: ReactNode;
  description: ReactNode;
  icon: AppIcon;
  title: string;
  tone?: "default" | "error";
}

// DESIGN.md 5.18: 22px glyph (no circle), text-md title, text-sm body.
export const EmptyState = ({
  icon,
  title,
  description,
  tone = "default",
  children,
}: EmptyStateProps) => (
  <div className="flex flex-col items-center gap-1.5 px-6 py-14 text-center">
    <Icon
      className={cn("size-[24px]", tone === "error" ? "text-red" : "text-fg-4")}
      icon={icon}
    />
    <h2 className="text-md font-semibold tracking-[-0.01em]">{title}</h2>
    <p className="text-fg-2 mb-2.5 max-w-[340px] text-sm">{description}</p>
    {children}
  </div>
);
