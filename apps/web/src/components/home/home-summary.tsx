import { Link } from "@tanstack/react-router";
import { Fragment } from "react";
import type { AppPath } from "#/components/nav-items.ts";

export interface SummaryCounts {
  brokenHarnesses: number;
  failed: number;
  needsReview: number;
  running: number;
}

interface SummaryPart {
  label: string;
  to: AppPath;
}

const plural = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

const summaryParts = (counts: SummaryCounts): SummaryPart[] =>
  [
    {
      count: counts.needsReview,
      label: `${counts.needsReview} need${plural(counts.needsReview, "s", "")} review`,
      to: "/review" as const,
    },
    {
      count: counts.failed,
      label: `${counts.failed} failed`,
      to: "/runs" as const,
    },
    {
      count: counts.running,
      label: `${counts.running} running`,
      to: "/runs" as const,
    },
    {
      count: counts.brokenHarnesses,
      label: `${counts.brokenHarnesses} ${plural(counts.brokenHarnesses, "harness needs", "harnesses need")} attention`,
      to: "/harnesses" as const,
    },
  ]
    .filter((part) => part.count > 0)
    .map(({ label, to }) => ({ label, to }));

// DESIGN.md 12: the page subtitle is a sentence of real counts, each a link.
export const HomeSummary = ({ counts }: { counts: SummaryCounts }) => {
  const parts = summaryParts(counts);
  if (parts.length === 0) {
    return <>All quiet. Nothing needs you.</>;
  }
  return (
    <>
      {parts.map((part, position) => (
        <Fragment key={part.label}>
          {position > 0 ? <span className="text-fg-4"> · </span> : null}
          <Link
            className="hover:text-foreground underline-offset-3 hover:underline"
            to={part.to}
          >
            {part.label}
          </Link>
        </Fragment>
      ))}
    </>
  );
};
