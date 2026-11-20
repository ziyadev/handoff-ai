import { Link } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  CheckIcon,
  GitPullRequestIcon,
  MailIcon,
  RotateCcwIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  actionText,
  ResolutionBadge,
  threadFor,
} from "#/components/inbox/inbox-row.tsx";
import type {
  InboxController,
  Reply,
  Resolution,
} from "#/components/inbox/use-inbox.ts";
import {
  MessageBody,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import type {
  ApprovalItem,
  FailureItem,
  InboxItem,
  MentionItem,
  ReviewItem,
} from "#/lib/mock-inbox.ts";
import type { ChecksState } from "#/lib/mock-thread.ts";
import { formatAgo } from "#/lib/mock-threads.ts";
import { useParticipant, useViewer } from "#/lib/viewer.ts";

const checksBadge: Record<
  ChecksState,
  { label: string; variant: "green" | "amber" | "red" }
> = {
  passing: { label: "Checks passing", variant: "green" },
  running: { label: "Checks running", variant: "amber" },
  failing: { label: "Checks failing", variant: "red" },
};

const ResolvedRow = ({
  resolution,
  onUndo,
}: {
  onUndo: () => void;
  resolution: Resolution;
}) => {
  const viewer = useViewer();
  return (
    <div className="flex items-center gap-2 text-sm">
      <ResolutionBadge resolution={resolution} />
      <span className="text-fg-3">by {viewer.firstName}, just now</span>
      <Button className="ml-auto" onClick={onUndo} size="sm" variant="ghost">
        <Undo2Icon />
        Undo
      </Button>
    </div>
  );
};

interface KindProps<T extends InboxItem> {
  inbox: InboxController;
  item: T;
}

const ApprovalBody = ({ item, inbox }: KindProps<ApprovalItem>) => {
  const resolution = inbox.resolutions[item.id];
  const approve = useCallback(
    () => inbox.resolve(item.id, "approved"),
    [inbox, item.id]
  );
  const deny = useCallback(
    () => inbox.resolve(item.id, "denied"),
    [inbox, item.id]
  );
  const undo = useCallback(
    () => inbox.resolve(item.id, null),
    [inbox, item.id]
  );

  return (
    <>
      <p className="text-md font-semibold tracking-[-0.01em]">
        <MessageBody body={item.question} />
      </p>
      <p className="text-fg-2 text-base leading-[1.55]">
        <MessageBody body={item.detail} />
      </p>
      {resolution ? (
        <ResolvedRow onUndo={undo} resolution={resolution} />
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <Button onClick={approve}>
            <CheckIcon />
            Approve
          </Button>
          <Button onClick={deny} variant="secondary">
            <XIcon />
            Deny
          </Button>
        </div>
      )}
    </>
  );
};

const ReplyBubble = ({ reply }: { reply: Reply }) => {
  const author = useParticipant(reply.authorId);
  return (
    <li className="flex gap-2.5">
      <ParticipantAvatar participant={author} size={22} />
      <div className="min-w-0">
        <p className="text-sm font-semibold">{author?.name}</p>
        <p className="text-base leading-[1.55]">
          <MessageBody body={reply.text} />
        </p>
      </div>
    </li>
  );
};

const SuggestionButton = ({
  text,
  onPick,
}: {
  onPick: (text: string) => void;
  text: string;
}) => {
  const pick = useCallback(() => onPick(text), [onPick, text]);
  return (
    <button
      className="bg-background hover:bg-surface-2 h-[22px] rounded-full border px-[7px] text-xs transition-colors"
      onClick={pick}
      type="button"
    >
      {text}
    </button>
  );
};

const MentionBody = ({ item, inbox }: KindProps<MentionItem>) => {
  const [draft, setDraft] = useState("");
  const thread = inbox.replies[item.id] ?? [];

  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setDraft(event.target.value),
    []
  );
  const send = useCallback(
    (text: string) => {
      if (!text.trim()) {
        return;
      }
      inbox.reply(item, text.trim());
      setDraft("");
    },
    [inbox, item]
  );
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      send(draft);
    },
    [draft, send]
  );

  return (
    <>
      <p className="text-base leading-[1.6]">
        <MessageBody body={item.body} />
      </p>
      {thread.length > 0 ? (
        <ul className="border-divider flex flex-col gap-3 border-t pt-3">
          {thread.map((reply) => (
            <ReplyBubble key={reply.id} reply={reply} />
          ))}
        </ul>
      ) : null}
      {thread.length === 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {item.suggestions.map((suggestion) => (
            <SuggestionButton
              key={suggestion}
              onPick={send}
              text={suggestion}
            />
          ))}
        </div>
      ) : null}
      <form
        className="border-border-strong focus-within:border-ring rounded-lg border px-2.5 py-2 transition-[border-color,box-shadow] focus-within:shadow-[0_0_0_3px_var(--brand-soft)]"
        onSubmit={submit}
      >
        <textarea
          aria-label="Reply"
          className="placeholder:text-fg-3 min-h-12 w-full resize-none bg-transparent text-base leading-[1.55] outline-none"
          onChange={change}
          placeholder="Reply in the thread…"
          value={draft}
        />
        <div className="flex justify-end">
          <Button disabled={!draft.trim()} size="sm" type="submit">
            Send
          </Button>
        </div>
      </form>
    </>
  );
};

