import { cn } from "cn";
import type { ReactNode } from "react";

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
export const AppPage = ({
  title,
  subtitle,
  actions,
  children,
  wide = false,
}: AppPageProps) => (
  <div
    className={cn(
      "animate-rise-in max-nav:px-4 max-nav:pt-5 max-nav:pb-24 mx-auto px-6 pt-7 pb-18",
      wide ? "max-w-none" : "max-w-[1240px]"
    )}
  >
    <div className="mb-5 flex flex-wrap items-start gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl leading-[1.2] font-semibold tracking-[-0.022em] text-balance max-sm:text-xl">
          {title}
        </h1>
        {subtitle ? (
          <p className="text-fg-2 mt-1 text-base">{subtitle}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="ml-auto flex gap-1.5 max-sm:w-full">{actions}</div>
      ) : null}
    </div>
    {children}
  </div>
);
