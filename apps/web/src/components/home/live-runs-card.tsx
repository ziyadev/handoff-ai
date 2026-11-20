import { Link } from "@tanstack/react-router";
import { CirclePauseIcon } from "lucide-react";
import {
  CardCount,
  CompactEmpty,
  MoreRow,
} from "#/components/home/card-parts.tsx";
import { RunRow } from "#/components/run-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { LiveRun } from "#/lib/mock-data.ts";

const MAX_ROWS = 4;

// DESIGN.md 12: running then queued runs. Failed runs live in Needs you.
export const LiveRunsCard = ({ runs }: { runs: LiveRun[] }) => {
  const live = [
    ...runs.filter((run) => run.state === "running"),
    ...runs.filter((run) => run.state === "queued"),
  ];
  const visible = live.slice(0, MAX_ROWS);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Live runs <CardCount value={live.length} />
        </CardTitle>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/runs">View all</Link>
          </Button>
        </CardAction>
      </CardHeader>
      {visible.length === 0 ? (
        <CompactEmpty
          description="Hand off a thread and it shows up here."
          icon={CirclePauseIcon}
          title="No runs in progress"
        />
      ) : (
        <ul className="flex flex-col">
          {visible.map((run) => (
            <RunRow
              className="border-divider min-h-[52px] border-t"
              key={run.id}
              run={run}
            />
          ))}
        </ul>
      )}
      <MoreRow count={live.length - visible.length} to="/runs" />
    </Card>
  );
};