const ReviewBody = ({ item, inbox }: KindProps<ReviewItem>) => {
  const resolution = inbox.resolutions[item.id];
  const approve = useCallback(
    () => inbox.resolve(item.id, "approved"),
    [inbox, item.id]
  );
  const undo = useCallback(
    () => inbox.resolve(item.id, null),
    [inbox, item.id]
  );
  const openDiff = useCallback(
    () => toast(`Opening PR #${item.number} on GitHub isn't wired up (mock)`),
    [item.number]
  );
  const checks = checksBadge[item.checks.state];

  return (
    <>
      <div className="flex items-start gap-2">
        <GitPullRequestIcon
          aria-hidden="true"
          className="text-green mt-1 size-4 shrink-0"
        />
        <p className="text-md font-semibold tracking-[-0.01em]">{item.title}</p>
      </div>
      <div className="text-fg-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="max-w-full truncate font-mono text-[11px]">
          {item.branch}
        </span>
        <span className="tabular-nums">
          <span className="text-green">+{item.additions}</span>{" "}
          <span className="text-red">−{item.deletions}</span> · {item.files}{" "}
          files
        </span>
        <Badge variant={checks.variant}>
          {checks.label} {item.checks.done}/{item.checks.total}
        </Badge>
      </div>
      <p className="text-fg-2 text-base leading-[1.55]">{item.summary}</p>
      {resolution ? (
        <ResolvedRow onUndo={undo} resolution={resolution} />
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <Button onClick={approve}>
            <CheckIcon />
            Approve PR
          </Button>
          <Button onClick={openDiff} variant="secondary">
            <ArrowUpRightIcon />
            View diff
          </Button>
        </div>
      )}
    </>
  );
};

const FailureBody = ({ item, inbox }: KindProps<FailureItem>) => {
  const resolution = inbox.resolutions[item.id];
  const retry = useCallback(
    () => inbox.resolve(item.id, "retried"),
    [inbox, item.id]
  );
  const undo = useCallback(
    () => inbox.resolve(item.id, null),
    [inbox, item.id]
  );
  const isFailed = item.variant === "failed";

  return (
    <>
      <div className="flex items-center gap-2">
        <Badge variant={isFailed ? "red" : "amber"}>
          {isFailed ? "Failed" : "Stalled"}
        </Badge>
        <p className="text-base font-medium">{item.reason}</p>
      </div>
      <pre className="bg-sunken text-fg-2 overflow-x-auto rounded-lg border p-3 font-mono text-xs leading-[1.6] whitespace-pre-wrap">
        {item.tail}
      </pre>
      {resolution ? (
        <ResolvedRow onUndo={undo} resolution={resolution} />
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <Button onClick={retry}>
            <RotateCcwIcon />
            {isFailed ? "Retry with more memory" : "Bump priority"}
          </Button>
        </div>
      )}
    </>
  );
};

const KindBody = ({ item, inbox }: KindProps<InboxItem>) => {
  if (item.kind === "approval") {
    return <ApprovalBody inbox={inbox} item={item} />;
  }
  if (item.kind === "mention") {
    return <MentionBody inbox={inbox} item={item} key={item.id} />;
  }
  if (item.kind === "review") {
    return <ReviewBody inbox={inbox} item={item} />;
  }
  return <FailureBody inbox={inbox} item={item} />;
};

/** Right pane on desktop, inline under the selected row on phones. */
export const InboxPreview = ({ item, inbox }: KindProps<InboxItem>) => {
  const author = useParticipant(item.authorId);
  const thread = threadFor(item);
  const markUnread = useCallback(
    () => inbox.setRead(item.id, false),
    [inbox, item.id]
  );

  return (
    <article className="animate-rise-in flex flex-col gap-3.5">
      <header className="flex flex-wrap items-center gap-2">
        {thread ? (
          <Link
            className="text-fg-2 hover:text-foreground flex min-w-0 items-center gap-2 text-sm"
            params={{ threadId: thread.id }}
            to="/threads/$threadId"
          >
            <span className="text-fg-3 shrink-0 font-mono text-[11px]">
              {thread.key}
            </span>
            <span className="truncate">{thread.title}</span>
          </Link>
        ) : null}
        <div className="ml-auto flex gap-1">
          <Button
            aria-label="Mark as unread"
            onClick={markUnread}
            size="icon-sm"
            title="Mark as unread"
            variant="ghost"
          >
            <MailIcon />
          </Button>
          {thread ? (
            <Button asChild size="sm" variant="secondary">
              <Link params={{ threadId: thread.id }} to="/threads/$threadId">
                Open thread
              </Link>
            </Button>
          ) : null}
        </div>
      </header>
      <div className="flex items-center gap-2.5">
        <ParticipantAvatar participant={author} size={26} />
        <p className="text-sm">
          <span className="font-medium">{author?.name}</span>{" "}
          <span className="text-fg-2">{actionText(item)}</span>
          <span className="text-fg-3"> · {formatAgo(item.minutesAgo)}</span>
        </p>
      </div>
      <KindBody inbox={inbox} item={item} />
    </article>
  );
};
