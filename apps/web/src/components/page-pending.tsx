import { useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { Skeleton } from "#/components/ui/skeleton.tsx";

const ROWS = ["a", "b", "c", "d"] as const;

/**
 * What a page shows while its code or data loads: a title and a few rows on
 * the page's own gutters (DESIGN.md 4.1, 10.1). It fades in after a beat, so
 * a page that opens quickly never flashes it.
 */
export const PagePending = () => {
  const { pathname } = useLocation();
  return (
    <div
      aria-busy="true"
      className={cn(
        "animate-in fade-in-0 fill-mode-both delay-150 duration-200",
        pathname.startsWith("/settings/")
          ? "max-nav:px-4 max-nav:pt-5 max-w-[780px] px-10 pt-8"
          : "max-nav:px-4 max-nav:pt-5 mx-auto max-w-[1240px] px-6 pt-7"
      )}
    >
      <span className="sr-only">Loading page</span>
      <Skeleton className="rounded-pill h-6 w-40" />
      <Skeleton className="rounded-pill mt-2.5 h-3.5 w-72 max-w-full" />
      <div className="mt-7 flex flex-col gap-3">
        {ROWS.map((row) => (
          <Skeleton className="h-14 rounded-xl" key={row} />
        ))}
      </div>
    </div>
  );
};
