import { Link } from "@tanstack/react-router";
import { MessagesSquareIcon } from "lucide-react";
import { HarnessPill } from "#/components/entity-avatars.tsx";
import { CompactEmpty } from "#/components/home/card-parts.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { MockThread } from "#/lib/mock-data.ts";
import { harnessHue } from "#/lib/mock-data.ts";

interface RecentThreadsCardProps {
  onCompose: () => void;
  threads: MockThread[];
}

// DESIGN.md 5.8 dashboard mini rows (38px).
export const RecentThreadsCard = ({
  threads,
  onCompose,
}: RecentThreadsCardProps) => (
  <Card>
    <CardHeader>
      <CardTitle>Recent threads</CardTitle>
      <CardAction>
        <Button asChild size="sm" variant="ghost">
          <Link to="/threads">View all</Link>
        </Button>
      </CardAction>
    </CardHeader>
    {threads.length === 0 ? (
      <CompactEmpty
        description="Threads you hand off show up here."
        icon={MessagesSquareIcon}
        title="No threads yet"
      >
        <Button onClick={onCompose} size="sm" variant="ghost">
          Write one above
        </Button>
      </CompactEmpty>
    ) : (
      <ul className="flex flex-col">
        {threads.map((thread) => (
          <li key={thread.key}>
            <Link
              className="border-divider hover:bg-surface-2 focus-visible:bg-surface-2 flex min-h-[38px] items-center gap-2.5 border-t px-3.5 transition-colors outline-none"
              to="/threads"
            >
              <StatusIcon status={thread.status} />
              <span className="text-fg-3 font-mono text-[11px]">
                {thread.key}
              </span>
              <span className="min-w-0 flex-1 truncate text-base font-[450]">
                {thread.title}
              </span>
              {thread.harness ? (
                <span className="max-sm:hidden">
                  <HarnessPill
                    hue={harnessHue[thread.harness]}
                    name={thread.harness}
                  />
                </span>
              ) : null}
              <span className="text-fg-3 w-12 text-right text-xs tabular-nums max-sm:hidden">
                {thread.cost}
              </span>
              <span className="text-fg-3 w-8 text-right text-xs">
                {thread.time}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    )}
  </Card>
);
