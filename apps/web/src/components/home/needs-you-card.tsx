import {
  AlertCircleIcon,
  AtIcon,
  CheckmarkCircle02Icon,
  GitPullRequestIcon,
  HelpCircleIcon,
  PlugSocketIcon,
  SecurityCheckIcon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import {
  CardCount,
  CardError,
  CompactEmpty,
  MoreRow,
  RowsSkeleton,
  ThreadKey,
} from "#/components/home/card-parts.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import {
  MessageBody,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { NeedsYouItem, NeedsYouKind } from "#/lib/home-cards.ts";

const MAX_ROWS = 5;

interface KindMeta {
  action: string;
  icon: AppIcon;
  label: string;
  variant: "brand" | "default";
}

const kindMeta: Record<NeedsYouKind, KindMeta> = {
  approval: {
    label: "Approval",
    icon: SecurityCheckIcon,
    variant: "brand",
    action: "Decide",
  },
  request: {
    label: "Needs input",
    icon: HelpCircleIcon,
    variant: "brand",
    action: "Reply",
  },
  pr: {
    label: "Review PR",
    icon: GitPullRequestIcon,
    variant: "default",
    action: "Open PR",
  },
  mention: {
    label: "Mention",
    icon: AtIcon,
    variant: "default",
    action: "Reply",
  },
  failure: {
    label: "Failed",
    icon: AlertCircleIcon,
    variant: "default",
    action: "Open",
  },
  assignment: {
    label: "Assigned",
    icon: UserAdd01Icon,
    variant: "default",
    action: "Open",
  },
  connection: {
    label: IS_DESKTOP ? "Sign in" : "Connect Claude",
    icon: PlugSocketIcon,
    variant: "brand",
    action: "Open",
  },
};

/** Approvals first (they block agents), then PRs, then mentions. */
const kindOrder: NeedsYouKind[] = [
  "approval",
  "request",
  "connection",
  "pr",
  "failure",
  "assignment",
  "mention",
];
const sortNeedsYou = (items: NeedsYouItem[]) =>
  [...items].sort(
    (a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind)
  );

const PrDelta = ({ pr }: { pr: NonNullable<NeedsYouItem["pr"]> }) => (
  <span className="shrink-0 tabular-nums max-sm:hidden">
    #{pr.number} <span className="text-green">+{pr.additions}</span>{" "}
    <span className="text-red">−{pr.deletions}</span>
  </span>
);

const NeedsYouRow = ({ item }: { item: NeedsYouItem }) => {
  const meta = kindMeta[item.kind];
  return (
    <li className="group border-divider hover:bg-surface-2 flex min-h-[52px] items-center gap-2.5 border-t px-3.5 py-2 transition-colors">
      <ThreadLink
        className="flex min-w-0 flex-1 items-start gap-2.5 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        hash={item.link.hash}
        threadId={item.link.threadId}
      >
        <span className="mt-px">
          <ParticipantAvatar participant={item.from} size={20} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-base font-[450]">
            <MessageBody body={item.text} />
          </span>
          <span className="text-fg-3 flex min-w-0 items-center gap-2 text-xs">
            <Badge className="shrink-0" variant={meta.variant}>
              <Icon icon={meta.icon} />
              {meta.label}
            </Badge>
            <ThreadKey value={item.threadKey} />
            <span className="truncate">{item.fromName}</span>
            {item.pr ? <PrDelta pr={item.pr} /> : null}
          </span>
        </span>
        <span className="text-fg-3 shrink-0 text-xs tabular-nums">
          {item.time}
        </span>
      </ThreadLink>
      <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-sm:hidden">
        <Button asChild size="sm" variant="secondary">
          <ThreadLink hash={item.link.hash} threadId={item.link.threadId}>
            {meta.action}
          </ThreadLink>
        </Button>
      </span>
    </li>
  );
};

interface NeedsYouCardProps {
  isError: boolean;
  isPending: boolean;
  items: NeedsYouItem[];
}

const NeedsYouBody = ({
  isError,
  isPending,
  visible,
}: {
  isError: boolean;
  isPending: boolean;
  visible: NeedsYouItem[];
}) => {
  if (isPending) {
    return <RowsSkeleton />;
  }
  if (isError) {
    return <CardError what="your inbox" />;
  }
  if (visible.length === 0) {
    return (
      <CompactEmpty
        description="Approvals, questions agents ask you, assignments and mentions land here."
        icon={CheckmarkCircle02Icon}
        iconClassName="text-green"
        title="You're all caught up"
      />
    );
  }
  return (
    <ul className="flex flex-col">
      {visible.map((item) => (
        <NeedsYouRow item={item} key={item.id} />
      ))}
    </ul>
  );
};

// DESIGN.md 12: approvals, PRs to review and @mentions waiting on you.
export const NeedsYouCard = ({
  items,
  isPending,
  isError,
}: NeedsYouCardProps) => {
  const sorted = sortNeedsYou(items);
  const visible = sorted.slice(0, MAX_ROWS);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Needs you {isPending ? null : <CardCount value={items.length} />}
        </CardTitle>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/inbox">Open inbox</Link>
          </Button>
        </CardAction>
      </CardHeader>
      <NeedsYouBody isError={isError} isPending={isPending} visible={visible} />
      <MoreRow count={sorted.length - visible.length} to="/inbox" />
    </Card>
  );
};
