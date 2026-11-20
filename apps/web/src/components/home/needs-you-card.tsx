import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  AtSignIcon,
  CircleCheckIcon,
  GitPullRequestIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import {
  CardCount,
  CompactEmpty,
  MoreRow,
  ThreadKey,
} from "#/components/home/card-parts.tsx";
import { AgentFace } from "#/components/home/home-avatars.tsx";
import { MessageBody } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { NeedsYouItem, NeedsYouKind } from "#/lib/mock-home.ts";

const MAX_ROWS = 5;

interface KindMeta {
  action: string;
  icon: LucideIcon;
  label: string;
  variant: "brand" | "default";
}

const kindMeta: Record<NeedsYouKind, KindMeta> = {
  approval: {
    label: "Approval",
    icon: ShieldCheckIcon,
    variant: "brand",
    action: "Decide",
  },
  pr: {
    label: "Review PR",
    icon: GitPullRequestIcon,
    variant: "default",
    action: "Open PR",
  },
  mention: {
    label: "Mention",
    icon: AtSignIcon,
    variant: "default",
    action: "Reply",
  },
};

/** Approvals first (they block agents), then PRs, then mentions. */
const kindOrder: NeedsYouKind[] = ["approval", "pr", "mention"];
const sortNeedsYou = (items: NeedsYouItem[]) =>
  [...items].sort(
    (a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind)
  );

const FromAvatar = ({ from }: { from: NeedsYouItem["from"] }) => {
  if (from.color) {
    return <UserAvatar color={from.color} name={from.name} size={20} />;
  }
  return (
    <AgentFace
      agent={{ name: from.name, harness: from.harness, state: "needs-you" }}
    />
  );
};

const PrDelta = ({ pr }: { pr: NonNullable<NeedsYouItem["pr"]> }) => (
  <span className="shrink-0 tabular-nums max-sm:hidden">
    #{pr.number} <span className="text-green">+{pr.additions}</span>{" "}
    <span className="text-red">−{pr.deletions}</span>
  </span>
);

const NeedsYouRow = ({ item }: { item: NeedsYouItem }) => {
  const meta = kindMeta[item.kind];
  const Icon = meta.icon;
  return (
    <li className="group border-divider hover:bg-surface-2 flex min-h-[52px] items-center gap-2.5 border-t px-3.5 py-2 transition-colors">
      <Link
        className="flex min-w-0 flex-1 items-start gap-2.5 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        params={{ threadId: item.threadId }}
        to="/threads/$threadId"
      >
        <span className="mt-px">
          <FromAvatar from={item.from} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-base font-[450]">
            <MessageBody body={item.text} />
          </span>
          <span className="text-fg-3 flex min-w-0 items-center gap-2 text-xs">
            <Badge className="shrink-0" variant={meta.variant}>
              <Icon aria-hidden="true" />
              {meta.label}
            </Badge>
            <ThreadKey value={item.threadKey} />
            <span className="truncate">{item.from.name}</span>
            {item.pr ? <PrDelta pr={item.pr} /> : null}
          </span>
        </span>
        <span className="text-fg-3 shrink-0 text-xs tabular-nums">
          {item.time}
        </span>
      </Link>
      <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-sm:hidden">
        <Button asChild size="sm" variant="secondary">
          <Link params={{ threadId: item.threadId }} to="/threads/$threadId">
            {meta.action}
          </Link>
        </Button>
      </span>
    </li>
  );
};

// DESIGN.md 12: approvals, PRs to review and @mentions waiting on you.
export const NeedsYouCard = ({ items }: { items: NeedsYouItem[] }) => {
  const sorted = sortNeedsYou(items);
  const visible = sorted.slice(0, MAX_ROWS);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Needs you <CardCount value={items.length} />
        </CardTitle>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/inbox">Open inbox</Link>
          </Button>
        </CardAction>
      </CardHeader>
      {visible.length === 0 ? (
        <CompactEmpty
          description="Approvals, PRs to review and mentions land here."
          icon={CircleCheckIcon}
          iconClassName="text-green"
          title="You're all caught up"
        />
      ) : (
        <ul className="flex flex-col">
          {visible.map((item) => (
            <NeedsYouRow item={item} key={item.id} />
          ))}
        </ul>
      )}
      <MoreRow count={sorted.length - visible.length} to="/inbox" />
    </Card>
  );
};
