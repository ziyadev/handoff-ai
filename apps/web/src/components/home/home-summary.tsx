import type { LinkProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";

export interface SummaryCounts {
  approvals: number;
  brokenHarnesses: number;
  liveSessions: number;
  liveThreads: number;
}

interface SummaryPart {
  count: number;
  label: string;
  to: LinkProps["to"];
}

const plural = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

const summaryParts = (counts: SummaryCounts): SummaryPart[] =>
  [
    {
      count: counts.approvals,
      label: `${counts.approvals} ${plural(counts.approvals, "approval", "approvals")} waiting`,
      to: "/inbox" as const,
    },
    {
      count: counts.liveThreads,
      label: `${counts.liveThreads} live ${plural(counts.liveThreads, "thread", "threads")}`,
      to: "/threads" as const,
    },
    {
      count: counts.liveSessions,
      label: `${counts.liveSessions} ${plural(counts.liveSessions, "session", "sessions")} running`,
      to: "/sessions" as const,
    },
    {
      count: counts.brokenHarnesses,
      label: `${counts.brokenHarnesses} ${plural(counts.brokenHarnesses, "harness needs", "harnesses need")} attention`,
      to: "/settings/harnesses" as const,
    },
  ].filter((part) => part.count > 0);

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
