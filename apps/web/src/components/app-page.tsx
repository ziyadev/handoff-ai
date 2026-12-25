import { cn } from "cn";
import type { ReactNode } from "react";
import { IS_DESKTOP } from "#/lib/desktop.ts";

interface AppPageProps {
  actions?: ReactNode;
  children: ReactNode;
  subtitle?: ReactNode;
  title: string;
  /** Full-bleed (board views): no max width. */
  wide?: boolean;
}

// DESIGN.md 4.1 `.page`: max-w 1160, pt-7 px-6 pb-18 (16px gutter below 900,
// extra bottom padding for the mobile tab bar), page header with H1/subtitle.
// The desktop app fills its window instead and keeps the header to a compact
// toolbar line: the window, not a web page, frames the content.
export const AppPage = ({
  title,
  subtitle,
  actions,
  children,
  wide = false,
}: AppPageProps) => (
  <div
    className={cn(
      "animate-rise-in mx-auto",
      IS_DESKTOP
        ? "px-5 pt-4 pb-8"
        : "max-nav:px-4 max-nav:pt-5 max-nav:pb-24 px-6 pt-7 pb-18",
      wide && "max-w-none",
      !wide && (IS_DESKTOP ? "max-w-[1400px]" : "max-w-[1240px]")
    )}
  >
    <div
      className={cn(
        "flex flex-wrap gap-3",
        IS_DESKTOP ? "mb-4 items-center" : "mb-5 items-start"
      )}
    >
      <div className="min-w-0">
        <h1
          className={cn(
            "leading-[1.2] font-semibold text-balance",
            IS_DESKTOP
              ? "text-xl tracking-[-0.015em]"
              : "text-2xl tracking-[-0.022em] max-sm:text-xl"
          )}
        >
          {title}
        </h1>
        {subtitle ? (
          <p
            className={cn(
              IS_DESKTOP
                ? "text-fg-3 mt-0.5 text-sm"
                : "text-fg-2 mt-1 text-base"
            )}
          >
            {subtitle}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="ml-auto flex gap-1.5 max-sm:w-full">{actions}</div>
      ) : null}
    </div>
    {children}
  </div>
);
